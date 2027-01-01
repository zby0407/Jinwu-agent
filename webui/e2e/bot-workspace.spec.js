import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";
import { taskFixture } from "./helpers/task-backend.js";

const shots = process.env.BOT_SCREENSHOT_DIR;
async function screenshot(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, animations: "disabled" });
}
const rail = page => page.getByRole("complementary", { name: "交付与任务" });
const worklog = page => page.getByRole("complementary", { name: "工作记录" });
const detail = page => page.getByRole("complementary", { name: "任务详情" });
const botEntry = page => page.getByRole("button", { name: /金乌 bot/ }).first();
const railToggle = page => page.locator(".bot-head-rail-toggle");
const historyButton = page => page.getByRole("button", { name: "bot 历史对话记录" });
const newChatButton = page => page.getByRole("button", { name: "新建对话" });

async function launchTasks(page) {
  await rail(page).getByRole("button", { name: /^任务/ }).click();
}

async function openBotRail(page) {
  await railToggle(page).click();
}

test("a single experiment row opens each branch and the summary without merging deliveries", async ({ page }) => {
  const swarms = [];
  const { tasks } = await mockBotBackend(page, { swarms });
  const title = "SC早期18个月信号改善峰值预测：三分支并行验证";
  const { result } = tasks.find(task => task.result);
  const parent = { ...taskFixture(4, "done"), title: `[SWARM-1] ${title}`, result: { ...result, conclusion: "三组回测已完成" } };
  const names = ["轨迹表征与轻量骨干对比", "前周物理特征增量回测", "稳健损失与保形区间校准：同特征下的误差尾部改善验证"];
  const children = names.map((name, i) => ({
    ...taskFixture(5 + i, "done"), parent_task_id: parent.id, title: `[SWARM-1·model_${i}] ${name}`, result,
  }));
  const branches = children.map((task, i) => ({
    branch_key: `model_${i}`, title: names[i], task_id: task.id, task_code: task.code, branch_state: "done",
  }));
  tasks.push(...children, parent);
  swarms.push({ id: "s1", code: "SWARM-1", title, parent_task_id: parent.id, parent_task_code: parent.code,
    status: "completed", branches, progress: { total: 3, done: 3, settled: 3 }, recommended_branch: "model_1" });
  await page.goto("/?view=bot");
  await launchTasks(page);
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  const panel = worklog(page);
  await panel.getByRole("tab", { name: /已结束.*3/ }).click();
  const closed = panel.getByRole("region", { name: "已结束的任务" });
  const toggle = closed.getByRole("button", { name: /SC早期/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("3/3");
  await expect(closed).toContainText("已结束3");
  await expect(panel.getByText(/SC早期/)).toHaveCount(1);
  await expect(panel.getByTestId("bot-task-TASK-6")).toHaveCount(0);
  await toggle.press("Enter");
  const list = closed.getByRole("list", { name: "实验分支" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByTestId("bot-task-TASK-7")).toContainText("推荐");
  await expect(list.getByTestId("bot-task-TASK-5")).toHaveCount(0);
  await expect(closed.getByRole("button", { name: /研究汇总/ })).toContainText("三组回测已完成");
  await expect(panel).not.toContainText("model_");
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(panel).toHaveCSS("width", "360px");
  expect(await panel.getByTestId("bot-worklog-view").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const [index, task] of [...children, parent].entries()) {
    await closed.getByTestId(`bot-task-${task.code}`).click();
    await expect(detail(page).getByRole("heading", { name: names[index] ?? title, exact: true })).toBeVisible();
    await detail(page).getByRole("tab", { name: "工作记录" }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  await toggle.click();
  await expect(closed.getByText("三组回测已完成")).toHaveCount(0);
  await panel.getByRole("tab", { name: /交付.*5/ }).click();
  await panel.getByTestId("bot-delivery-TASK-6").click();
  await expect(detail(page).getByRole("heading", { name: names[0], exact: true })).toBeVisible();
});

test("mixed branch states and unlinked experiments stay reachable in the active rail", async ({ page }) => {
  const draft = { id: "s2", code: "SWARM-2", title: "太阳风跨周期复核", status: "proposed", paper_count: 8, goal: "验证跨周期稳定性" };
  const swarms = [draft];
  const { tasks } = await mockBotBackend(page, { swarms });
  const [parent, running, done] = tasks;
  const swarm = { id: "s1", code: "SWARM-1", title: parent.title, parent_task_id: parent.id, status: "running",
    progress: { total: 3, settled: 2, done: 1, interrupted: 1 }, branches: [
      { branch_key: "a", title: done.title, task_id: done.id, branch_state: "done" },
      { branch_key: "b", title: running.title, task_id: running.id, branch_state: "running" },
      { branch_key: "c", title: "对照组", task_id: null, branch_state: "interrupted" },
    ] };
  swarms.push(swarm);
  await page.goto("/?view=bot");
  await launchTasks(page);
  const active = rail(page).getByRole("region", { name: "进行中的任务" });
  await expect(rail(page).getByRole("tab", { name: /任务.*2/ })).toBeVisible();
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await worklog(page).getByRole("tab", { name: /已结束.*1/ }).click();
  await expect(worklog(page).getByTestId("bot-task-TASK-4")).toBeVisible();
  await expect(worklog(page)).not.toContainText(done.title);
  await worklog(page).getByRole("tab", { name: /^任务/ }).click();
  await active.getByRole("button", { name: /分支完成 1\/3/ }).click();
  await expect(active.getByRole("button", { name: /对照组.*已中断/ })).toBeDisabled();
  await expect(active.getByTestId(`bot-task-${done.code}`)).toBeEnabled();
  await active.getByRole("button", { name: /太阳风跨周期复核/ }).click();
  await expect(active.getByRole("heading", { name: "研究目标" })).toBeVisible();
  await expect(active.getByRole("list", { name: "实验分支" })).toHaveCount(1);
  await expect(active).toContainText(draft.goal);
  await expect(active).toContainText("参考文献 8 篇");
});

test("bot chat Markdown opens the collapsed mobile rail in the bot thread", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page, { messages: [{ role: "assistant", content: "报告见 `deliverables/review.md`。" }] });
  await page.route("**/api/workspace/file?**", route => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ body: `# ${query.get("threadId")}` });
  });
  await page.goto("/?view=bot");
  await page.getByTitle("打开 deliverables/review.md").click();
  await expect(rail(page).getByRole("heading", { name: botThreadId })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await rail(page).getByRole("button", { name: "全屏", exact: true }).click();
  await expect(rail(page).getByRole("region", { name: /文件预览/ })).toHaveCSS("width", "390px");
  await page.keyboard.press("Escape");
  await rail(page).getByRole("button", { name: "关闭预览" }).click();
  await expect(rail(page)).not.toBeVisible();
  await expect(page).toHaveURL(/view=bot/);
});

test("wide Markdown tables scroll independently of the bot report on mobile and desktop", async ({ page }) => {
  await mockBotBackend(page, { messages: [{ role: "assistant", content: "报告见 `deliverables/review.md`。" }] });
  const title = "均值与中位数对末项异常值敏感性对比 — 并行实验综合报告";
  const body = [
    `# ${title}`,
    "把序列的末项改为 100 后，平均数与中位数哪个更稳？分别计算两个指标的变化前后值及差值。",
    `分支标识 \`${"long_branch_id_".repeat(8)}\``,
    "| 分支 | 结果 | 核心指标 | 相对基线 | 统计说明 | 判定 |\n|---|---|---|---|---|---|\n| mean_shift_last_term_2_to_100 | neutral | 平均数 | +18 | 样本数 5 | 已完成 |",
    "## 结论",
  ].join("\n\n");
  await page.route("**/api/workspace/file?**", route => route.fulfill({ contentType: "text/markdown", body }));
  for (const width of [477, 1280]) {
    await page.setViewportSize({ width, height: 665 });
    await page.goto("/?view=bot");
    await page.getByTitle("打开 deliverables/review.md").click();
    const preview = rail(page).getByRole("region", { name: "文件预览 deliverables/review.md" });
    const heading = preview.getByRole("heading", { name: title });
    const table = preview.getByRole("table");
    await expect(heading).toBeVisible();
    const checkFit = async () => {
      const overflow = await preview.evaluate(root => {
        const viewport = root.querySelector("[data-slot=scroll-area-viewport]");
        const content = root.querySelector("[data-jw-file-selectable] > div");
        return [viewport, content, ...content.querySelectorAll("h1, p")].map(el => el.scrollWidth - el.clientWidth);
      });
      expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
    };
    await checkFit();
    expect(await heading.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1.5);
    expect(await table.evaluate(el => {
      const scroller = el.parentElement;
      scroller.scrollLeft = 100;
      return scroller.scrollLeft;
    })).toBeGreaterThan(0);
    await preview.getByRole("button", { name: "全屏", exact: true }).click();
    await checkFit();
    await preview.getByRole("button", { name: "退出全屏" }).click();
    await checkFit();
    await preview.getByRole("button", { name: "关闭预览" }).click();
  }
});

test("the parent task shows the finding and marks the recommended branch without placeholder results", async ({ page }) => {
  await page.setViewportSize({ width: 477, height: 670 });
  const { tasks } = await mockBotBackend(page);
  const [mean, median, parent] = tasks;
  parent.title = "均值与中位数对末项异常值的敏感性对比";
  parent.description = "把最后一个数从 10 改为 100，比较两个指标的变化。";
  mean.title = "末项改动下平均数的变化";
  median.title = "中位数分支：末项改值后的稳健性检验";
  const summary = "平均数由 6 变为 24，差值 +18。中位数保持 6，差值 0。本例中中位数更稳。";
  const branches = [mean, median].map((task, index) => ({
    branch_key: index ? "median_branch" : "mean_shift_last_term_2_to_100",
    task_id: task.id, task_code: task.code, title: task.title, branch_state: "done",
  }));
  parent.swarm = {
    role: "parent", code: "SWARM-2", status: "completed", progress: { total: 2, settled: 2, done: 2 },
    branches, paper_count: 0, papers: [],
    synthesis: { summary, recommended_branch: "median_branch",
      comparison_table: branches.map(({ branch_key }) => ({ branch_key, outcome: "neutral", verdict: "" })) },
    deferred_ideas: [{ title: "补充其他稳健性指标", reason: "本轮仅比较两个指标。" }],
  };
  await page.goto(`/?view=bot&taskId=${parent.id}`);
  const overview = detail(page).getByRole("region", { name: "并行研究集群" });
  await expect(overview).toContainText(summary);
  await expect(overview).toContainText("2/2 已完成");
  await expect(overview).not.toContainText(/neutral|中性|median_branch|mean_shift|文献/);
  const pick = overview.getByRole("button", { name: /中位数分支/ });
  await expect(pick).toContainText("推荐");
  await expect(overview.getByRole("button", { name: /平均数/ })).not.toContainText("推荐");
  await overview.scrollIntoViewIfNeeded();
  await screenshot(page, "bot-task-swarm");
  await page.setViewportSize({ width: 360, height: 760 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await overview.getByText("暂缓方向").click();
  await expect(overview.getByText("本轮仅比较两个指标。")).toBeVisible();
  expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await screenshot(page, "bot-task-swarm-dark");
  await pick.press("Enter");
  await expect(detail(page).getByRole("heading", { name: median.title })).toBeVisible();
});

test("a finished assignment keeps one thread entry and ends the activity feed with its delivery", async ({ page }) => {
  const backend = await mockBotBackend(page);
  const task = backend.tasks[2];
  task.title = "[SWARM-2·mean_shift_last_term_2_to_100] 末项改动下平均数的变化";
  task.swarm = {
    id: "s2", role: "branch", code: "SWARM-2", branch_key: "mean_shift_last_term_2_to_100",
    title: "比较稳定性", status: "completed", progress: { total: 2, done: 2, settled: 2 },
  };
  task.description = "# 并行研究集群 SWARM-2 — 分支 `mean_shift_last_term_2_to_100`\n\n**研究总目标**：比较稳定性\n**探索角度**：计算两组平均数";
  backend.conversations[0].title = `${task.code} ${task.title}`;
  task.assigned_thread_id = backend.conversations[0].thread_id;
  task.latest_dispatch = {
    ...backend.tasks[0].latest_dispatch, id: crypto.randomUUID(), thread_id: task.assigned_thread_id,
    state: "finished", model: "atlas/research-flash",
  };
  backend.event(task, "created", { kind: "bot" });
  backend.event(task, "dispatched", { kind: "bot" });
  backend.event(task, "dispatch_updated", { kind: "system" }, { state: "interrupted", dispatch_id: "earlier" });
  for (const state of ["starting", "running"]) {
    backend.event(task, "dispatch_updated", { kind: "system" }, { state, dispatch_id: task.latest_dispatch.id });
  }
  backend.event(task, "completed", task.result.author);
  backend.event(task, "dispatch_updated", { kind: "system" }, { state: "finished" });
  await page.goto("/?view=bot");
  await launchTasks(page);
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await worklog(page).getByTestId("bot-delivery-TASK-3").click();
  const panel = detail(page).getByRole("tabpanel");
  const activity = panel.getByRole("region", { name: "评论与活动" });
  const result = activity.getByRole("region", { name: "任务结果" });
  await expect(panel.getByRole("heading", { name: "末项改动下平均数的变化", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^指派会话/ })).not.toContainText("mean_shift");
  await expect(panel.getByText("计算两组平均数", { exact: true })).toBeVisible();
  await expect(panel.getByText("比较稳定性", { exact: false })).toBeHidden();
  await panel.getByText("完整任务说明").click();
  await expect(panel.getByText("比较稳定性", { exact: false })).toBeVisible();
  await expect(activity).not.toContainText(/正在启动会话|会话运行中|会话已结束/);
  await expect(activity).toContainText("本轮已中断");
  for (const text of ["创建了任务", "派发了任务", "提交了交付结果"]) await expect(activity).toContainText(text);
  await expect(panel.getByRole("region", { name: "派发状态" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /^指派会话/ })).toHaveAttribute("title", /atlas\/research-flash/);
  await expect(result.getByRole("button", { name: "预览 复核报告" })).toBeVisible();
  await expect(result.getByRole("button", { name: "下载 复核报告" })).toBeVisible();
  expect(await result.evaluate(el => el === el.parentElement.lastElementChild)).toBe(true);
  await panel.getByRole("textbox", { name: "添加评论" }).fill("复核完毕");
  await panel.getByRole("button", { name: "发表评论" }).click();
  await expect(activity.getByText("复核完毕")).toBeVisible();
  expect(await result.evaluate(el => el === el.parentElement.lastElementChild)).toBe(true);
});

test("bot Markdown delivery reuses the task rail and preserves the comment draft", async ({ page }) => {
  await mockBotBackend(page);
  await page.goto("/?view=bot");
  await launchTasks(page);
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await worklog(page).getByTestId("bot-delivery-TASK-3").click();
  const comment = detail(page).locator("textarea").first();
  await comment.fill("保留这条评论");
  await detail(page).getByRole("button", { name: "预览 复核报告" }).click();
  const preview = rail(page).getByRole("region", { name: "文件预览 deliverables/review.md" });
  await expect(preview.getByRole("heading", { name: "复核报告" })).toBeVisible();
  await expect(page.locator('.chat-workspace-dock[data-open=true]')).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await screenshot(page, "bot-preview-dark");
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(preview).toHaveCSS("width", `${page.viewportSize().width}px`);
  await preview.getByRole("button", { name: "退出全屏" }).click();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(comment).toHaveValue("保留这条评论");
  await detail(page).getByRole("tab", { name: "工作记录" }).click();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
});

test("bot entry opens a simple conversation with on-demand tabs and worklog", async ({ page }) => {
  const backend = await mockBotBackend(page);
  await page.goto("/");
  await expect(botEntry(page)).toBeVisible();
  await expect(page.locator(".thread-list-title").filter({ hasText: "太阳风数据整理" })).toHaveCount(1);
  await expect(page.locator(".thread-list-title").filter({ hasText: "金乌 bot" })).toHaveCount(0);

  await botEntry(page).click();
  const heading = page.getByRole("heading", { name: "金乌 bot", exact: true });
  await expect(heading.getByRole("img")).toBeVisible();
  await expect(page.getByTestId("bot-intro")).toBeVisible();
  await expect(rail(page)).toBeVisible();
  await expect(rail(page).getByRole("tab")).toHaveCount(1);
  await expect(rail(page).getByRole("tab")).toHaveAccessibleName("新标签页");
  await expect(rail(page).getByRole("button", { name: "记忆" })).toBeVisible();
  await expect(rail(page).getByRole("button", { name: "文件", exact: true })).toBeVisible();
  await launchTasks(page);
  await expect(rail(page).getByRole("tab")).toHaveAccessibleName(/^任务/);
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-2")).toBeVisible();
  await expect(rail(page).getByTestId("bot-rail-footer-summary")).toContainText("2 个进行中");

  await expect(railToggle(page)).toHaveAttribute("aria-label", "收起右侧栏");
  await expect(rail(page).getByRole("button", { name: "收起右侧栏" })).toHaveCount(0);
  await railToggle(page).click();
  await expect(rail(page)).not.toBeVisible();
  await expect(railToggle(page)).toHaveAttribute("aria-label", "展开右侧栏");
  await railToggle(page).click();
  await expect(rail(page)).toBeVisible();

  await rail(page).getByRole("button", { name: "新建标签页" }).click();
  await rail(page).getByRole("button", { name: "记忆", exact: true }).click();
  await expect(rail(page).getByTestId("bot-memory-tab")).toBeVisible();
  await expect(rail(page).getByText("用户档案")).toBeVisible();
  await rail(page).getByRole("button", { name: "新建标签页" }).click();
  await rail(page).getByRole("button", { name: "文件", exact: true }).click();
  await expect(rail(page).getByTestId("bot-files-tab")).toBeVisible();
  await expect(rail(page).getByText("复核报告")).toBeVisible();
  await rail(page).getByRole("tab", { name: "任务" }).click();

  const railBox = await rail(page).boundingBox();
  expect(railBox.width).toBeGreaterThan(280);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await screenshot(page, "bot-empty-light");

  await rail(page).getByTestId("bot-task-TASK-1").click();
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByRole("button", { name: "完成任务", exact: true })).toBeVisible();
  await detail(page).getByRole("button", { name: "完成任务", exact: true }).click();
  const complete = page.getByRole("dialog", { name: "完成任务", exact: true });
  await complete.getByLabel("结论（必填）").fill("误差集中在低样本区，报告已交付。");
  await complete.getByRole("button", { name: "完成任务", exact: true }).click();
  await expect(detail(page).getByRole("region", { name: "任务结果" })).toContainText("误差集中在低样本区");
  await detail(page).getByRole("tab", { name: /^任务/ }).click();

  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-1")).toBeVisible();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
  await screenshot(page, "bot-deliveries-light");

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await screenshot(page, "bot-deliveries-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await worklog(page).getByRole("tab", { name: /^任务/ }).click();
  await rail(page).getByTestId("bot-task-TASK-2").click();
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  const dispatch = page.getByRole("dialog", { name: "派发任务", exact: true });
  await dispatch.getByLabel("目标会话").selectOption(backend.tasks.length ? "c7e341bc-9172-4917-bf00-9569d4a88c46" : "");
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(detail(page).getByText("等待派发", { exact: true })).toBeVisible();
  expect(backend.requests.filter(request => request.path.endsWith("/dispatch")).at(-1)?.body.target).toEqual({ kind: "existing", thread_id: "c7e341bc-9172-4917-bf00-9569d4a88c46" });
});

test("bot right rail shows calm empty state when no active tasks exist", async ({ page }) => {
  const backend = await mockBotBackend(page);
  for (const task of backend.tasks) {
    if (task.status === "in_progress" || task.status === "todo") {
      task.status = "canceled";
    }
  }
  await page.goto("/?view=bot");
  await launchTasks(page);
  await expect(rail(page).getByTestId("bot-tasks-empty")).toBeVisible();
  await expect(rail(page).getByText("没有等你的事，也没有在做的活")).toBeVisible();
  await expect(rail(page).getByTestId("bot-rail-footer-summary")).toContainText("没有在做的");
  await screenshot(page, "bot-rail-calm-empty");
});

for (const narrow of [false, true]) {
  test(`bot dispatch selects a one-turn model for ${narrow ? "existing mobile" : "new desktop"} worker`, async ({ page }) => {
    if (narrow) await page.setViewportSize({ width: 360, height: 700 });
    const backend = await mockBotBackend(page);
    await page.goto("/?view=bot");
    if (narrow) await openBotRail(page);
    await launchTasks(page);
    await rail(page).getByTestId("bot-task-TASK-2").click();
    await detail(page).getByRole("button", { name: "派发给会话" }).click();
    const dispatch = page.getByRole("dialog", { name: "派发任务", exact: true });
    const trigger = dispatch.getByRole("button", { name: "选择执行模型" });
    await expect(trigger).toHaveText("使用默认模型");
    if (narrow) {
      await dispatch.getByLabel("目标会话").selectOption(normalThreadId);
      await expect(trigger).toHaveText("沿用会话模型");
    }
    await dispatch.getByLabel("补充指令").fill("先核对资料来源，再整理结论。");
    await trigger.click();
    const picker = page.getByRole("dialog", { name: "选择执行模型" });
    await expect(picker.getByText("atlas/research-pro")).toBeVisible();
    await expect(picker.getByText("orion/research-pro")).toBeVisible();
    expect(await picker.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await screenshot(page, `dispatch-picker-${narrow ? "mobile" : "desktop"}`);
    await picker.getByPlaceholder("搜索模型").fill("orion");
    await picker.getByRole("button", { name: /选择模型 orion\/research-pro/ }).click();
    await expect(trigger).toHaveText("orion/research-pro");
    await trigger.click();
    await picker.getByRole("button", { name: "取消指定" }).click();
    await expect(trigger).toHaveText(narrow ? "沿用会话模型" : "使用默认模型");
    await trigger.click();
    await picker.getByRole("button", { name: /选择模型 atlas\/research-flash/ }).click();
    await expect(trigger).toHaveText("atlas/research-flash");
    expect(await dispatch.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await screenshot(page, `dispatch-selected-${narrow ? "mobile" : "desktop"}`);
    await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
    await expect(detail(page).getByText("指定模型：atlas/research-flash")).toBeVisible();
    const requests = backend.requests.filter(request => request.path.endsWith("/dispatch"));
    expect(requests).toHaveLength(1);
    expect(requests[0].body).toMatchObject({
      target: narrow ? { kind: "existing", thread_id: normalThreadId } : { kind: "new" },
      model: "atlas/research-flash", model_provider: "custom-openai", instructions: "先核对资料来源，再整理结论。",
    });
  });
}

function activity(payload) {
  return { role: "user", content: `[金乌任务动态]\n${typeof payload === "string" ? payload : JSON.stringify(payload)}` };
}

test("a bot follow-up quotes the task instead of displaying the wake as a status or user input", async ({ page }) => {
  await mockBotBackend(page, {
    messages: [
      {
        role: "user",
        content: '[金乌任务动态]\n{"task_id":"00000000-0000-4000-8000-000000000003","code":"TASK-3","title":"复核太阳风数据处理结果","revision":5,"events":[{"seq":12,"type":"completed","data":{}}]}',
      },
      { role: "assistant", content: "TASK-3 已交付，我把结论和报告放在右侧交付里了。" },
    ],
  });
  await page.goto("/?view=bot");
  await expect(page.getByTestId("bot-task-activity")).toHaveCount(0);
  const note = page.getByTestId("bot-task-quote");
  const link = note.getByRole("link", { name: /TASK-3.*复核太阳风数据处理结果/ });
  await expect(link).toHaveAttribute("href", "?view=tasks&taskId=00000000-0000-4000-8000-000000000003");
  await expect(page.getByText("[金乌任务动态]", { exact: false })).toHaveCount(0);
  await expect(page.locator(".chat-user-message").filter({ hasText: "金乌任务动态" })).toHaveCount(0);
  await expect(page.getByText("TASK-3 已交付，我把结论和报告放在右侧交付里了。")).toBeVisible();
  await screenshot(page, "bot-activity-light");
  await link.click();
  await expect(detail(page).getByRole("heading", { name: "复核太阳风数据处理结果" })).toBeVisible();
});

test("swarm reports reference the dispatched tasks across streaming and reload", async ({ page }) => {
  const swarms = [];
  const { tasks } = await mockBotBackend(page, { swarms });
  // A finished experiment is no longer in the active rail. Chat links must
  // still open the original records, including after reloading the thread.
  const [parent, observations, wind] = tasks;
  for (const task of [parent, observations]) {
    Object.assign(task, { status: "done", completed_at: wind.completed_at });
    if (task.latest_dispatch) task.latest_dispatch.state = "finished";
  }
  observations.parent_task_id = wind.parent_task_id = parent.id;
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() { window.events = this; }
      close() {}
    };
  });
  const branches = [tasks[1], tasks[2]].map((t, i) => ({
    task_code: t.code, task_id: t.id, title: t.title, branch_key: `branch_${i}`, branch_state: "done",
  }));
  const wake = activity({
    kind: "swarm_settled", code: "SWARM-1", title: tasks[0].title,
    parent_task_code: tasks[0].code, parent_task_id: tasks[0].id,
    progress: { total: 2, settled: 2, done: 2, all_settled: true },
    branches, instruction: "internal-only",
  });
  swarms.push({ id: "s1", code: "SWARM-1", title: parent.title, status: "completed",
    parent_task_id: parent.id, parent_task_code: parent.code, branches, progress: { total: 2, settled: 2, done: 2 } });
  const items = [
    { type: "userMessage", id: "u1", turnId: "run", content: "/swarm 帮我查一下两批预报为什么有差异" },
    { type: "agentMessage", id: "plan", turnId: "run", phase: "commentary", text: "我会分两路查，先核对观测资料，再对照太阳风数据的处理方式。" },
    { type: "mcpToolCall", id: "launch", turnId: "run", server: "jw", tool: "jw_bot_swarm_launch", status: "completed",
      result: { content: [{ type: "text", text: JSON.stringify({ branches, swarm: swarms[0] }) }] } },
    { type: "agentMessage", id: "a1", turnId: "run", phase: "final_answer",
      text: "我把两项检查分别派给了两个会话。「观测资料」负责列出缺测时段（TASK-2），「太阳风」负责核对处理流程（TASK-3）。等两边都查完，我会回来汇总。" },
    { type: "userMessage", id: "u2", turnId: "wake", content: wake.content },
    { type: "mcpToolCall", id: "read", turnId: "wake", server: "jw", tool: "jw_bot_swarms", status: "inProgress" },
  ];
  const snapshot = { items, activeTurnId: "wake", turnStatuses: { run: "completed" } };
  await page.route(`**/be/api/codex/threads/${botThreadId}`, route => route.fulfill({ json: snapshot }));
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const bubbles = chat.getByTestId("bot-agent-bubble");
  const dispatch = bubbles.filter({ hasText: "分别派给" });
  await expect(dispatch.getByRole("link")).toHaveText(["TASK-2", "TASK-3"]);
  await expect(dispatch.getByRole("link").first()).toHaveAttribute("href", `?view=tasks&taskId=${tasks[1].id}`);
  await expect(chat.getByTestId("bot-task-activity")).toHaveCount(0);
  await expect(chat.locator(".chat-user-message")).toHaveCount(1);
  await expect(chat.getByRole("status").locator(".sr-only")).toHaveText("金乌正在输入");
  const answer = { type: "agentMessage", id: "a2", turnId: "wake", phase: "final_answer", text: "差异来自采样时段。TASK-2 发现第二批少了两小时观测，太阳风数据的处理方式一致。" };
  items.at(-1).status = "completed";
  const emit = (...events) => page.evaluate(batch => {
    for (const event of batch) window.events.onmessage({ data: JSON.stringify(event) });
  }, events);
  await emit({ type: "item.completed", item: items.at(-1) },
    { type: "item.started", item: { ...answer, text: "" } },
    { type: "message.delta", itemId: answer.id, delta: "差异来自采样时段。" });
  const quotes = chat.getByTestId("bot-task-quote");
  await expect(quotes).toHaveCount(2);
  await expect(quotes.first()).toContainText("SWARM-1 · TASK-1");
  await expect(quotes.first().getByRole("link")).toHaveAttribute("href", `?view=tasks&taskId=${tasks[0].id}`);
  const quote = quotes.last();
  await expect(quote).toContainText("SWARM-1 · TASK-1");
  await expect(quote.getByRole("link")).toHaveAttribute("href", `?view=tasks&taskId=${tasks[0].id}`);
  items.push(answer);
  snapshot.activeTurnId = null;
  snapshot.turnStatuses.wake = "completed";
  await emit({ type: "item.completed", item: answer }, { type: "turn.completed", turnId: "wake", status: "completed" });
  const report = bubbles.filter({ hasText: "差异来自" });
  await expect(report.getByRole("link")).toHaveText(["TASK-2", /TASK-3.*复核/]);
  await expect(chat).not.toContainText(/internal-only|金乌任务动态|全部完成|branch_0/);
  await screenshot(page, "bot-swarm-reply");
  await report.getByRole("link").last().press("Enter");
  await expect(detail(page).getByRole("heading", { name: tasks[2].title })).toBeVisible();
  await expect(page).toHaveURL(/view=bot/);
  await quote.getByRole("link").click();
  await expect(detail(page).getByRole("heading", { name: tasks[0].title })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=bot");
  await page.reload();
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(quotes).toHaveCount(2);
  await expect(report.getByRole("link")).toHaveCount(2);
  expect(await chat.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await screenshot(page, "bot-swarm-mobile");
  await report.getByRole("link").first().click();
  await expect(detail(page).getByRole("heading", { name: observations.title })).toBeVisible();
});

test("task activity links open referenced tasks outside the chat too", async ({ page, context }) => {
  const { tasks } = await mockBotBackend(context, { messages: [
    activity({ code: "TASK-3", task_id: "00000000-0000-4000-8000-000000000003", title: "复核 TASK-2", events: [{ type: "created" }] }),
  ] });
  await page.goto("/?view=bot");
  const link = page.getByTestId("bot-task-activity").getByRole("link", { name: "TASK-2" });
  const copy = await link.evaluate(a => a.href);
  const other = await context.newPage();
  await other.goto(copy);
  await expect(detail(other).getByRole("heading", { name: tasks[1].title })).toBeVisible();
  await expect(other).toHaveURL(new RegExp(`taskId=${tasks[1].id}`));
  await other.close();
  for (const click of [{ modifiers: ["ControlOrMeta"] }, { button: "middle" }]) {
    const popup = context.waitForEvent("page");
    await link.click(click);
    const opened = await popup;
    await opened.bringToFront();
    await expect(detail(opened).getByRole("heading", { name: tasks[1].title })).toBeVisible();
    await opened.close();
  }
  await expect(page).toHaveURL(/view=bot/);
  await expect(detail(page)).toHaveCount(0);
});

test("task activity preserves a title and link when all events are invalid", async ({ page }) => {
  await mockBotBackend(page, { messages: [
    activity({ code: "TASK-3", title: "Review", events: [null] }),
  ] });
  await page.goto("/?view=bot");
  const note = page.getByTestId("bot-task-activity");
  await expect(note).toHaveText("TASK-3 · Review");
  await expect(note.getByRole("link", { name: "TASK-3" })).toBeVisible();
});

test("bot task activity uses compact lines and links only the task codes", async ({ page }) => {
  const event = type => ({ type, actor: { kind: "user" } });
  const task = { code: "TASK-4", title: "旧数据清洗方案" };
  await mockBotBackend(page, { messages: [
    activity({ ...task, events: [event("created")] }),
    activity({ ...task, events: [event("canceled")] }),
    activity({ title: "未编号", events: [event("reopened")] }),
    activity("合并 TASK-2 和 task-03，跳过 /task-4"),
  ] });
  await page.goto("/?view=bot");
  const notes = page.getByTestId("bot-task-activity");
  await expect(notes).toHaveText([
    "用户创建了任务 TASK-4 · 旧数据清洗方案",
    "用户取消了任务 TASK-4 · 旧数据清洗方案",
    "用户重开了任务 · 未编号",
    "合并 TASK-2 和 task-03，跳过 /task-4",
  ]);
  await expect(notes.getByRole("link")).toHaveText(["TASK-4", "TASK-4", "TASK-2", "task-03"]);
  await expect(notes.locator("svg, button")).toHaveCount(0);
  await notes.nth(1).getByRole("link").click();
  await expect(detail(page).getByRole("heading", { name: task.title })).toBeVisible();
  await notes.last().getByRole("link", { name: "task-03" }).press("Enter");
  await expect(detail(page).getByRole("heading", { name: "复核太阳风数据处理结果" })).toBeVisible();
});

test("bot task activity wraps long titles on mobile and opens the referenced task by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = `与TASK-2对照的观测序列${"ABC123".repeat(20)}`;
  await mockBotBackend(page, { messages: [
    activity({ code: "TASK-1", title, events: [
      { type: "updated", actor: { kind: "agent" }, data: { changed_fields: ["title", "priority"] } },
      { type: "dispatch_updated", data: { state: "interrupted" } },
      { type: "commented", actor: { kind: "user" } },
    ] }),
  ] });
  await page.goto("/?view=bot");
  const note = page.getByTestId("bot-task-activity");
  await expect(note.locator("p")).toHaveText([
    `Agent 更新了任务 TASK-1 · 标题、优先级 · ${title}`,
    "任务 TASK-1 运行状态更新 · 已中断",
    "用户评论了任务 TASK-1",
  ]);
  const wrapped = note.locator("p").first();
  await expect(wrapped).toHaveCSS("text-align", "center");
  expect(await wrapped.evaluate(p => p.clientHeight > parseFloat(getComputedStyle(p).lineHeight) * 1.5)).toBe(true);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const link = note.getByRole("link", { name: "TASK-2" });
  await expect(link).toHaveCSS("color", "rgb(147, 197, 253)");
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await note.getByRole("link").first().focus();
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(detail(page).getByRole("heading", { name: "整理活动区观测资料" })).toBeVisible();
});

test("ordinary chat only styles marked task activity and leaves user text alone", async ({ page }) => {
  const { tasks } = await mockBotBackend(page);
  const items = [
    "保留 TASK-1 这段原文",
    activity({ code: "TASK-2", title: "整理活动区观测资料", events: [{ type: "dispatched", actor: { kind: "bot" } }] }).content,
  ].map((text, i) => ({ type: "userMessage", id: `msg-${i}`, turnId: `turn-${i}`, content: [{ type: "text", text }] }));
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route => route.fulfill({ json: { items, activeTurnId: null } }));
  await page.goto(`/?threadId=${normalThreadId}`);
  await expect(page.locator(".chat-user-message")).toHaveText("保留 TASK-1 这段原文");
  const note = page.getByTestId("bot-task-activity");
  await expect(note).toHaveText("金乌 bot 派发了任务 TASK-2 · 整理活动区观测资料");
  await expect(note.locator("p")).toHaveCSS("text-align", "center");
  await note.getByRole("link", { name: "TASK-2" }).click();
  await expect(page).toHaveURL(new RegExp(`taskId=${tasks[1].id}`));
  await expect(detail(page).getByRole("heading", { name: tasks[1].title })).toBeVisible();
});

test("bot task activity keeps swarm context and links branch and conclusion codes", async ({ page }) => {
  await mockBotBackend(page, { messages: [
    activity({ kind: "swarm_settled", code: "SWARM-1", title: "核对结果", goal: "参考 TASK-1",
      progress: { total: 2, settled: 2, failed: 1, done: 1, all_settled: true },
      branches: [
        { task_code: "TASK-3", branch_state: "failed", title: "重新采样" },
        { task_code: "TASK-2", branch_state: "done", title: "审阅", conclusion: "见 TASK-4" },
      ], instruction: "internal-only",
    }),
  ] });
  await page.goto("/?view=bot");
  const note = page.getByTestId("bot-task-activity");
  await expect(note).toContainText("SWARM-1 · 核对结果");
  await expect(note).not.toContainText("internal-only");
  await expect(note.getByRole("listitem")).toHaveText(["TASK-2 · 审阅 · 已完成 · 见 TASK-4", "TASK-3 · 重新采样 · 失败"]);
  await expect(note.getByRole("link")).toHaveText(["TASK-1", "TASK-2", "TASK-4", "TASK-3"]);
});

test("bot updates one progress bubble across tools and folds it into the trace on the first answer text", async ({ page }) => {
  await mockBotBackend(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() { window.events = this; }
      close() {}
    };
    // Capture even short-lived entry animations at insertion, before assertions run.
    window.bubbleEntries = new Set();
    new MutationObserver(() => {
      for (const bubble of document.querySelectorAll('[data-testid="bot-agent-bubble"]')) {
        for (const animation of bubble.getAnimations()) window.bubbleEntries.add(animation);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const turnId = "comparison";
  const items = [
    { id: "question", type: "userMessage", turnId, content: [{ type: "text", text: "核对预报清单" }] },
    { id: "tasks", type: "mcpToolCall", turnId, server: "jw", tool: "jw_bot_tasks", status: "inProgress" },
  ];
  const snapshot = { items, activeTurnId: turnId };
  await page.route(`**/be/api/codex/threads/${botThreadId}`, route => route.fulfill({ json: snapshot }));
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const bubbles = chat.getByTestId("bot-agent-bubble");
  const toggle = chat.getByRole("button", { name: /展开过程|收起过程/ });
  const historyRows = chat.getByRole("list", { name: "进度记录" }).getByRole("listitem");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(chat.getByRole("status")).toHaveText("金乌正在输入");
  await bubbles.evaluate(node => { window.progressBubble = node; });
  expect(await page.evaluate(() => window.bubbleEntries.size)).toBe(0);
  await toggle.focus();
  const emit = (...events) => page.evaluate(batch => {
    for (const event of batch) window.events.onmessage({ data: JSON.stringify(event) });
  }, events);
  items[1].status = "completed";
  const first = { id: "first", type: "agentMessage", turnId, phase: "commentary", text: "已读取清单。" };
  await emit(
    { type: "item.completed", item: items[1] },
    { type: "item.started", item: { ...first, text: "" } },
    { type: "message.delta", itemId: first.id, delta: "已读取" },
  );
  await expect(bubbles).toHaveText(["已读取"]);
  await emit({ type: "message.delta", itemId: first.id, delta: "清单。" });
  await expect(bubbles).toHaveText([first.text]);
  items.push(
    first,
    { id: "more", type: "agentMessage", turnId, phase: "commentary", text: "开始对比。" },
    { id: "match", type: "commandExecution", turnId, command: "python match.py", status: "completed" },
    { id: "reason", type: "reasoning", turnId, text: "内部推理" },
    { id: "next", type: "agentMessage", turnId, phase: "commentary", text: "已匹配 24 次预报。" },
  );
  await emit(...items.slice(2, 4).map(item => ({ type: "item.completed", item })));
  await expect(bubbles).toHaveText(["开始对比。"]);
  await emit(...items.slice(4).map(item => ({ type: "item.completed", item })));
  const updates = [first.text, "开始对比。", "已匹配 24 次预报。"];
  await expect(bubbles).toHaveText([updates.at(-1)]);
  expect(await bubbles.evaluate(node => node === window.progressBubble)).toBe(true);
  await expect(chat.getByRole("status")).toHaveText("已匹配 24 次预报。");
  await expect(toggle).toBeFocused();
  await expect(chat).not.toContainText(/已读取清单|开始对比|内部推理|jw_bot_tasks|python match/);
  await screenshot(page, "bot-progress-live");
  await toggle.click();
  await expect(historyRows).toHaveText(updates.slice(0, -1));
  await expect(bubbles).toHaveText([updates.at(-1)]);
  await expect(chat.getByRole("list", { name: "关键步骤" })).toContainText("查看任务进度");
  await expect(chat).not.toContainText(/内部推理|jw_bot_tasks|python match/);
  await chat.getByRole("button", { name: "查看执行记录" }).click();
  const log = page.getByRole("dialog", { name: "执行记录" });
  await expect(log).toContainText("jw_bot_tasks");
  await expect(log).toContainText("python match.py");
  await expect(log).toContainText(first.text);
  await page.keyboard.press("Escape");
  await toggle.click();

  items.push(
    { id: "check", type: "commandExecution", turnId, command: "python verify.py", status: "failed" },
    { id: "retry", type: "commandExecution", turnId, command: "python verify.py", status: "completed" },
  );
  await emit(...items.slice(-2).map(item => ({ type: "item.completed", item })));
  await expect(bubbles).toHaveText([updates.at(-1)]);
  await expect(chat).not.toContainText("含失败步骤");
  await toggle.click();
  await expect(chat.getByRole("list", { name: "关键步骤" })).toContainText("运行命令失败");
  const answer = { id: "result", type: "agentMessage", turnId, phase: "final_answer", text: "两版共有 33 次预报。" };
  await emit({ type: "item.started", item: { ...answer, text: "" } });
  await expect(bubbles).toHaveText([updates.at(-1)]);
  await emit({ type: "message.delta", itemId: answer.id, delta: "两版共有" });
  await expect(bubbles).toHaveText(["两版共有"]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(chat).not.toContainText(/已读取清单|开始对比|已匹配|含失败步骤/);
  items.push(answer);
  snapshot.activeTurnId = null;
  snapshot.turnStatuses = { [turnId]: "completed" };
  await emit({ type: "item.completed", item: answer }, { type: "turn.completed", turnId, status: "completed" });
  await expect(toggle).toHaveAccessibleName("展开过程");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(bubbles).toHaveText([answer.text]);
  await expect(chat.getByRole("button", { name: "重新生成回答" })).toHaveCount(1);
  await screenshot(page, "bot-progress-done");
  await toggle.click();
  await expect(historyRows).toHaveText(updates);
  await expect(bubbles).toHaveText([answer.text]);
  expect(await page.evaluate(() => window.bubbleEntries.size)).toBe(1);
  await screenshot(page, "bot-progress-expanded");

  // Hold history until the loading state has painted on a fresh page.
  let release;
  const history = new Promise(resolve => { release = resolve; });
  await page.route(`**/be/api/codex/threads/${botThreadId}`, async route => {
    await history;
    await route.fallback();
  });
  await page.reload();
  await expect(chat.getByText("加载中…", { exact: true })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  release();
  await expect(bubbles).toHaveText([answer.text]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(chat).not.toContainText(/已读取清单|开始对比|已匹配/);
  await toggle.click();
  await expect(historyRows).toHaveText(updates);
  expect(await page.evaluate(() => window.bubbleEntries.size)).toBe(0);
});

test("bot keeps unanswered progress and visible approval, interruption and failure states", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page);
  const turns = ["interrupted", "failed", "waiting"];
  const items = turns.flatMap(turnId => [
    { id: `user-${turnId}`, type: "userMessage", turnId, content: "检查交付" },
    { id: `older-${turnId}`, type: "agentMessage", turnId, phase: "commentary", text: "开始核对。" },
    { id: `newer-${turnId}`, type: "agentMessage", turnId, phase: "commentary",
      text: turnId === "waiting" ? "需要你确认数据范围。" : "已核对一组。" },
  ]);
  const snapshot = {
    items, activeTurnId: "waiting", turnStatuses: { interrupted: "interrupted", failed: "failed" },
    pendingApprovals: [{ approvalId: "x", method: "shell", params: {} }],
  };
  await page.route(`**/be/api/codex/threads/${botThreadId}`, route => route.fulfill({ json: snapshot }));
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  await expect(chat.getByTestId("bot-agent-bubble")).toHaveText(["已核对一组。", "已核对一组。", "需要你确认数据范围。"]);
  await expect(chat.getByRole("button", { name: /展开过程/ })).toHaveText([/已中断/, /执行失败/, /待你确认/]);
  await expect(chat).not.toContainText("开始核对。");
  expect(await chat.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("Bot only exposes actions for the hovered message and keeps them reachable", async ({ page }) => {
  await mockBotBackend(page, { messages: [
    { role: "user", content: "查看进度" },
    { role: "assistant", content: "已完成核对。" },
  ] });
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const edit = chat.getByRole("button", { name: "编辑消息" });
  const regenerate = chat.getByRole("button", { name: "重新生成回答" });
  await expect(edit).toHaveCSS("pointer-events", "none");
  await expect(regenerate).toHaveCSS("pointer-events", "none");
  await chat.getByText("查看进度", { exact: true }).hover();
  await expect(regenerate).toHaveCSS("pointer-events", "none");
  await edit.click();
  await expect(chat.getByRole("textbox", { name: "编辑消息" })).toHaveValue("查看进度");
  await page.keyboard.press("Escape");
  await chat.getByText("已完成核对。", { exact: true }).hover();
  await expect(edit).toHaveCSS("pointer-events", "none");
  await regenerate.hover();
  await page.mouse.move(0, 0);
  await expect(regenerate).toHaveCSS("pointer-events", "none");
});

test("starting a new bot conversation archives history and lets the user view or resume it", async ({ page }) => {
  await mockBotBackend(page, {
    messages: [
      { role: "user", content: "整理本周耀斑观测任务" },
      { role: "assistant", content: "早上好，我会继续跟进任务。" },
    ],
  });
  await page.goto("/?view=bot");
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(page.getByText("早上好，我会继续跟进任务。")).toBeVisible();

  await newChatButton(page).click();
  await expect(page.getByTestId("bot-intro")).toBeVisible();
  await expect(page.getByText("早上好，我会继续跟进任务。")).toHaveCount(0);

  await historyButton(page).click();
  await expect(page.getByRole("menuitem", { name: /整理本周耀斑观测任务/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /整理本周耀斑观测任务/ }).click();
  await expect(page.getByText("正在查看历史对话")).toBeVisible();
  await expect(page.getByText("早上好，我会继续跟进任务。")).toBeVisible();

  await page.getByRole("button", { name: "继续此对话" }).click();
  await expect(page.getByText("正在查看历史对话")).toHaveCount(0);
  await expect(page.getByText("早上好，我会继续跟进任务。")).toBeVisible();
});

test("narrow screens keep the bot rail reachable and the session list usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page, { messages: [{ role: "assistant", content: "晚上好，需要我整理今天的会话吗？" }] });
  await page.goto("/");
  await page.getByRole("button", { name: "打开研究会话" }).click();
  await expect(page.getByRole("button", { name: /金乌 bot/ })).toBeVisible();
  await page.getByRole("button", { name: /金乌 bot/ }).first().click();
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(page.getByTestId("bot-intro")).toHaveCount(0);
  await openBotRail(page);
  await expect(rail(page)).toBeVisible();
  await launchTasks(page);
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await expect(rail(page)).toHaveCSS("width", "390px");
  await screenshot(page, "bot-mobile-rail");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await rail(page).getByRole("button", { name: "关闭 任务", exact: true }).click();
  await expect(rail(page)).not.toBeVisible();
});

test("Bot messages scroll behind both frosted edges without blurring the controls", async ({ page }) => {
  await mockBotBackend(page, {
    messages: Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `第 ${i + 1} 条消息` })),
  });
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  await expect(chat.getByText("第 24 条消息", { exact: true })).toBeVisible();
  const header = page.getByRole("banner", { name: "金乌 bot" });
  const composer = page.locator(".chat-composer-field");
  const viewport = await chat.boundingBox();
  const top = await header.boundingBox();
  const bottom = await composer.boundingBox();
  expect(viewport.y).toBeCloseTo(top.y, 0);
  expect(viewport.y + viewport.height).toBeGreaterThanOrEqual(bottom.y + bottom.height);
  expect(await chat.evaluate(node => {
    const { right, bottom } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(right - 3, bottom - 32));
  })).toBe(true);
  await chat.evaluate(node => { node.scrollTop = node.scrollHeight / 2; });
  const dock = page.locator(".bot-composer-dock");
  const blurStarts = await dock.evaluate(node => ["::before", "::after"].map(pseudo => getComputedStyle(node, pseudo).top));
  expect(blurStarts).toEqual(["0px", "0px"]);
  for (const edge of [header, dock]) {
    await expect(edge).toHaveCSS("filter", "none");
    const layers = await edge.evaluate(node => ["::before", "::after"].map(pseudo => {
      const style = getComputedStyle(node, pseudo);
      return { blur: style.backdropFilter, mask: style.maskImage, pointer: style.pointerEvents };
    }));
    for (const layer of layers) {
      expect(layer.blur).toMatch(/blur\([1-9]/);
      expect(layer.mask).toContain("linear-gradient");
      expect(layer.pointer).toBe("none");
    }
  }
  await historyButton(page).click();
  await expect(page.getByRole("menuitem", { name: /第 1 条消息/ })).toBeVisible();
});

for (const notice of ["error", "paused"]) {
  test(`Bot messages fade below the ${notice} notice on narrow screens`, async ({ page }) => {
    await page.setViewportSize({ width: 477, height: 665 });
    const backend = await mockBotBackend(page, {
      messages: Array.from({ length: 18 }, (_, i) => ({ role: "assistant", content: `进度 ${i + 1}` })),
      botStatus: notice === "error" ? "error" : "idle",
    });
    backend.setPaused(notice === "paused");
    await page.goto("/?view=bot");
    const chat = page.locator("[data-jw-chat-scroll-root]");
    const header = page.getByRole("banner", { name: "金乌 bot" });
    const banner = header.getByText(notice === "error" ? /连接异常/ : /后台跟进已暂停/);
    await expect(banner).toBeVisible();
    await expect(chat.getByText("进度 18", { exact: true })).toBeInViewport();
    const bounds = await header.boundingBox();
    expect((await chat.boundingBox()).y).toBeCloseTo(bounds.y, 0);
    const fade = await header.evaluate(node => getComputedStyle(node, "::before").bottom);
    expect(parseFloat(fade)).toBeLessThan(0);

    await chat.hover();
    await page.mouse.wheel(0, -3000);
    const first = chat.locator(".bot-incoming").first();
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await first.boundingBox()).y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
    if (notice === "paused") {
      await header.getByRole("button", { name: "恢复" }).click();
      await expect(banner).toHaveCount(0);
      await expect.poll(async () => (await first.boundingBox()).y).toBeLessThan(bounds.y + bounds.height);
    }
  });
}

test("growing a Bot draft keeps the latest reply visible unless the reader scrolled up", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page, {
    messages: Array.from({ length: 15 }, (_, i) => ({ role: "assistant", content: `第 ${i + 1} 批已核对。` })),
  });
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  const latest = chat.locator(".bot-incoming").filter({ hasText: "第 15 批已核对。" });
  const clearOfInput = async () => {
    const reply = await latest.boundingBox();
    return reply.y + reply.height <= (await input.boundingBox()).y;
  };
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect.poll(clearOfInput).toBe(true);
  const initial = await input.boundingBox();
  const draft = "请列出\n日期、\n时间、\n等级、\n预报、\n实测值。";
  await input.fill(draft);
  await expect.poll(async () => (await input.boundingBox()).height).toBeGreaterThan(initial.height);
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect.poll(clearOfInput).toBe(true);

  await chat.hover();
  await page.mouse.wheel(0, -1500);
  await expect.poll(() => chat.evaluate(node => node.scrollTop)).toBe(0);
  const first = chat.locator(".bot-incoming").filter({ hasText: "第 1 批已核对。" });
  await expect(first).toBeInViewport({ ratio: 1 });
  await input.fill(`${draft}\n按月份分组。`);
  const header = await page.locator(".bot-head").boundingBox();
  expect((await first.boundingBox()).y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(await chat.evaluate(node => node.scrollTop)).toBe(0);
  await expect(latest).not.toBeInViewport();
});

test("cold bot navigation cannot send before the bot thread id resolves", async ({ page }) => {
  const backend = await mockBotBackend(page, { infoDelayMs: 1_200 });
  await page.goto(`/?view=bot&threadId=${normalThreadId}`);
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(page.getByText("正在连接金乌 bot…")).toBeVisible();
  await expect(page.getByPlaceholder("向金乌提问……")).toHaveCount(0);
  await expect(page.getByPlaceholder("向金乌提问……")).toBeVisible({ timeout: 10_000 });
  await page.getByPlaceholder("向金乌提问……").fill("整理今天的会话");
  await page.getByRole("button", { name: "发送消息" }).click();
  await expect.poll(() => backend.requests.filter(request => request.path === "/api/codex/turns").at(-1)?.body.threadId).toBe(botThreadId);
});

test("tasks view returns to the bot conversation instead of a plain session", async ({ page }) => {
  await mockBotBackend(page, { messages: [{ role: "assistant", content: "需要我整理什么？" }] });
  await page.goto("/?view=bot");
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "任务", exact: true }).click();
  await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "返回会话" }).click();
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(page.getByTestId("bot-intro")).toHaveCount(0);
});

