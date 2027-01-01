import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { mockTaskBackend, otherTaskThreadId, taskFixture, taskThreadId } from "./helpers/task-backend.js";

const renders = process.env.TASK_SCREENSHOT_DIR;
const settled = page => page.locator(".task-detail-dock:not([hidden])").evaluateAll(docks => docks.every(dock => Math.abs(dock.getBoundingClientRect().width - dock.querySelector(".task-detail-drawer").getBoundingClientRect().width) < 1));
async function screenshot(page, name) { if (renders) { await expect.poll(() => settled(page)).toBe(true); await mkdir(renders, { recursive: true }); await page.screenshot({ path: `${renders}/${name}.png` }); } }
const detail = page => page.getByRole("complementary", { name: "任务详情" });

test("create, dispatch, polling, results, complete, cancel and reopen", async ({ page }) => {
  const backend = await mockTaskBackend(page);
  await page.goto("/?view=tasks");
  await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "新建任务", exact: true }).first().click();
  const create = page.getByRole("dialog", { name: "新建任务" });
  await create.getByLabel("标题", { exact: true }).fill("比较两批耀斑预报的误差");
  await create.getByLabel("描述", { exact: true }).fill("比较观测数据并交付报告。");
  await create.getByRole("button", { name: "创建任务", exact: true }).click();
  await expect(detail(page)).toBeVisible();
  const task = backend.tasks[0];
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  let dispatch = page.getByRole("dialog", { name: "派发任务" });
  await dispatch.getByLabel("目标会话").selectOption("c7e341bc-9172-4917-bf00-9569d4a88c46");
  await dispatch.getByLabel("补充指令").fill("先检查已有报告");
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(detail(page).getByText("等待派发", { exact: true })).toBeVisible();
  backend.setDispatch(task.id, "running");
  backend.agentComment(task.id);
  await expect(detail(page).getByText("已核对数据版本，正在整理分析报告。")).toBeVisible({ timeout: 10000 });
  backend.agentComplete(task.id);
  await expect(detail(page).getByRole("region", { name: "任务结果" })).toContainText("误差集中在低样本区");
  await detail(page).getByRole("button", { name: "预览 误差分析报告" }).click();
  const preview = detail(page).getByRole("region", { name: "文件预览 deliverables/analysis.md" });
  await expect(preview.getByRole("heading", { name: "误差分析报告" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(preview.locator("script")).toHaveCount(0);
  await expect(preview).toContainText("<script>");
  expect(await page.evaluate(() => window.taskArtifactExecuted)).toBeUndefined();
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(preview).toHaveCSS("width", `${page.viewportSize().width}px`);
  await expect(preview.getByRole("button", { name: "编辑文件" })).toHaveCount(0);
  const previewDownload = page.waitForEvent("download");
  await preview.getByRole("button", { name: "下载", exact: true }).click();
  expect((await previewDownload).suggestedFilename()).toBe("analysis.md");
  await page.keyboard.press("Escape");
  await preview.getByRole("button", { name: "关闭预览" }).click();
  const download = page.waitForEvent("download");
  await detail(page).getByRole("button", { name: "下载 误差分析报告" }).click();
  expect((await download).suggestedFilename()).toBe("analysis.md");
  await detail(page).getByRole("button", { name: "重开任务" }).click();
  await expect(detail(page).getByRole("button", { name: "完成任务", exact: true })).toBeEnabled();
  await detail(page).getByRole("button", { name: "完成任务", exact: true }).click();
  let complete = page.getByRole("dialog", { name: "完成任务", exact: true });
  await expect(complete.getByRole("button", { name: "完成任务", exact: true })).toBeDisabled();
  await complete.getByLabel("结论（必填）").fill("人工复核通过，最终报告已确认。");
  await complete.getByRole("button", { name: "附加会话文件" }).click();
  const attachment = complete.getByRole("group", { name: "产物 1" });
  await attachment.getByLabel("来源会话").selectOption(otherTaskThreadId);
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("");
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await attachment.getByRole("button", { name: /exports\/summary\.csv/ }).click();
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("exports/summary.csv");
  backend.conflict();
  await complete.getByRole("button", { name: "完成任务", exact: true }).click();
  await expect(complete.getByRole("alert")).toContainText("任务已被更新");
  await complete.getByRole("button", { name: "完成任务", exact: true }).click();
  await expect(detail(page).getByRole("region", { name: "任务结果" })).toContainText("人工复核通过");
  expect(backend.requests.filter(request => request.path.endsWith("/complete")).at(-1).body.artifacts).toEqual([
    { thread_id: otherTaskThreadId, path: "exports/summary.csv" },
  ]);
  await detail(page).getByText("历史交付结果", { exact: false }).click();
  await expect(detail(page).getByRole("region", { name: "历史结果" })).toContainText("误差集中在低样本区");
  await detail(page).getByRole("button", { name: "重开任务" }).click();
  await detail(page).getByRole("button", { name: "更多任务操作" }).click();
  await page.getByRole("menuitem", { name: "取消任务" }).click();
  const cancel = page.getByRole("dialog", { name: "取消任务", exact: true });
  await expect(cancel.getByRole("button", { name: "取消任务", exact: true })).toBeDisabled();
  await cancel.getByLabel("取消原因（必填）").fill("输入数据需要重新准备。");
  await cancel.getByRole("button", { name: "取消任务", exact: true }).click();
  await expect(detail(page).getByText("输入数据需要重新准备。")).toBeVisible();
  await detail(page).getByRole("button", { name: "重开任务" }).click();
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  dispatch = page.getByRole("dialog", { name: "派发任务" });
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  expect(backend.requests.filter(request => request.path.endsWith("/dispatch")).at(-1).body.target).toEqual({ kind: "new" });
  await detail(page).getByRole("button", { name: "收起任务详情" }).click();
  await expect(page.getByTestId("task-row-TASK-1")).toBeVisible();
  await page.getByRole("button", { name: "看板", exact: true }).click();
  await expect(page.getByTestId("task-column-in_progress").getByTestId("task-card-TASK-1")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "看板", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("task-column-done").scrollIntoViewIfNeeded();
  await page.getByTestId("task-card-TASK-1").dragTo(page.getByTestId("task-column-done"));
  complete = page.getByRole("dialog", { name: "完成任务", exact: true });
  await expect(complete).toBeVisible();
  await complete.getByLabel("结论（必填）").fill("看板验收完成。");
  await complete.getByRole("button", { name: "完成任务", exact: true }).click();
  await expect(page.getByTestId("task-column-done").getByTestId("task-card-TASK-1")).toBeVisible();
  expect(backend.unexpected).toEqual([]);
});

test("task dispatch keeps the explicit model on rejection and only inherits after reset", async ({ page }) => {
  const backend = await mockTaskBackend(page, { seeded: true });
  await page.route("**/be/api/tasks/dispatch-models", route => route.fulfill({
    json: { model_provider: "openai", models: ["example-model"] },
  }));
  await page.route("**/be/api/tasks/*/dispatch", route => {
    expect(route.request().postDataJSON()).toMatchObject({ model: "example-model", model_provider: "openai" });
    return route.fulfill({ status: 400, json: { error: { code: "model_unavailable", message: "指定的执行模型不可用" } } });
  }, { times: 1 });
  await page.goto("/?view=tasks");
  await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  const dispatch = page.getByRole("dialog", { name: "派发任务", exact: true });
  const trigger = dispatch.getByRole("button", { name: "选择执行模型" });
  await trigger.click();
  await page.getByRole("button", { name: /选择模型 example-model/ }).click();
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(dispatch.getByRole("alert")).toContainText("指定的执行模型不可用");
  await expect(trigger).toHaveText("example-model");
  await trigger.click();
  await page.getByRole("button", { name: "取消指定" }).click();
  await expect(trigger).toHaveText("使用默认模型");
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(detail(page).getByText("等待派发", { exact: true })).toBeVisible();
  expect(backend.requests.filter(request => request.path.endsWith("/dispatch"))).toHaveLength(1);
});

test("filters, edits, polling failures and dispatch error states", async ({ page }) => {
  const backend = await mockTaskBackend(page, { seeded: true });
  await page.goto("/?view=tasks");
  await page.getByLabel("筛选优先级").selectOption("urgent");
  await expect(page.getByTestId("task-row-TASK-3")).toBeVisible();
  await expect(page.getByTestId("task-row-TASK-1")).toHaveCount(0);
  await page.getByRole("button", { name: "清除筛选", exact: true }).click();
  await page.getByLabel("搜索任务").fill("比较两批");
  await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
  await detail(page).getByRole("button", { name: "更多任务操作" }).click();
  await page.getByRole("menuitem", { name: "编辑标题与描述" }).click();
  await detail(page).getByLabel("描述", { exact: true }).fill("更新的研究范围");
  backend.remoteEdit(backend.tasks[0].id, { title: "另一端修改的标题" });
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(detail(page).getByRole("alert")).toContainText("已合并最新内容");
  await expect(detail(page).getByLabel("标题", { exact: true })).toHaveValue("另一端修改的标题");
  await expect(detail(page).getByLabel("描述", { exact: true })).toHaveValue("更新的研究范围");
  backend.remoteEdit(backend.tasks[0].id, { description: "另一端修改的描述" });
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(detail(page).locator(".task-remote-value")).toContainText("另一端修改的描述");
  await expect(detail(page).getByLabel("描述", { exact: true })).toHaveValue("更新的研究范围");
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(detail(page).getByText("更新的研究范围")).toBeVisible();
  expect(backend.requests.filter(request => request.method === "PATCH").at(-1).body).toEqual({ expected_revision: backend.tasks[0].revision - 1, description: "更新的研究范围" });
  await expect(detail(page).getByRole("heading", { name: "另一端修改的标题" })).toBeVisible();
  await page.getByLabel("搜索任务").fill("");
  await detail(page).getByLabel("添加评论", { exact: true }).fill("补充人工检查说明");
  await detail(page).getByRole("button", { name: "发表评论" }).click();
  await expect(detail(page).getByText("补充人工检查说明")).toBeVisible();
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  await page.getByRole("dialog", { name: "派发任务" }).getByRole("button", { name: "派发任务", exact: true }).click();
  backend.setDispatch(backend.tasks[0].id, "failed", "会话启动失败，请检查运行配置");
  await expect(detail(page).getByRole("alert")).toContainText("会话启动失败");
  await expect(detail(page).getByRole("button", { name: "派发给会话" })).toBeEnabled();
  backend.setDispatch(backend.tasks[0].id, "unknown");
  await expect(detail(page).getByText("启动状态未知", { exact: true })).toBeVisible();
  await expect(detail(page).getByRole("button", { name: "派发给会话" })).toBeDisabled();
  await detail(page).getByRole("button", { name: "收起任务详情" }).click();
  backend.failPolling(true);
  await expect(page.locator(".task-page-error")).toContainText("任务服务暂时不可用", { timeout: 10000 });
  await expect(page.getByTestId("task-row-TASK-1")).toBeVisible();
  backend.failPolling(false);
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(page.locator(".task-page-error")).toHaveCount(0);
});

test("swarm results stay with their task across drawer sizes and a new comment is visible above the composer", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 800 });
  const backend = await mockTaskBackend(page);
  const parent = taskFixture(4, "done");
  const child = { ...taskFixture(5, "done"), title: "稳健损失与区间校准", parent_task_id: parent.id };
  const key = "robust_loss_calibration_trajectory_18_cross_validation";
  const metrics = "LAD MAE 38.771；Huber 40.23；Cauchy WLS 40.32；OLS 基线 40.332";
  parent.swarm = {
    code: "SWARM-1", role: "parent", progress: { settled: 2, total: 2 }, paper_count: 0,
    branches: [
      { branch_key: key, task_code: child.code, task_id: child.id, title: child.title, branch_state: "done" },
      { branch_key: "temporal_physics_fe", task_id: null, title: "前周物理特征回测", branch_state: "done" },
    ],
    papers: [{ id: "R1", title: "回测设计", year: 2025, url: "https://example.org/study" }],
    synthesis: { recommended_branch: "temporal_physics_fe", comparison_table: [
      { branch_key: "temporal_physics_fe", outcome: "neutral", verdict: "需要更多样本" },
      { branch_key: key, outcome: "negative", verdict: "H3 未成立", key_metrics: metrics, vs_baseline: "降 3.87%，未达 5% 门槛", statistical_note: "8/14 胜" },
    ] },
  };
  backend.tasks.push(parent, child);
  backend.agentComment(parent.id, "逐折误差与敏感性分析。".repeat(40));
  await page.goto(`/?view=tasks&taskId=${parent.id}`);
  const drawer = detail(page);
  const branch = drawer.getByRole("listitem").filter({ has: page.getByRole("button", { name: /稳健损失与区间校准/ }) });
  await expect(branch).toHaveAttribute("data-branch-key", key);
  await expect(branch).not.toContainText(/robust_loss|negative|推荐/);
  const overview = drawer.getByRole("region", { name: "并行研究集群" });
  const other = overview.getByRole("button", { name: /前周物理特征回测/ });
  await expect(other).toBeDisabled();
  await expect(other).toContainText("推荐");
  await overview.getByText("参考文献").click();
  await expect(overview.getByRole("link", { name: "回测设计" })).toHaveAttribute("href", "https://example.org/study");
  await overview.getByText("参考文献").click();
  for (const value of ["负向", "H3 未成立", metrics, "降 3.87%，未达 5% 门槛", "8/14 胜"]) {
    await expect(branch).toContainText(value);
  }
  await expect(branch).not.toContainText("需要更多样本");
  const resize = page.getByRole("separator", { name: "调整任务详情宽度" });
  for (const width of [560, 304, 390]) {
    if (width === 390) await page.setViewportSize({ width, height: 740 });
    else await resize.press(width === 560 ? "End" : "Home");
    await expect(drawer).toHaveCSS("width", `${width}px`);
    await expect(branch.getByText(metrics, { exact: true })).toBeVisible();
    const clipped = await branch.evaluate(el => [el, ...el.querySelectorAll("*")]
      .filter(node => node.clientWidth && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1))
      .map(node => [node.tagName, node.className, node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight]));
    expect(clipped, `Branch overflow at ${width}px`).toEqual([]);
    await screenshot(page, `swarm-metrics-${width}`);
  }
  const input = drawer.getByRole("textbox", { name: "添加评论" });
  await input.fill("保留 **38.771** 的完整精度。");
  await input.press("Control+Enter");
  await expect(input).toHaveValue("");
  const comment = drawer.getByRole("article").filter({ hasText: "保留 38.771 的完整精度。" });
  await expect(comment).toBeInViewport({ ratio: 0.99 });
  const box = await comment.boundingBox();
  expect(box.y + box.height).toBeLessThan((await drawer.locator(".task-composer").boundingBox()).y);
  await page.setViewportSize({ width: 768, height: 780 });
  await expect.poll(() => drawer.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(304);
  await expect(drawer).toBeInViewport({ ratio: 0.99 });
  await branch.getByRole("button").click();
  await expect(drawer.getByRole("heading", { name: child.title })).toBeVisible();
});

