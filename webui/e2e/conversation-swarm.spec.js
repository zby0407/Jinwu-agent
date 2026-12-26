import { test, expect } from "@playwright/test";
import { mockTaskBackend, otherTaskThreadId, taskFixture, taskThreadId } from "./helpers/task-backend.js";

const renders = process.env.SWARM_SCREENSHOT_DIR;
const panel = page => page.getByRole("region", { name: "并行研究进度" });
const chip = page => page.getByRole("button", { name: /SWARM-1/ });
const threadURL = `/?threadId=${taskThreadId}`;

async function setup(page) {
  const backend = await mockTaskBackend(page);
  const parent = {
    ...taskFixture(0, "in_progress"),
    created_by: { kind: "research", thread_id: taskThreadId, project_id: "mock-project" },
    swarm: {
      id: "swarm-1", code: "SWARM-1", role: "parent", status: "surveyed", paper_count: 8, proposal_count: 0,
      progress: { total: 0, settled: 0, all_settled: false }, branches: [],
    },
  };
  backend.tasks.push(parent);
  await page.route(`**/be/api/codex/threads/${taskThreadId}`, route => route.fulfill({ json: {
    thread: { threadId: taskThreadId, title: "活动区预报误差分析" },
    items: [
      { id: "q", type: "userMessage", turnId: "turn", content: [{ type: "text", text: "/swarm 比较两批耀斑预报的误差，提出创新点并行验证。" }] },
      { id: "a", type: "agentMessage", turnId: "turn", phase: "final", text: "我会先查阅文献，再用相同的数据划分和基线比较各个方案。" },
    ], messages: [], activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [],
  } }));
  const update = fields => backend.remoteEdit(parent.id, { swarm: { ...parent.swarm, ...fields } });
  return { backend, parent, update };
}

test("a research conversation follows the swarm from draft to report without switching views", async ({ page }) => {
  const { backend, parent, update } = await setup(page);
  const listing = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === "/be/api/tasks" && url.searchParams.has("conversation_thread_id");
  });
  await page.goto(threadURL);
  const params = new URL((await listing).url()).searchParams;
  expect(params.get("conversation_thread_id")).toBe(taskThreadId);
  expect(params.has("status")).toBe(false);
  await expect(chip(page)).toContainText("调研草稿");
  expect(backend.requests.some(request => request.path.endsWith(parent.id))).toBe(false);
  await chip(page).click();
  const progress = panel(page);
  await expect(progress).toContainText("文献 8 篇");
  const proposals = [
    { branch_key: "region", title: "按活动区分层校准", hypothesis: "按活动区校准能减少高估预报的偏差。", control: "所有活动区共用同一校准曲线", success_criteria: "留出集的校准误差下降至少 5%" },
    { branch_key: "weight", title: "调整小样本权重", hypothesis: "提高稀有事件权重能减少强耀斑漏报。", control: "同一训练集，各样本等权", success_criteria: "误报率不变时，召回率提高 3 个百分点" },
  ];
  update({ status: "proposed", proposal_count: proposals.length, proposals });
  await expect(progress).toContainText("方案待启动 · 文献 8 篇 · 2 个方案");
  const review = progress.getByRole("list", { name: "待验证方案" });
  for (const [index, proposal] of proposals.entries()) {
    const row = review.getByRole("listitem").nth(index);
    for (const field of Object.values(proposal)) await expect(row).toContainText(field);
  }
  await expect(progress).toContainText("可回复「/swarm 确认启动」");
  await expect(progress.getByRole("button", { name: /确认启动/ })).toHaveCount(0);
  if (renders) await page.screenshot({ path: `${renders}/proposed.png` });
  const branch = taskFixture(1, "done");
  branch.title = "按活动区分层校准";
  backend.tasks.push(branch);
  const branches = [
    { branch_key: "region", task_id: branch.id, task_code: branch.code, title: branch.title, branch_state: "done" },
    { branch_key: "weight", task_id: null, title: "调整小样本权重", branch_state: "running" },
  ];
  update({ status: "running", progress: { settled: 1, total: 2 }, branches });
  await expect(progress).toContainText("1/2 收敛");
  await expect(review).toHaveCount(0);
  await expect(progress).not.toContainText("/swarm 确认启动");
  await expect(progress.getByRole("button", { name: /调整小样本权重/ })).toContainText("运行中");
  if (renders) await page.screenshot({ path: `${renders}/running.png` });
  await progress.getByRole("button", { name: "收起并行研究" }).click();
  await expect(chip(page)).toBeFocused();
  if (renders) await page.screenshot({ path: `${renders}/collapsed.png` });
  await chip(page).click();
  branches[1].branch_state = "failed";
  update({ status: "awaiting_synthesis", progress: { settled: 2, total: 2, all_settled: true }, branches });
  await expect(chip(page)).toContainText("待汇总 2/2");
  await expect(progress.getByText("失败", { exact: true })).toBeVisible();
  backend.agentComplete(parent.id);
  parent.result.author = parent.created_by;
  update({ status: "completed", recommended_branch: "region" });
  await expect(progress).toContainText("推荐分支：region");
  await expect(progress.getByRole("region", { name: "任务结果" })).toContainText("误差集中在低样本区");
  await expect(progress.getByRole("button", { name: "取消研究" })).toHaveCount(0);
  if (renders) await page.screenshot({ path: `${renders}/completed.png` });
  await progress.getByRole("button", { name: "预览 误差分析报告" }).click();
  const preview = page.locator(".chat-workspace-drawer").getByRole("region", { name: "文件预览 deliverables/analysis.md" });
  await expect(preview).toContainText("分析完成");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  if (renders) await page.screenshot({ path: `${renders}/swarm-after.png`, animations: "disabled" });
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(preview).toHaveCSS("width", `${page.viewportSize().width}px`);
  await preview.getByRole("button", { name: "退出全屏" }).click();
  await preview.getByRole("button", { name: "关闭预览" }).click();
  await expect(preview).toHaveCount(0);
  await expect(progress).toBeVisible();
  await expect(page).not.toHaveURL(/view=(tasks|bot)/);
  await page.reload();
  await expect(chip(page)).toContainText("已汇总");
  await chip(page).click();
  await progress.getByRole("button", { name: /按活动区分层校准/ }).click();
  await expect(page).toHaveURL(new RegExp(`taskId=${branch.id}`));
  await expect(page.getByRole("complementary", { name: "任务详情" })).toContainText(branch.title);
  expect(backend.requests.every(request => request.method === "GET")).toBe(true);
});

