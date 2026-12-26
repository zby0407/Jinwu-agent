import { expect, test } from "@playwright/test";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const user = (turnId, text) => ({
  id: `user-${turnId}`, type: "userMessage", turnId, content: [{ type: "text", text }],
});

async function setup(page, history = []) {
  await mockBotBackend(page);
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.events = this;
        queueMicrotask(() => this.onopen?.());
      }
      close() {}
    };
  });
  const turns = [];
  const snapshot = { items: history, messages: [], events: [], activeTurnId: null };
  await page.route("**/be/api/codex/turns", (route) => {
    turns.push({ ...route.request().postDataJSON(), route });
  });
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, (route) => route.fulfill({ json: snapshot }));
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  const bubbles = page.locator(".chat-user-message");
  const pending = page.getByText("等待确认…", { exact: true });
  const submit = async (text, click = false) => {
    await input.fill(text);
    if (click) await page.getByRole("button", { name: "发送消息", exact: true }).click();
    else await input.press("Enter");
  };
  const emit = async (...events) => {
    await page.waitForFunction(() => typeof window.events?.onmessage === "function");
    await page.evaluate((events) => {
      for (const event of events) window.events.onmessage({ data: JSON.stringify(event) });
    }, events);
  };
  const confirm = async (index, turnId) => {
    await expect.poll(() => turns.length).toBe(index + 1);
    await turns[index].route.fulfill({ json: { threadId: turns[index].threadId, turnId } });
  };
  return { turns, snapshot, input, bubbles, pending, submit, emit, confirm };
}

test("empty and composing input do not send; a pending quote survives a failed bind and manual retry", async ({ page }) => {
  const quote = "仅供测试的观测摘要";
  const { turns, input, bubbles, submit, pending, confirm, emit } = await setup(page, [
    { type: "agentMessage", id: "report", phase: "final", text: quote },
  ]);
  await page.route("**/api/workspace/bind", (route) => route.fulfill({
    status: 409, json: { error: "工作区不可用" },
  }), { times: 1 });
  await page.goto(`/?threadId=${normalThreadId}`);
  const answer = page.locator("[data-jw-assistant-selectable] p");
  await expect(answer).toBeVisible();
  await submit("  ");
  await input.fill("核实结论");
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true });
  await expect(input).toHaveValue("核实结论");
  await expect(bubbles).toHaveCount(0);
  await answer.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    const rect = range.getBoundingClientRect();
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: rect.x, clientY: rect.y }));
  });
  await page.locator('[data-jw-selection-action="quote"]').click();
  await input.press("Enter");
  await expect(page.getByText(/工作区不可用/)).toBeVisible();
  await expect(bubbles).toContainText(quote);
  expect(turns).toHaveLength(0);
  await page.getByRole("button", { name: "重试发送" }).click();
  await confirm(0, "a");
  expect(turns[0].text).toBe(`引用内容：\n> ${quote}\n\n核实结论`);
  await emit({ seq: 1, type: "item.started", item: user("a", turns[0].text) });
  await expect(pending).toHaveCount(0);
  await expect(bubbles).toHaveCount(1);
  await expect(bubbles).toContainText(quote);
});

test("long history follows a new send at the bottom but not while reading earlier messages", async ({ page }) => {
  const { submit, bubbles, pending, emit, confirm } = await setup(page,
    Array.from({ length: 30 }, (_, i) => user(`old-${i}`, `历史记录 ${i}`))
  );
  const root = page.locator("[data-jw-chat-scroll-root]");
  await page.goto(`/?threadId=${normalThreadId}`);
  await expect(bubbles.last()).toBeInViewport();
  await submit("继续分析");
  await expect(pending).toBeInViewport();
  await expect(bubbles.last()).toBeInViewport();
  await root.hover();
  await page.mouse.wheel(0, -5000);
  await expect(bubbles.first()).toBeInViewport();
  await confirm(0, "a");
  await emit({ seq: 1, type: "item.started", item: user("a", "继续分析") },
    { seq: 2, type: "item.started", item: { id: "answer", type: "agentMessage", phase: "final", turnId: "a" } },
    { seq: 3, type: "message.delta", itemId: "answer", delta: "更新内容".repeat(300) });
  await expect(pending).toHaveCount(0);
  await expect(page.locator("[data-jw-assistant-selectable]")).toContainText("更新内容");
  await expect(bubbles.first()).toBeInViewport();
});