test("settled branches with an interruption are not reported as all completed", async ({ page }) => {
  const backend = await mockTaskBackend(page);
  const parent = taskFixture(4, "in_review");
  parent.swarm = {
    code: "SWARM-3", role: "parent", status: "awaiting_synthesis",
    progress: { settled: 2, total: 2, done: 1, interrupted: 1 },
    branches: [
      { branch_key: "base", title: "基准模型", branch_state: "done" },
      { branch_key: "other", title: "交叉验证", branch_state: "interrupted" },
    ],
  };
  backend.tasks.push(parent);
  await page.goto(`/?view=tasks&taskId=${parent.id}`);
  const overview = detail(page).getByRole("region", { name: "并行研究集群" });
  await expect(overview).toContainText("2/2 已结束");
  await expect(overview.getByRole("button", { name: /交叉验证/ })).toContainText("已中断");
  await expect(overview).not.toContainText(/推荐|2\/2 已完成/);
});

test("comment attachments follow the selected conversation", async ({ page }) => {
  const backend = await mockTaskBackend(page, { seeded: true });
  await page.goto("/?view=tasks");
  await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
  const taskDetail = detail(page);
  await taskDetail.getByRole("button", { name: "附加会话文件" }).click();
  const attachment = taskDetail.getByRole("group", { name: "产物 1" });
  await attachment.getByLabel("来源会话").selectOption(taskThreadId);
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await attachment.getByRole("button", { name: /deliverables\/analysis\.md/ }).click();
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("deliverables/analysis.md");
  await attachment.getByLabel("来源会话").selectOption(otherTaskThreadId);
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("");
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await attachment.getByRole("button", { name: /exports\/summary\.csv/ }).click();
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("exports/summary.csv");
  await taskDetail.getByLabel("添加评论", { exact: true }).fill("附上整理后的数据摘要。");
  await taskDetail.getByRole("button", { name: "发表评论" }).click();
  await expect(taskDetail.getByText("附上整理后的数据摘要。")).toBeVisible();
  expect(backend.requests.filter(request => request.method === "POST" && request.path.endsWith("/comments")).at(-1).body).toEqual({
    body: "附上整理后的数据摘要。",
    artifacts: [{ thread_id: otherTaskThreadId, path: "exports/summary.csv" }],
  });
});

