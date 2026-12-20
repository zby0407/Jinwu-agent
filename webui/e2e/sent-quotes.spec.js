import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

test.use({ deviceScaleFactor: 2 });

const threadPath = `/be/api/codex/threads/${normalThreadId}`;
const first = "这次观测覆盖了完整的活动周期。为了比较不同阶段的变化，可以先按周统计观测次数，再对照每周有效样本的比例。";
const second = "缺测时段需要单独标明，不能将缺失值视为零。";
const answer = { type: "agentMessage", id: "answer", phase: "final", text: `${first}\n\n${second}` };
const userItem = (text) => ({ type: "userMessage", id: "question", content: [{ type: "text", text }] });

async function setup(page, items) {
  await mockBotBackend(page);
  const snapshot = () => ({ thread: { threadId: normalThreadId }, items, messages: [] });
  await page.route(`**${threadPath}`, (route) => route.fulfill({ json: snapshot() }));
  return snapshot;
}

async function capture(page, name) {
  if (process.env.JW_RENDER_DIR) {
    await page.screenshot({ path: `${process.env.JW_RENDER_DIR}/${name}.png`, animations: "disabled" });
  }
}

async function selectExcerpt(page, source, action) {
  await source.click();
  await source.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.locator(`[data-jw-selection-action=${action}]`).click();
  if (action === "quote") {
    await expect(page.getByRole("textbox", { name: "消息", exact: true })).toBeFocused();
  }
}