test("keyboard opens the bot conversation and closes the rail", async ({ page }) => {
  await mockBotBackend(page, { messages: [{ role: "assistant", content: "需要我整理什么？" }] });
  await page.goto("/");
  await botEntry(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await rail(page).getByRole("button", { name: /^任务/ }).press("Enter");
  await expect(page.getByTestId("bot-task-TASK-1")).toBeVisible();
  await page.getByTestId("bot-task-TASK-1").focus();
  await page.keyboard.press("Enter");
  await expect(detail(page).getByRole("heading", { level: 2 })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(detail(page)).toBeHidden();
  await railToggle(page).press("Enter");
  await expect(detail(page)).toBeVisible();
});

test("interrupted task offers a confirmed retry in the original conversation", async ({ page }) => {
  const backend = await mockBotBackend(page);
  const task = backend.tasks[0];
  const original = task.latest_dispatch;
  original.state = "interrupted";
  task.active_dispatch_id = original.id;
  await page.goto("/?view=bot");
  await launchTasks(page);
  await rail(page).getByTestId("bot-task-TASK-1").click();
  const state = detail(page).getByRole("region", { name: "派发状态" });
  await expect(state).toContainText("本轮已中断");
  await expect(state.getByRole("alert")).toHaveCount(0);
  await screenshot(page, "interrupted");
  await detail(page).getByRole("button", { name: "重新派发" }).click();
  const dialog = page.getByRole("dialog", { name: "派发任务", exact: true });
  await expect(dialog.getByLabel("目标会话")).toHaveValue(original.thread_id);
  const model = dialog.getByRole("button", { name: "选择执行模型" });
  await expect(model).toHaveText("沿用会话模型");
  await model.click();
  await page.getByRole("button", { name: /选择模型 orion\/research-pro/ }).click();
  await expect(model).toHaveText("orion/research-pro");
  await screenshot(page, "retry-model");
  const requests = () => backend.requests.filter(request => request.path.endsWith("/dispatch"));
  expect(requests()).toHaveLength(0);
  await dialog.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(state).toContainText("等待派发");
  await expect(detail(page).getByRole("button", { name: "派发给会话" })).toBeDisabled();
  expect(requests()).toHaveLength(1);
  expect(requests()[0].body).toMatchObject({
    target: { kind: "existing", thread_id: original.thread_id },
    model: "orion/research-pro", model_provider: "custom-openai",
  });
});