test("first send is visible before binding; canonical creation keeps the queue, echo and next draft", async ({ page }) => {
  const { turns, input, submit, bubbles, pending, emit, confirm } = await setup(page);
  let bind;
  await page.route("**/api/workspace/bind", (route) => { bind = route; }, { times: 1 });
  await page.route("**/be/api/codex/threads", (route) => route.fulfill({ json: { threadId: normalThreadId } }));
  await page.goto("/");
  await submit("分析观测记录", true);
  await expect(bubbles).toBeInViewport();
  await expect(pending).toBeVisible();
  await submit("分析观测记录");
  await expect(page.getByTestId("queue-counter")).toBeVisible();
  await input.fill("下一条草稿");
  expect(turns).toHaveLength(0);
  await bind.fulfill({ json: { binding: { workspace: "/mock" } } });
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0].threadId).toBe(normalThreadId);
  await expect(bubbles).toHaveText(["分析观测记录"]);
  await expect(input).toHaveValue("下一条草稿");
  const item = user("a", turns[0].text);
  await emit(
    { seq: 1, type: "item.started", item },
    { seq: 2, type: "item.completed", item },
    { seq: 3, type: "turn.completed", turnId: "a", status: "completed" },
    { seq: 4, type: "turn.started", turnId: "a" }
  );
  await expect(pending).toHaveCount(0);
  await expect(bubbles).toHaveCount(1);
  await confirm(0, "a");
  await confirm(1, "b");
  await expect(pending).toBeVisible();
  await emit({ seq: 5, type: "item.started", item: user("b", turns[1].text) });
  await expect(pending).toHaveCount(0);
  await expect(bubbles).toHaveText(["分析观测记录", "分析观测记录"]);
  await expect(input).toHaveValue("下一条草稿");
});

test("first send updates the mobile chat title without opening history", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await mockBotBackend(page);
  const metadata = {};
  const preview = "帮我核对太阳风观测记录";
  const generated = "太阳风数据复核";
  await page.route("**/be/api/codex/threads", route => route.fulfill({ json: { threadId: normalThreadId } }));
  await page.route("**/be/api/codex/threads/list*", route => route.fulfill({ json: {
    threads: [{ id: normalThreadId, title: metadata.title || preview }],
  } }));
  await page.route(`**/be/api/codex/threads/${normalThreadId}/metadata`, route => {
    if (route.request().method() === "PATCH") Object.assign(metadata, route.request().postDataJSON());
    return route.fulfill({ json: { ...metadata, applied: true } });
  });
  let generation;
  await page.route("**/be/api/thread-titles/generate", route => { generation = route; });
  await page.goto("/");
  const heading = page.locator(".chat-workspace-controls").getByRole("heading");
  await expect(heading).toHaveCount(0);
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(preview);
  await page.keyboard.press("Enter");
  await expect.poll(() => Boolean(generation)).toBe(true);
  await expect(heading).toHaveText(preview);
  await generation.fulfill({ json: { title: generated } });
  await expect(heading).toHaveText(generated);
});

test("bot shows failed send separately; retry never replaces newer text", async ({ page }) => {
  const { input, turns, bubbles, submit, pending, emit, confirm } = await setup(page);
  await page.goto("/?view=bot");
  await expect(page.getByTestId("bot-intro")).toBeVisible();
  await submit("整理本周的交付与任务");
  await expect(pending).toBeVisible();
  await input.fill("另一个问题");
  await expect.poll(() => turns.length).toBe(1);
  await turns[0].route.fulfill({ status: 503, json: { error: "模拟服务暂不可用" } });
  await expect(page.getByText(/模拟服务暂不可用/)).toBeVisible();
  await input.press("Enter");
  await expect(input).toHaveValue("另一个问题");
  await page.getByRole("button", { name: "重试发送" }).click();
  await confirm(1, "retry");
  expect(turns[1].threadId).toBe(botThreadId);
  expect(turns[1].text).toBe(turns[0].text);
  await emit({ seq: 1, type: "item.completed", item: user("retry", turns[0].text) });
  await expect(bubbles).toHaveText([turns[0].text]);
  await expect(pending).toHaveCount(0);
  await expect(input).toHaveValue("另一个问题");
});