async function echoTurn(page) {
  const sent = [];
  let publish;
  const live = new Promise((resolve) => { publish = resolve; });
  await page.route(`**${threadPath}/events?*`, async (route) => {
    const event = await live;
    await route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(event)}\n\n` });
  }, { times: 1 });
  await page.route("**/be/api/codex/turns", async (route) => {
    const { text } = route.request().postDataJSON();
    sent.push(text);
    await route.fulfill({ json: { turnId: "turn" } });
    publish({ seq: 1, type: "item.started", item: userItem(text) });
  });
  return sent;
}

test("selected paragraphs stay quoted in the live Codex item, history and edit round trip", async ({ page }) => {
  const items = [answer];
  const snapshot = await setup(page, items);
  const sent = await echoTurn(page);
  await page.route("**/be/api/codex/messages/edit", (route) => {
    const { text } = route.request().postDataJSON();
    sent.push(text);
    items[1] = userItem(text);
    return route.fulfill({ json: { threadId: normalThreadId, snapshot: snapshot() } });
  });
  await page.route("**/be/api/codex/messages/withdraw", (route) => {
    const text = items.pop().content[0].text;
    return route.fulfill({ json: { text } });
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => { window.copied = text; } },
    });
  });
  await page.clock.setFixedTime(new Date(2026, 5, 1, 12));
  await page.goto(`/?threadId=${normalThreadId}`);
  const composer = page.getByRole("textbox", { name: "消息", exact: true });
  const reply = "请按周列出有效样本数，并解释缺测的影响。";
  await composer.fill(reply);
  const source = page.locator("[data-jw-assistant-selectable]");
  await expect(source).toContainText(second);
  await selectExcerpt(page, source, "quote");
  await expect(page.locator("[data-jw-pending-quote]")).toContainText(first);
  await expect(composer).toHaveValue(reply);
  await capture(page, "composer");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const bubble = page.locator(".chat-user-message");
  await expect(bubble).toContainText(reply);
  await expect(page.getByText("等待确认…", { exact: true })).toHaveCount(0);
  await capture(page, "sent");
  const prompt = `引用内容：\n> ${first}\n> \n> ${second}\n\n${reply}`;
  expect(sent).toEqual([prompt]);
  const quote = bubble.locator("blockquote");
  await expect(quote).toBeVisible();
  expect(await quote.textContent()).toBe(`${first}\n\n${second}`);
  await expect(bubble.locator("p")).toHaveText(reply);
  await expect(bubble).not.toContainText("引用内容：");
  items.push(userItem(sent[0]));
  await page.reload();
  await expect(quote).toHaveText(`${first}\n\n${second}`);
  await expect(bubble.locator("p")).toHaveText(reply);
  await capture(page, "reopened");
  await page.getByRole("button", { name: "复制消息", exact: true }).filter({ hasText: "复制" }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(prompt);
  await page.getByRole("button", { name: "编辑消息" }).click();
  const editor = page.getByRole("textbox", { name: "编辑消息" });
  await expect(editor).toHaveValue(prompt);
  const revised = "保留原文，改为按月统计。";
  await editor.fill(prompt.replace(reply, revised));
  await page.getByRole("button", { name: "保存并发送" }).click();
  await expect(bubble.locator("p")).toHaveText(revised);
  await expect(quote).toHaveCount(1);
  expect(sent).toEqual([prompt, prompt.replace(reply, revised)]);
  await page.getByRole("button", { name: "撤回消息" }).click();
  await expect(composer).toHaveValue(sent[1]);
  await expect(bubble).toHaveCount(0);
});

test("Enter sends multiple quotes with the annotation, literal reply and uploaded file exactly once", async ({ page }) => {
  const items = [answer];
  await setup(page, items);
  await page.route("**/api/workspace/upload?*", (route) => route.fulfill({
    json: { files: [{ name: "sample.csv", path: "/inputs/sample.csv", size: 2 }] },
  }));
  await page.route("**/be/api/codex/turns", (route) => {
    items.push(userItem(route.request().postDataJSON().text));
    return route.fulfill({ json: { turnId: "turn" } });
  });
  await page.goto(`/?threadId=${normalThreadId}`);
  const source = page.locator("[data-jw-assistant-selectable] p");
  await selectExcerpt(page, source.first(), "quote");
  await selectExcerpt(page, source.last(), "quote");
  await selectExcerpt(page, source.last(), "annotate");
  await page.getByLabel("批注内容").fill("标注时间范围。");
  await page.locator("[data-jw-annotation-submit]").click();
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "sample.csv", mimeType: "text/csv", buffer: Buffer.from("x\n"),
  });
  await expect(page.getByLabel("已附加文件")).toContainText("sample.csv");
  const composer = page.getByRole("textbox", { name: "消息", exact: true });
  const reply = "> 这是正文\n\n数值 > 5 的行用 <b> 标记。";
  await composer.fill(reply);
  await composer.press("Enter");
  const body = `请根据以下文本批注修改上述回复：\n1. 原文片段：\n> ${second}\n   修改意见：标注时间范围。\n\n补充说明：\n${reply}`;
  await expect.poll(() => items.slice(1)).toEqual([
    userItem(`引用片段 1：\n> ${first}\n\n引用片段 2：\n> ${second}\n\n${body}\n\nWorkspace files uploaded for this request:\n- /inputs/sample.csv`),
  ]);
  await page.reload();
  const bubble = page.locator(".chat-user-message");
  await expect(bubble.locator("blockquote")).toHaveText([first, second]);
  expect(await bubble.locator("p").textContent()).toBe(body);
  await expect(bubble.getByRole("listitem")).toHaveText("sample.csv");
  await expect(bubble.locator("b")).toHaveCount(0);
});

for (const withQuote of [false, true]) {
  test(`uploaded files stay separate from the ${withQuote ? "quote and " : ""}reply after send and reload`, async ({ page }) => {
    const items = withQuote ? [answer] : [];
    await setup(page, items);
    const sent = await echoTurn(page);
    const names = ["观测记录 12月.csv", "每周汇总 (2).pdf", "样本分布.png"];
    await page.route("**/api/workspace/upload?*", (route) => route.fulfill({
      json: { files: names.map((name) => ({ name, path: `/inputs/${name}`, size: 2 })) },
    }));
    await page.clock.setFixedTime(new Date(2026, 5, 1, 12));
    await page.goto(`/?threadId=${normalThreadId}`);
    const reply = "请对照这三个文件，核对每周有效样本的比例。";
    await page.getByRole("textbox", { name: "消息", exact: true }).fill(reply);
    if (withQuote) await selectExcerpt(page, page.locator("[data-jw-assistant-selectable] p").last(), "quote");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "上传文件到工作区" }).click();
    await (await chooser).setFiles(names.map((name) => ({
      name, mimeType: "application/octet-stream", buffer: Buffer.from("x\n"),
    })));
    await expect(page.getByLabel("已附加文件").getByRole("button")).toHaveCount(names.length);
    const label = withQuote ? "files-quote" : "files";
    await capture(page, `${label}-composer`);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    const bubble = page.locator(".chat-user-message");
    await expect(bubble).toContainText(reply);
    await expect(page.getByText("等待确认…", { exact: true })).toHaveCount(0);
    await capture(page, `${label}-sent`);
    const prompt = `${withQuote ? `引用内容：\n> ${second}\n\n` : ""}${reply}\n\nWorkspace files uploaded for this request:\n${names.map((name) => `- /inputs/${name}`).join("\n")}`;
    expect(sent).toEqual([prompt]);
    const checkBubble = async () => {
      await expect(bubble.getByRole("listitem")).toHaveText(names);
      await expect(bubble.locator("p")).toHaveText(reply);
      await expect(bubble.locator("blockquote")).toHaveText(withQuote ? [second] : []);
      await expect(bubble).not.toContainText(/Workspace files uploaded|\/inputs\//);
      await expect(bubble.locator("button, a, img")).toHaveCount(0);
    };
    await checkBubble();
    items.push(userItem(sent[0]));
    await page.reload();
    await checkBubble();
    await capture(page, `${label}-reopened`);
    await page.getByRole("button", { name: "编辑消息" }).click();
    await expect(page.getByRole("textbox", { name: "编辑消息" })).toHaveValue(prompt);
  });
}

test("bot history keeps long upload names contained and handwritten paths inert", async ({ page }) => {
  const name = `观测数据-${"2026-12-".repeat(12)}汇总.csv`;
  const plain = "这是路径示例：/inputs/notes.md";
  await mockBotBackend(page, { messages: [
    { role: "user", content: plain },
    { role: "user", content: `请统计有效样本。\n\nWorkspace files uploaded for this request:\n- /inputs/${name}\n- /inputs/图表.png` },
  ] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(2026, 5, 1, 22));
  await page.goto("/?view=bot");
  const bubbles = page.locator(".chat-user-message");
  await expect(bubbles.first()).toHaveText(plain);
  await expect(bubbles.last().getByRole("listitem")).toHaveText([name, "图表.png"]);
  await expect(bubbles.locator("a, button, img")).toHaveCount(0);
  expect(await bubbles.last().evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await capture(page, "files-bot-dark");
});

test("quote-only history wraps on narrow screens without rendering ordinary user markup", async ({ page }) => {
  const plain = "> 手写内容\n\nx > 2\n```js\nif (a > b) return;\n```\n<img src=x>";
  const long = "A".repeat(120);
  await setup(page, [
    { ...userItem(plain), id: "plain" },
    userItem(`引用片段 1：\n> ${first}\n\n引用片段 2：\n> ${long}`),
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(2026, 5, 1, 22));
  await page.goto(`/?threadId=${normalThreadId}`);
  const bubbles = page.locator(".chat-user-message");
  await expect(bubbles.first()).toHaveText(plain);
  await expect(bubbles.first().locator("blockquote, img, pre")).toHaveCount(0);
  await expect(bubbles.last().locator("blockquote")).toHaveText([first, long]);
  await expect(bubbles.last().locator("p")).toHaveCount(0);
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await bubbles.last().evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await capture(page, "narrow-dark");
});
