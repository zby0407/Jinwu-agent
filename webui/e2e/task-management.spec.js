import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { mockTaskBackend, otherTaskThreadId, taskThreadId } from "./helpers/task-backend.js";

const renders = process.env.TASK_SCREENSHOT_DIR;
const settled = page => page.locator(".task-detail-dock:not([hidden])").evaluateAll(docks => docks.every(dock => Math.abs(dock.getBoundingClientRect().width - dock.querySelector(".task-detail-drawer").getBoundingClientRect().width) < 1));
async function screenshot(page, name) { if (renders) { await expect.poll(() => settled(page)).toBe(true); await mkdir(renders, { recursive: true }); await page.screenshot({ path: `${renders}/${name}.png` }); } }
const detail = page => page.getByRole("complementary", { name: "比较两批耀斑预报的误差" });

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
  const preview = page.getByRole("dialog", { name: "误差分析报告" });
  await expect(preview.locator("pre")).toContainText("<script>");
  expect(await page.evaluate(() => window.taskArtifactExecuted)).toBeUndefined();
  await preview.getByRole("button", { name: "关闭", exact: true }).click();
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
  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  await expect(detail(page).getByText("更新的研究范围")).toBeVisible();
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
    await screenshot(page, `${theme}-detail`);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(detail(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await screenshot(page, `${theme}-mobile-detail`);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "TASK-1 比较两批耀斑预报的误差", exact: true })).toBeFocused();
    await screenshot(page, `${theme}-mobile-list`);
    await page.getByRole("button", { name: "看板", exact: true }).click();
    await screenshot(page, `${theme}-mobile-kanban`);
  });
}