test("file picker discards late responses and recovers from errors and empty folders", async ({ page }) => {
  await mockTaskBackend(page, { seeded: true });
  let heldRequest;
  let firstRequest = true;
  let mode = "error";
  await page.route("**/api/workspace?**", async route => {
    if (new URL(route.request().url()).searchParams.get("threadId") !== taskThreadId) return route.fallback();
    if (firstRequest) { firstRequest = false; heldRequest = route; return; }
    if (mode === "error") return route.fulfill({ status: 503, json: { error: "无法读取来源会话，请重试。" } });
    return route.fulfill({ json: { entries: mode === "empty" ? [] : [{ name: "analysis.md", path: "deliverables/analysis.md", type: "file", size: 2048 }], truncated: mode === "files" } });
  });
  await page.goto("/?view=tasks");
  await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
  await detail(page).getByRole("button", { name: "附加会话文件" }).click();
  const attachment = detail(page).getByRole("group", { name: "产物 1" });
  await attachment.getByLabel("来源会话").selectOption(taskThreadId);
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await expect(attachment.getByRole("status")).toContainText("正在读取会话文件");
  await expect.poll(() => Boolean(heldRequest)).toBe(true);
  await attachment.getByLabel("来源会话").selectOption(otherTaskThreadId);
  await expect(attachment.getByRole("button", { name: /exports\/summary\.csv/ })).toBeVisible();
  await heldRequest.fulfill({ json: { entries: [{ name: "stale.md", path: "stale.md", type: "file", size: 1 }] } }).catch(() => {});
  await expect(attachment.getByRole("button", { name: /stale\.md/ })).toHaveCount(0);
  await expect(attachment.getByRole("button", { name: /exports\/summary\.csv/ })).toBeVisible();
  await attachment.getByLabel("来源会话").selectOption(taskThreadId);
  await expect(attachment.getByRole("alert")).toContainText("无法读取来源会话");
  await expect(attachment.getByRole("button", { name: /exports\/summary\.csv/ })).toHaveCount(0);
  await attachment.getByRole("button", { name: "收起文件选择" }).click();
  mode = "empty";
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await expect(attachment.getByText("此会话工作区中没有可附加的文件。")).toBeVisible();
  await attachment.getByRole("button", { name: "收起文件选择" }).click();
  mode = "files";
  await attachment.getByRole("button", { name: "选择已有文件" }).click();
  await expect(attachment.getByText("文件较多，仅显示前 2000 个结果。")).toBeVisible();
  await attachment.getByLabel("搜索会话文件").fill("missing-file");
  await expect(attachment.getByText("没有匹配的文件。")).toBeVisible();
  await attachment.getByLabel("搜索会话文件").fill("analysis");
  await attachment.getByRole("button", { name: /deliverables\/analysis\.md/ }).click();
  await expect(attachment.getByLabel("文件相对路径")).toHaveValue("deliverables/analysis.md");
});

