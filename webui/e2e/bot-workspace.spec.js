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
  for (const task of [...children, parent]) {
    await closed.getByTestId(`bot-task-${task.code}`).click();
    await expect(detail(page).getByRole("heading", { name: task.title })).toBeVisible();
    await detail(page).getByRole("button", { name: "← 工作记录" }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  await toggle.click();
  await expect(closed.getByText("三组回测已完成")).toHaveCount(0);
  await panel.getByRole("tab", { name: /交付.*5/ }).click();
  await panel.getByTestId("bot-delivery-TASK-6").click();
  await expect(detail(page).getByRole("heading", { name: children[0].title })).toBeVisible();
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
  const active = rail(page).getByRole("region", { name: "进行中的任务" });
  await expect(rail(page).getByRole("tab", { name: /任务.*2/ })).toBeVisible();
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await worklog(page).getByRole("tab", { name: /已结束.*1/ }).click();
  await expect(worklog(page).getByTestId("bot-task-TASK-4")).toBeVisible();
  await expect(worklog(page)).not.toContainText(done.title);
  await worklog(page).getByRole("button", { name: "← 返回" }).click();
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

test("bot Markdown delivery reuses the task rail and preserves the comment draft", async ({ page }) => {
  await mockBotBackend(page);
  await page.goto("/?view=bot");
  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await worklog(page).getByTestId("bot-delivery-TASK-3").click();
  const comment = detail(page).locator("textarea").first();
  await comment.fill("保留这条评论");
  await detail(page).getByRole("button", { name: "预览 复核报告" }).click();
  const preview = detail(page).getByRole("region", { name: "文件预览 deliverables/review.md" });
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
  await detail(page).getByRole("button", { name: "← 工作记录" }).click();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
});

test("bot entry opens a simple conversation with 3-tab right rail and worklog", async ({ page }) => {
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
  await expect(rail(page).getByRole("tab", { name: "任务" })).toBeVisible();
  await expect(rail(page).getByRole("tab", { name: "记忆" })).toBeVisible();
  await expect(rail(page).getByRole("tab", { name: "文件" })).toBeVisible();
  await expect(rail(page).getByRole("button", { name: "收起右侧栏" })).not.toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-2")).toBeVisible();
  await expect(rail(page).getByTestId("bot-rail-footer-summary")).toContainText("2 个进行中");

  await expect(railToggle(page)).toHaveAttribute("aria-label", "收起右侧栏");
  await railToggle(page).click();
  await expect(rail(page)).not.toBeVisible();
  await expect(railToggle(page)).toHaveAttribute("aria-label", "展开右侧栏");
  await railToggle(page).click();
  await expect(rail(page)).toBeVisible();

  await rail(page).getByRole("tab", { name: "记忆" }).click();
  await expect(rail(page).getByTestId("bot-memory-tab")).toBeVisible();
  await expect(rail(page).getByText("用户档案")).toBeVisible();
  await rail(page).getByRole("tab", { name: "文件" }).click();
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
  await detail(page).getByRole("button", { name: "← 任务" }).click();

  await rail(page).getByTestId("bot-rail-worklog-btn").click();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-1")).toBeVisible();
  await expect(worklog(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
  await screenshot(page, "bot-deliveries-light");

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await screenshot(page, "bot-deliveries-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await worklog(page).getByRole("button", { name: "← 返回" }).click();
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

test("bot task activity messages are not shown as user input", async ({ page }) => {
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
  await expect(page.getByTestId("bot-task-activity")).toBeVisible();
  await expect(page.getByTestId("bot-task-activity")).toContainText("任务动态");
  await expect(page.getByTestId("bot-task-activity")).toContainText("TASK-3");
  await expect(page.getByTestId("bot-task-activity")).toContainText("提交了交付");
  await expect(page.getByText("[金乌任务动态]", { exact: false })).toHaveCount(0);
  await expect(page.locator(".chat-user-message").filter({ hasText: "金乌任务动态" })).toHaveCount(0);
  await expect(page.getByText("TASK-3 已交付，我把结论和报告放在右侧交付里了。")).toBeVisible();
  await screenshot(page, "bot-activity-light");
});

test("bot streams into one bubble until a tool separates replies and keeps one folded process", async ({ page }) => {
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
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(chat.getByRole("status")).toHaveText("正在查看任务进度");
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
  await emit(...items.slice(2).map(item => ({ type: "item.completed", item })));
  const updates = [/已读取清单。\s*开始对比。/, "已匹配 24 次预报。"];
  await expect(bubbles).toHaveText(updates);
  await expect(chat.getByRole("status")).toHaveText("已匹配 24 次预报。");
  await expect(toggle).toBeFocused();
  await expect(chat).not.toContainText(/内部推理|jw_bot_tasks|python match/);
  await toggle.click();
  await expect(chat.getByRole("list", { name: "关键步骤" })).toContainText("查看任务进度");
  await expect(chat).not.toContainText(/内部推理|jw_bot_tasks|python match/);
  await chat.getByRole("button", { name: "查看执行记录" }).click();
  const log = page.getByRole("dialog", { name: "执行记录" });
  await expect(log).toContainText("jw_bot_tasks");
  await expect(log).toContainText("python match.py");
  await page.keyboard.press("Escape");
  await toggle.click();

  items.push({ id: "check", type: "commandExecution", turnId, command: "python verify.py", status: "completed" });
  await emit({ type: "item.completed", item: items.at(-1) });
  await expect(bubbles).toHaveText(updates);
  const answer = { id: "result", type: "agentMessage", turnId, phase: "final_answer", text: "两版共有 33 次预报。" };
  items.push(answer);
  snapshot.activeTurnId = null;
  snapshot.turnStatuses = { [turnId]: "completed" };
  await emit({ type: "item.completed", item: answer }, { type: "turn.completed", turnId, status: "completed" });
  await expect(toggle).toContainText("已完成");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(bubbles).toHaveText([...updates, answer.text]);
  await expect(chat.getByRole("button", { name: "重新生成回答" })).toHaveCount(1);
  await toggle.click();
  await expect(bubbles).toHaveText([...updates, answer.text]);
  expect(await page.evaluate(() => window.bubbleEntries.size)).toBe(3);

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
  await expect(bubbles).toHaveText([...updates, answer.text]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate(() => window.bubbleEntries.size)).toBe(0);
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
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await expect(rail(page)).toHaveCSS("width", "390px");
  await screenshot(page, "bot-mobile-rail");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await rail(page).getByRole("button", { name: "收起右侧栏" }).click();
  await expect(rail(page)).not.toBeVisible();
});

test("growing a Bot draft keeps the latest reply visible unless the reader scrolled up", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page, {
    messages: Array.from({ length: 15 }, (_, i) => ({ role: "assistant", content: `第 ${i + 1} 批已核对。` })),
  });
  await page.goto("/?view=bot");
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  const latest = chat.getByText("第 15 批已核对。");
  await expect(latest).toBeInViewport({ ratio: 1 });
  const initial = await input.boundingBox();
  const draft = "请列出\n日期、\n时间、\n等级、\n预报、\n实测值。";
  await input.fill(draft);
  await expect.poll(async () => (await input.boundingBox()).height).toBeGreaterThan(initial.height);
  await expect(latest).toBeInViewport({ ratio: 1 });

  await chat.hover();
  await page.mouse.wheel(0, -1500);
  await expect(chat.getByText("第 1 批已核对。")).toBeInViewport();
  await input.fill(`${draft}\n按月份分组。`);
  await expect(chat.getByText("第 1 批已核对。")).toBeInViewport();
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
