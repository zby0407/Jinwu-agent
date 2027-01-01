import { expect, test } from "@playwright/test";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const renders = process.env.SWARM_SCREENSHOT_DIR;
const composer = page => page.getByRole("textbox", { name: "消息", exact: true });
const highlight = page => page.locator("[data-jw-composer-command]");
const send = page => page.getByRole("button", { name: "发送消息", exact: true });
const quote = "/swarm 确认启动";

const userCommand = page => page.locator("[data-jw-user-command]");

async function expectCommand(page, text, command) {
  const bubble = page.locator(".chat-user-message");
  await expect(bubble).toHaveCount(1);
  const mark = bubble.locator("[data-jw-user-command]");
  await expect(mark).toBeVisible({ timeout: 5000 });
  expect(await mark.textContent()).toBe(command);
  expect(await bubble.locator("p").textContent()).toBe(text);
  await expect(mark).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(mark).not.toHaveCSS("box-shadow", "none");
}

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
  test(`${view} highlights /swarm in place and sends it only with a task`, async ({ page }) => {
    const turns = await setup(page, bot);
    const input = composer(page);
    await page.setViewportSize({ width: 477, height: 665 });
    for (const text of ["--swarm 任务", "解释 /swarm", "/swarmX", "> /swarm 任务"]) {
      await input.fill(text);
      await expect(highlight(page)).toHaveCount(0);
    }
    await input.fill("/swarm");
    await expect(highlight(page)).toHaveText("/swarm");
    await expect(page.getByText("已识别 /swarm，请在空格后输入任务。")).toBeVisible();
    await expect(page.getByRole("option", { name: /^\/swarm / })).toHaveCount(0);
    await input.press("Enter");
    await expect(input).toHaveValue("/swarm ");
    expect(turns()).toEqual([]);
    const text = "/swarm 对比两种方法，先出方案";
    await input.fill(text);
    await expect(page.getByText(/已识别 \/swarm/)).toHaveCount(0);
    const mark = highlight(page);
    await expect(mark).toHaveText("/swarm");
    await expect(mark).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const box = await input.boundingBox();
    const token = await mark.boundingBox();
    expect(Math.abs(token.x - box.x - 16)).toBeLessThan(4);
    expect(token.y).toBeGreaterThanOrEqual(box.y);
    await input.press("Enter");
    await expect.poll(turns).toEqual([expect.objectContaining({ threadId: bot ? botThreadId : normalThreadId, text })]);
    await expect(mark).toHaveCount(0);
    await expectCommand(page, text, "/swarm");
  });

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
    await expect(highlight(page)).toHaveCount(0);
    if (renders) await page.screenshot({ path: `${renders}/${view}-suggestion.png`, animations: "disabled" });
    if (bot) await option.click();
    else await input.press("Tab");
    await expect(input).toHaveValue("/swarm ");
    await expect(highlight(page)).toHaveText("/swarm");
    await expect(input).toBeFocused();
    await expect(page.getByText(/已识别 \/swarm/)).toBeVisible();
    if (renders) await page.screenshot({ path: `${renders}/${view}-completion.png`, animations: "disabled" });
    await input.press("Enter");
    await expect(page.getByText("请在 /swarm 后填写研究任务。").first()).toBeVisible();
    await input.fill("/swarm");
    await input.press("Enter");
    await expect(page.getByText(/已识别 \/swarm/)).toBeVisible();
    await input.fill("/ swarm");
    await send(page).click();
    await expect(input).toHaveValue("/ swarm");
    expect(turns()).toEqual([]);
    const text = bot ? "/ swarm 先出方案：优化校准，等我审核" : "/swarm 针对当前模型提出两个创新点并行验证";
    await input.fill(text);
    await expect(highlight(page)).toHaveText(bot ? "/ swarm" : "/swarm");
    if (bot) await send(page).click();
    else await input.press("Enter");
    await expect.poll(turns).toEqual([expect.objectContaining({ threadId: bot ? botThreadId : normalThreadId, text })]);
    await expect(highlight(page)).toHaveCount(0);
    await expectCommand(page, text, bot ? "/ swarm" : "/swarm");
  });

  test(`${view} keeps one highlighted command through acknowledgement and reload`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: text => { window.copied = text; } } });
    });
    await setup(page, bot);
    await page.setViewportSize({ width: 390, height: 740 });
    const threadId = bot ? botThreadId : normalThreadId;
    const text = "/SWARM 确认启动\n  对比两种方法的误差，分别列出每种方法的适用条件和局限。";
    const items = [];
    await page.route(`**/be/api/codex/threads/${threadId}`, route => route.fulfill({
      json: { thread: { threadId, kind: bot ? "bot" : "chat" }, items, messages: [], events: [], activeTurnId: null },
    }));
    let acknowledge;
    const pending = new Promise(resolve => { acknowledge = resolve; });
    const request = page.waitForRequest("**/be/api/codex/turns");
    await page.route("**/be/api/codex/turns", async route => {
      await pending;
      items.push({ id: "user", type: "userMessage", turnId: "turn", content: [{ type: "text", text }] });
      await route.fulfill({ json: { threadId, turnId: "turn" } });
    });
    await composer(page).fill(text);
    await composer(page).press("Enter");
    const waiting = page.getByText("等待确认…", { exact: true });
    try {
      expect((await request).postDataJSON()).toMatchObject({ threadId, text });
      await expect(waiting).toBeVisible();
      await expectCommand(page, text, "/SWARM");
    } finally {
      acknowledge();
    }
    await expect(waiting).toHaveCount(0);
    await expectCommand(page, text, "/SWARM");
    await page.reload();
    await expectCommand(page, text, "/SWARM");
    await page.locator(".chat-user-message").hover();
    await page.getByRole("button", { name: "复制消息", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.copied)).toBe(text);
  });
}