test("polling pauses while hidden and refreshes when visible", async ({ page }) => {
  await mockTaskBackend(page, { seeded: true });
  let checks = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/be/api/tasks/changes") checks++; });
  await page.goto("/?view=tasks");
  await expect(page.getByTestId("task-row-TASK-1")).toBeVisible();
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
  const pausedAt = checks;
  await page.waitForTimeout(3500);
  expect(checks).toBe(pausedAt);
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: false }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => checks).toBeGreaterThan(pausedAt);
});

test("keyboard can open tasks and move cards with reduced motion", async ({ page }) => {
  await mockTaskBackend(page, { seeded: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?view=tasks");
  const row = page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByRole("heading", { name: "比较两批耀斑预报的误差", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await detail(page).evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
  await page.getByRole("button", { name: "看板", exact: true }).click();
  const move = page.getByLabel("移动 TASK-1", { exact: true });
  await move.focus();
  await page.keyboard.press("i");
  await expect(move).toHaveValue("in_progress");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("task-column-in_progress").getByTestId("task-card-TASK-1")).toBeVisible();
  expect(await page.getByTestId("task-column-in_progress").evaluate(element => getComputedStyle(element).transitionDuration)).toBe("0s");
});

for (const theme of ["light", "dark"]) {
  test(`${theme} list, kanban and detail at desktop and mobile`, async ({ page }) => {
    const backend = await mockTaskBackend(page, { seeded: true });
    backend.agentComment(backend.tasks[0].id);
    backend.agentComplete(backend.tasks[0].id);
    await page.clock.setFixedTime(new Date(theme === "light" ? "2026-12-09T04:00:00Z" : "2026-12-09T15:00:00Z"));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/?view=tasks");
    await expect(page.getByTestId("task-row-TASK-1")).toBeVisible();
    await screenshot(page, `${theme}-list`);
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await expect(page.getByTestId("task-card-TASK-1")).toBeAttached();
    await screenshot(page, `${theme}-kanban`);
    await page.getByRole("button", { name: "列表", exact: true }).click();
    await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
    await expect(detail(page).getByRole("region", { name: "任务结果" })).toBeVisible();
    await expect(detail(page).getByRole("heading", { name: "比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await screenshot(page, `${theme}-detail`);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/taskId=/);
    await expect(detail(page)).toBeHidden();
    await expect(page.locator(".task-panel-toolbar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await expect(page.getByRole("button", { name: "看板", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "列表", exact: true }).click();
    await page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
    await expect(detail(page).getByRole("heading", { name: "比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(detail(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot(page, `${theme}-mobile-detail`);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/taskId=/);
    await expect(detail(page)).toBeHidden();
    await expect(page.locator(".task-panel-toolbar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await screenshot(page, `${theme}-mobile-list`);
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await expect(page.getByRole("button", { name: "看板", exact: true })).toHaveAttribute("aria-pressed", "true");
    await screenshot(page, `${theme}-mobile-kanban`);
    await page.getByTestId("task-card-TASK-1").getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true }).click();
    await expect(detail(page).getByRole("heading", { name: "比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await detail(page).getByRole("button", { name: "收起任务详情" }).click();
    await expect(page).not.toHaveURL(/taskId=/);
    await expect(detail(page)).toBeHidden();
    await expect(page.locator(".task-panel-toolbar")).toHaveCount(0);
    await expect(page.getByTestId("task-card-TASK-1").getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "列表", exact: true }).click();
    await expect(page.getByTestId("task-row-TASK-1")).toBeVisible();
  });
}
