import { test, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const shots = process.env.BOT_SCREENSHOT_DIR;
async function screenshot(page, name) {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, animations: "disabled" });
}
const rail = page => page.getByRole("complementary", { name: "交付与任务" });
const detail = page => page.getByRole("complementary", { name: "任务详情" });
const botEntry = page => page.getByRole("button", { name: /金乌 bot/ }).first();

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
  await rail(page).getByRole("tab", { name: /交付/ }).click();
  await rail(page).getByTestId("bot-delivery-TASK-3").click();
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
  await detail(page).getByRole("button", { name: "← 交付与任务" }).click();
  await expect(rail(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
});

test("bot entry opens a simple conversation with tasks and deliveries", async ({ page }) => {
  const backend = await mockBotBackend(page);
  await page.goto("/");
  await expect(botEntry(page)).toBeVisible();
  await expect(page.locator(".thread-list-title").filter({ hasText: "太阳风数据整理" })).toHaveCount(1);
  await expect(page.locator(".thread-list-title").filter({ hasText: "金乌 bot" })).toHaveCount(0);

  await botEntry(page).click();
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(page.getByTestId("bot-intro")).toBeVisible();
  await expect(rail(page)).toBeVisible();
  await expect(rail(page).getByRole("tab", { name: /任务/ })).toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-2")).toBeVisible();
  await expect(page.getByRole("button", { name: /删除 bot 会话/ })).toHaveCount(0);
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
  await detail(page).getByRole("button", { name: "← 交付与任务" }).click();

  await rail(page).getByRole("tab", { name: /交付/ }).click();
  await expect(rail(page).getByTestId("bot-delivery-TASK-1")).toBeVisible();
  await expect(rail(page).getByTestId("bot-delivery-TASK-3")).toBeVisible();
  await screenshot(page, "bot-deliveries-light");

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await screenshot(page, "bot-deliveries-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await rail(page).getByRole("tab", { name: /任务/ }).click();
  await rail(page).getByTestId("bot-task-TASK-2").click();
  await detail(page).getByRole("button", { name: "派发给会话" }).click();
  const dispatch = page.getByRole("dialog", { name: "派发任务", exact: true });
  await dispatch.getByLabel("目标会话").selectOption(backend.tasks.length ? "c7e341bc-9172-4917-bf00-9569d4a88c46" : "");
  await dispatch.getByRole("button", { name: "派发任务", exact: true }).click();
  await expect(detail(page).getByText("等待派发", { exact: true })).toBeVisible();
  expect(backend.requests.filter(request => request.path.endsWith("/dispatch")).at(-1)?.body.target).toEqual({ kind: "existing", thread_id: "c7e341bc-9172-4917-bf00-9569d4a88c46" });
});

for (const narrow of [false, true]) {
  test(`bot dispatch selects a one-turn model for ${narrow ? "existing mobile" : "new desktop"} worker`, async ({ page }) => {
    if (narrow) await page.setViewportSize({ width: 360, height: 700 });
    const backend = await mockBotBackend(page);
    await page.goto("/?view=bot");
    if (narrow) await page.getByRole("button", { name: "交付与任务" }).click();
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

test("deleting the bot conversation pauses follow-up and can be resumed", async ({ page }) => {
  const backend = await mockBotBackend(page, {
    messages: [{ role: "assistant", content: "早上好，我会继续跟进任务。" }],
  });
  await page.goto("/?view=bot");
  await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "更多金乌 bot 操作" }).click();
  await page.getByRole("menuitem", { name: "删除 bot 会话" }).click();
  const dialog = page.getByRole("dialog", { name: "删除金乌 bot 会话" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("你删除了 bot 会话，后台跟进已暂停。", { exact: false })).toBeVisible();
  await screenshot(page, "bot-paused-light");
  await page.getByRole("button", { name: "恢复", exact: true }).click();
  await expect.poll(() => backend.enableCalls).toBe(1);
  await expect(page.getByText("你删除了 bot 会话，后台跟进已暂停。", { exact: false })).toHaveCount(0);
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
  await page.getByRole("button", { name: "交付与任务" }).click();
  await expect(rail(page)).toBeVisible();
  await expect(rail(page).getByTestId("bot-task-TASK-1")).toBeVisible();
  await screenshot(page, "bot-mobile-rail");
  const railBox = await rail(page).boundingBox();
  expect(Math.round(railBox.width)).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await rail(page).getByRole("button", { name: "收起交付与任务栏" }).click();
  await expect(rail(page)).not.toBeVisible();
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
  await expect(detail(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "任务详情" })).toBeHidden();
  await expect(page.getByRole("button", { name: "交付与任务" })).toBeVisible();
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