test("history preserves spaces and highlights only the first command", async ({ page }) => {
  await setup(page, false);
  const text = "  /  SwArM  对比两种方法\n  示例：/swarm 确认启动";
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route => route.fulfill({
    json: {
      items: [{ id: "user", type: "userMessage", turnId: "turn", content: [{ type: "text", text }] }],
      messages: [], events: [], activeTurnId: null,
    },
  }));
  await page.reload();
  await expectCommand(page, text, "/  SwArM");
});

test("editing a goal highlights just the command and sends only the committed objective", async ({ page }) => {
  const turns = await setup(page, false);
  const goals = [];
  await page.route("**/be/api/codex/goal", route => {
    goals.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  const input = composer(page);
  await input.pressSequentially("/goal");
  await expect(highlight(page)).toHaveText("/goal");
  await input.press("Backspace");
  await expect(highlight(page)).toHaveCount(0);
  await page.getByRole("option", { name: /^\/goal / }).click();
  await expect(input).toHaveValue("/goal ");
  const objective = "整理 /swarm 的结果";
  await page.keyboard.insertText(objective);
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true });
  await expect(input).toHaveValue(`/goal ${objective}`);
  await expect(highlight(page)).toHaveText("/goal");
  expect(goals).toEqual([]);
  await input.press("Enter");
  await expect.poll(() => goals).toEqual([{ threadId: normalThreadId, action: "set", objective }]);
  await expect(highlight(page)).toHaveCount(0);
  expect(turns()).toEqual([]);
});

test("a path, example, disabled option or invalid argument is not a command", async ({ page }) => {
  await setup(page, false);
  const input = composer(page);
  for (const text of [
    "/Users/me/goal", "/goal/report", "/swarm.md", "/swarm任务", "解释 /goal",
    "/unknown", "/plan", "/usage extra", "/model a b c",
  ]) {
    await input.fill(text);
    await expect(highlight(page), text).toHaveCount(0);
  }
  await input.fill("/review");
  await expect(highlight(page)).toHaveText("/review");
  await input.press("Escape");
  await expect(highlight(page)).toHaveCount(0);
  await input.fill("  / SwArM 比较数据");
  await expect(highlight(page)).toHaveText("/ SwArM");
  await input.fill("/model reset");
  await expect(highlight(page)).toHaveText("/model");
});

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
  const messages = ["请提出两个创新点并行验证", "引用内容：\n> 普通段落\n\n/swarm 确认启动", "/swarm.md", "解释 /swarm", "/swarmX", "/swarm任务", "/inputs/swarm 文件", "/swarm 确认启动"];
  for (const [index, text] of messages.entries()) {
    await composer(page).fill(text);
    await composer(page).press("Enter");
    await expect.poll(() => texts).toEqual(messages.slice(0, index + 1));
    await page.evaluate(({ item, seq }) => {
      window.events.onmessage({ data: JSON.stringify({ seq, type: "item.completed", item }) });
      window.events.onmessage({ data: JSON.stringify({ seq: seq + 1, type: "turn.completed", turnId: item.turnId, status: "completed" }) });
    }, { item: items[index], seq: 2 * index + 1 });
    await expect(page.locator(".chat-user-message")).toHaveCount(index + 1);
    await expect(userCommand(page)).toHaveCount(text === quote ? 1 : 0);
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
    await input.fill("/goal 总结这段话");
    await expect(highlight(page)).toHaveCount(0);
    await input.fill("/swarm");
    await expect(highlight(page)).toHaveText("/swarm");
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
    await expect(userCommand(page)).toHaveCount(command ? 1 : 0);
    if (command) await expectCommand(page, text, "/ swarm");
  });
}
