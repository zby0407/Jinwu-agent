import { expect, test } from "@playwright/test";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const renders = process.env.SWARM_SCREENSHOT_DIR;
const composer = page => page.getByRole("textbox", { name: "消息", exact: true });
const send = page => page.getByRole("button", { name: "发送消息", exact: true });
const quote = "/swarm 确认启动";

async function setup(page, bot) {
  const backend = await mockBotBackend(page, { messages: [{ role: "assistant", content: "可以先拟定方案，等你审核。" }] });
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route => route.fulfill({ json: {
    thread: { threadId: normalThreadId, title: "太阳风数据整理" },
    items: [{ id: "answer", type: "agentMessage", turnId: "turn", phase: "final", text: `可以先审阅方案，再使用以下命令：\n\n${quote}` }],
    messages: [], activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [],
  } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(bot ? "/?view=bot" : `/?threadId=${normalThreadId}`);
  if (bot) await expect(page.getByRole("heading", { name: "金乌 bot", exact: true })).toBeVisible();
  await expect(composer(page)).toBeEditable();
  await expect(page).toHaveURL(new RegExp(`threadId=${bot ? botThreadId : normalThreadId}`));
  return () => backend.requests.filter(request => request.path === "/api/codex/turns").map(request => request.body);
}

for (const bot of [false, true]) {
  const view = bot ? "bot" : "research";
  test(`${view} offers /swarm and completes without submitting until a task is entered`, async ({ page }) => {
    const turns = await setup(page, bot);
    const input = composer(page);
    const option = page.getByRole("option", { name: /^\/swarm / });
    await input.fill("/");
    await expect(option).toContainText("/swarm 确认启动");
    await expect(page.getByRole("option", { name: /^\/goal / })).toBeVisible();
    if (renders) await page.screenshot({ path: `${renders}/${view}-menu.png`, animations: "disabled" });
    await input.fill(bot ? "/ sw" : "/sw");
    await expect(option).toHaveAttribute("aria-selected", "true");
    if (renders) await page.screenshot({ path: `${renders}/${view}-suggestion.png`, animations: "disabled" });
    if (bot) await option.click();
    else await input.press("Tab");
    await expect(input).toHaveValue("/swarm ");
    await expect(input).toBeFocused();
    await expect(page.getByText(/请填写研究任务，例如/)).toBeVisible();
    if (renders) await page.screenshot({ path: `${renders}/${view}-completion.png`, animations: "disabled" });
    await input.press("Enter");
    await expect(page.getByText("请在 /swarm 后填写研究任务。").first()).toBeVisible();
    await input.fill("/swarm");
    await input.press("Enter");
    await expect(page.getByText(/请填写研究任务，例如/)).toBeVisible();
    await input.fill("/ swarm");
    await send(page).click();
    await expect(input).toHaveValue("/ swarm");
    expect(turns()).toEqual([]);
    const text = bot ? "/ swarm 先出方案：优化校准，等我审核" : "/swarm 针对当前模型提出两个创新点并行验证";
    await input.fill(text);
    if (bot) await send(page).click();
    else await input.press("Enter");
    await expect.poll(turns).toEqual([expect.objectContaining({ threadId: bot ? botThreadId : normalThreadId, text })]);
  });
}

test("ordinary language, embedded examples and explicit confirmation keep their original text", async ({ page }) => {
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.events = this;
        queueMicrotask(() => this.onopen?.());
      }
      close() {}
    };
  });
  await setup(page, false);
  const texts = [];
  const items = [];
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route => route.fulfill({
    json: { items, messages: [], events: [], activeTurnId: null },
  }));
  await page.route("**/be/api/codex/turns", route => {
    const { text } = route.request().postDataJSON();
    const turnId = String(texts.push(text));
    items.push({ id: turnId, type: "userMessage", turnId, content: [{ type: "text", text }] });
    return route.fulfill({ json: { threadId: normalThreadId, turnId } });
  });
  const messages = ["请提出两个创新点并行验证", "引用内容：\n> 普通段落\n\n/swarm 确认启动", "/swarm.md", "/swarm 确认启动"];
  for (const [index, text] of messages.entries()) {
    await composer(page).fill(text);
    await composer(page).press("Enter");
    await expect.poll(() => texts).toEqual(messages.slice(0, index + 1));
    await page.evaluate(({ item, seq }) => {
      window.events.onmessage({ data: JSON.stringify({ seq, type: "item.completed", item }) });
      window.events.onmessage({ data: JSON.stringify({ seq: seq + 1, type: "turn.completed", turnId: item.turnId, status: "completed" }) });
    }, { item: items[index], seq: 2 * index + 1 });
    await expect(page.locator(".chat-user-message")).toHaveCount(index + 1);
    await expect(page.getByText("等待确认…", { exact: true })).toHaveCount(0);
  }
});

for (const command of [true, false]) {
  test(`quotes and files accompany ${command ? "explicit commands" : "ordinary text"} without authorizing from context`, async ({ page }) => {
    const turns = await setup(page, false);
    const input = composer(page);
    const filename = "swarm 确认启动.md";
    const path = `/inputs/${filename}`;
    await page.route("**/api/workspace/upload?**", route => route.fulfill({ json: { files: [{ name: filename, path, size: 8 }] } }));
    await page.locator('input[type="file"][multiple]').first().setInputFiles({ name: filename, mimeType: "text/markdown", buffer: Buffer.from("sample") });
    await expect(page.getByLabel("已附加文件")).toContainText(filename);
    await page.getByText(quote, { exact: true }).first().evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const rect = range.getBoundingClientRect();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: rect.x, clientY: rect.y }));
    });
    await page.locator("[data-jw-selection-action=quote]").click();
    await input.fill("/swarm");
    await send(page).click();
    await expect(page.getByText("请在 /swarm 后填写研究任务。").first()).toBeVisible();
    await expect(page.locator("[data-jw-pending-quote]")).toHaveCount(1);
    await expect(page.getByLabel("已附加文件")).toContainText(filename);
    expect(turns()).toEqual([]);
    const text = command ? "/ swarm 只出方案，等我审核" : "解释正文中的 /swarm";
    await input.fill(text);
    await input.press("Enter");
    const context = `引用内容：\n> ${quote}`;
    const expected = command ? `${text}\n\n${context}` : `${context}\n\n${text}`;
    await expect.poll(() => turns().map(turn => turn.text)).toEqual([`${expected}\n\nWorkspace files uploaded for this request:\n- ${path}`]);
    const bubble = page.locator(".chat-user-message");
    await expect(bubble.locator("blockquote")).toHaveText(quote);
    await expect(bubble.getByLabel("已发送附件")).toContainText(filename);
    await expect(bubble.locator("p")).toHaveText(text);
  });
}