test("snapshot before event confirms once; repeated deltas and older responses cannot revert the trace", async ({ page }) => {
  const prior = user("old", "继续");
  const { snapshot, submit, bubbles, pending, emit, confirm } = await setup(page, [prior]);
  await page.goto(`/?threadId=${normalThreadId}`);
  await expect(bubbles).toHaveCount(1);
  await submit("继续", true);
  await expect(bubbles).toHaveCount(2);
  await confirm(0, "a");
  const item = user("a", "继续");
  Object.assign(snapshot, { items: [prior, item], events: [{ seq: 8 }], activeTurnId: "a" });
  await page.evaluate(() => window.events.onopen());
  await expect(pending).toHaveCount(0);
  let stale;
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, (route) => { stale = route; }, { times: 1 });
  await page.evaluate(() => window.events.onopen());
  await expect.poll(() => Boolean(stale)).toBe(true);
  const delta = { seq: 10, type: "message.delta", itemId: "answer", delta: "模拟结果" };
  await emit(
    { seq: 8, type: "item.started", item },
    { seq: 9, type: "item.started", item: { type: "agentMessage", id: "answer", phase: "final", turnId: "a" } },
    delta, delta
  );
  await stale.fulfill({ json: { items: [prior], events: [{ seq: 1 }] } });
  await emit({ ...delta, seq: 11, delta: "已完成" });
  await expect(page.locator("[data-jw-assistant-selectable]")).toHaveText("模拟结果已完成");
  await expect(bubbles).toHaveCount(2);
});

test("leaving during creation does not reselect the old chat or send its queue to the bot", async ({ page }) => {
  const { turns, input, bubbles, submit, pending } = await setup(page);
  let creation;
  await page.route("**/be/api/codex/threads", (route) => { creation = route; });
  await page.goto("/");
  await submit("研究会话的消息");
  await expect(pending).toBeVisible();
  await submit("跟进");
  await expect.poll(() => Boolean(creation)).toBe(true);
  await page.getByRole("button", { name: /金乌 bot/ }).first().click();
  await expect(page.getByTestId("bot-intro")).toBeVisible();
  await input.fill("bot 草稿");
  await creation.fulfill({ json: { threadId: normalThreadId } });
  await expect(page).toHaveURL(new RegExp(botThreadId));
  await expect(input).toHaveValue("bot 草稿");
  await expect(bubbles).toHaveCount(0);
  await expect(page.getByTestId("queue-counter")).toHaveCount(0);
  expect(turns).toHaveLength(0);
});

test("upload and approval locks; stop drains one queued message with the original attachment", async ({ page }) => {
  const { turns, input, bubbles, submit, pending, emit, confirm } = await setup(page);
  let upload;
  await page.route("**/api/workspace/upload?*", (route) => { upload = route; });
  await page.goto(`/?threadId=${normalThreadId}`);
  await expect(page.getByText("今天想做点什么？")).toBeVisible();
  await emit({ seq: 1, type: "approval.requested", approval: { approvalId: "x", method: "shell", params: {} } });
  await expect(input).toBeDisabled();
  await emit({ seq: 2, type: "approval.resolved", approval: { approvalId: "x" } });
  await submit("检查样本");
  await confirm(0, "a");
  await emit({ seq: 3, type: "item.completed", item: user("a", "检查样本") });
  await expect(pending).toHaveCount(0);
  await page.locator('input[type="file"][multiple]').first().setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer: Buffer.from("row") });
  await expect.poll(() => Boolean(upload)).toBe(true);
  await submit("补充材料");
  await expect(input).toHaveValue("补充材料");
  await expect(page.getByTestId("queue-counter")).toHaveCount(0);
  await upload.fulfill({ json: { files: [{ name: "test.csv", path: "/inputs/test.csv", size: 3 }] } });
  await expect(page.getByText("test.csv", { exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(page.getByTestId("queue-counter")).toBeVisible();
  expect(turns).toHaveLength(1);
  await page.getByRole("button", { name: "停止生成" }).click();
  await confirm(1, "b");
  expect(turns[1].text).toBe("补充材料\n\nWorkspace files uploaded for this request:\n- /inputs/test.csv");
  await expect(bubbles.last()).toContainText("test.csv");
  await emit({ seq: 4, type: "turn.completed", turnId: "a", status: "interrupted" },
    { seq: 5, type: "item.started", item: user("b", turns[1].text) });
  await expect(pending).toHaveCount(0);
  await expect(bubbles).toHaveCount(2);
  await expect(page.getByRole("button", { name: "停止生成" })).toBeVisible();
});
