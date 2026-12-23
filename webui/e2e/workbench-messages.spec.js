import { test, expect } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

test("the home inbox refreshes in place and preserves delivery and task links", async ({ page }) => {
  const backend = await mockBotBackend(page);
  const delivery = {
    runId: "daily", jobId: "report", jobName: "观测日报", trigger: "scheduled",
    status: "completed", completedAt: "2026-12-21T01:00:00Z", feedback: "已归档日报",
    deliverables: [{ name: "deliverables/report.txt", size: 12 }],
  };
  const messages = [delivery];
  await page.route("**/be/api/solar-live/**", route => route.abort());
  await page.route("**/be/api/data-sources", route => route.fulfill({ json: { sources: [] } }));
  await page.route("**/be/api/kb/overview", route => route.fulfill({ json: { entries: 0 } }));
  await page.route(/\/be\/api\/tasks(?:\?|$)/, route => route.fulfill({
    json: { items: backend.tasks, next_cursor: null, total: backend.tasks.length, workspace_revision: 12 },
  }));
  await page.route("**/be/api/cron/messages?*", route => route.fulfill({ json: { messages } }));
  await page.route("**/be/api/cron/runs/daily/file?*", route => route.fulfill({ body: "今日观测结果" }));
  await page.goto("/?view=home");
  const strip = page.locator(".workbench-inbox-strip");
  await expect(strip).toContainText("观测日报");
  messages.unshift({
    ...delivery, runId: "goal", threadId: normalThreadId, jobName: "风速预测",
    trigger: "goal", status: "blocked", feedback: "请确认数据版本", deliverables: [],
  });
  await expect(strip).toContainText("风速预测");
  await strip.getByRole("button", { name: "全部消息" }).click();
  const rows = page.locator(".inbox-message");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: /待处理/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("请确认数据版本");
  await page.getByRole("button", { name: /含交付物/ }).click();
  await rows.getByRole("button", { name: "report.txt" }).click();
  await expect(page.getByRole("dialog")).toContainText("今日观测结果");
  await expect(page.getByLabel("下载文件")).toHaveAttribute("href", /download=1/);
  await page.getByLabel("关闭预览").click();
  await page.getByRole("tab", { name: /会话记录/ }).click();
  await strip.getByRole("button", { name: "全部消息" }).click();
  await expect(rows).toHaveCount(2);
  await rows.first().getByText("打开会话").click();
  await expect(page).toHaveURL(new RegExp(`threadId=${normalThreadId}`));
  const task = backend.tasks[0];
  messages.unshift({
    ...delivery, runId: "task", taskId: task.id, jobName: task.title,
    trigger: "task", status: "blocked", feedback: "请补充输入", deliverables: [],
  });
  await page.goto("/?view=home");
  await page.getByRole("tab", { name: /消息/ }).click();
  await rows.getByText("查看任务").click();
  await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
  await expect(page.getByRole("complementary", { name: "任务详情" })).toContainText(task.title);
});