test("cancel is explicit, retains the reason and links to the parent on mobile", async ({ page }) => {
  const { parent, backend } = await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(threadURL);
  await chip(page).click();
  await panel(page).getByRole("button", { name: "取消研究" }).click();
  const dialog = page.getByRole("dialog", { name: "取消任务" });
  await expect(dialog).toContainText("尚未关闭的分支任务");
  await dialog.getByLabel("取消原因（必填）").fill("重新划分样本");
  await dialog.getByRole("button", { name: "取消任务", exact: true }).click();
  await expect(chip(page)).toContainText("已取消");
  await expect(panel(page)).toContainText("取消原因：重新划分样本");
  expect(backend.requests.filter(request => request.method === "POST").map(request => request.path)).toEqual([`/api/tasks/${parent.id}/cancel`]);
  expect(await panel(page).evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  if (renders) await page.screenshot({ path: `${renders}/mobile-canceled.png` });
  await panel(page).getByRole("button", { name: /查看父任务/ }).click();
  await expect(page).toHaveURL(new RegExp(`taskId=${parent.id}`));
});

test("switching conversations discards late details and keeps ordinary assignments", async ({ page }) => {
  const { backend, parent } = await setup(page);
  backend.tasks.push(taskFixture(2, "in_progress"), { ...taskFixture(3, "done"), assigned_thread_id: taskThreadId });
  let pending;
  await page.route(`**/be/api/tasks/${parent.id}`, route => { pending = route; });
  await page.goto(threadURL);
  await chip(page).click();
  const title = page.locator(".chat-workspace-controls").getByRole("heading");
  await expect(title).toBeHidden();
  await expect(page.getByRole("button", { name: /TASK-4/ })).toHaveCount(0);
  await expect.poll(() => Boolean(pending)).toBe(true);
  await page.getByText("太阳风数据整理", { exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`threadId=${otherTaskThreadId}`));
  await pending.fulfill({ json: { task: parent, workspace_revision: 1 } }).catch(() => {});
  await expect(page.locator(".task-conversation-chips")).toHaveCount(0);
  await expect(title).toHaveText("太阳风数据整理");
  await page.getByText("活动区预报误差分析", { exact: true }).first().click();
  await expect(chip(page)).toHaveAttribute("aria-expanded", "false");
  await expect(title).toBeHidden();
  await page.getByRole("button", { name: /TASK-3/ }).click();
  await expect(page).toHaveURL(new RegExp(`taskId=${backend.tasks[1].id}`));
});
