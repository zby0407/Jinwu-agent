import { test, expect } from "@playwright/test";
import {
  botThreadId,
  mockBotBackend,
  normalThreadId,
} from "./helpers/bot-backend.js";

for (const [name, width, url, emptyHeight] of [
  ["new chat", 1440, "/", "44px"],
  // The expert invitation placeholder wraps to two lines on narrow screens.
  ["existing chat", 390, `/?threadId=${normalThreadId}`, "68px"],
]) {
  test(`${name} shares the Bot input row without floating over the message list`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockBotBackend(page);
    await page.goto(url);
    const input = page.getByRole("textbox", { name: "消息", exact: true });
    const upload = page.getByRole("button", { name: "上传文件到工作区" });
    const send = page.getByRole("button", { name: "发送消息" });
    const context = page.getByRole("button", { name: /^上下文占用/ });
    await expect(input).toHaveCSS("font-size", "16px");
    await expect(input).toHaveCSS("height", emptyHeight);
    await expect(send).toBeDisabled();
    await expect(page.locator(".bot-head, .bot-composer-dock")).toHaveCount(0);
    const viewport = await page
      .locator("[data-jw-chat-scroll-root]")
      .boundingBox();
    expect(viewport.y + viewport.height).toBeLessThanOrEqual(
      (await input.boundingBox()).y
    );

    await input.fill("整理观测记录");
    await expect(input).toHaveCSS("height", "44px");
    await input.press("Shift+Enter");
    await input.pressSequentially("A");
    await expect(input).toHaveValue("整理观测记录\nA");
    await expect(send).toBeEnabled();
    const text = await input.boundingBox();
    const plus = await upload.boundingBox();
    const arrow = await send.boundingBox();
    expect(text.height).toBeGreaterThan(44);
    expect(plus.width).toBe(40);
    expect(arrow.width).toBe(34);
    expect(plus.x + plus.width).toBeLessThan(text.x);
    expect(arrow.x).toBeGreaterThanOrEqual(text.x + text.width);
    expect(plus.y + plus.height / 2).toBeCloseTo(text.y + text.height - 22, 0);
    expect(arrow.y + arrow.height / 2).toBeCloseTo(plus.y + plus.height / 2, 0);
    expect((await context.boundingBox()).y).toBeGreaterThan(
      text.y + text.height
    );
    await context.click();
    await expect(
      page.getByRole("dialog", { name: "上下文占用详情" })
    ).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await input.clear();
    await expect(input).toHaveCSS("height", emptyHeight);
    await expect(send).toBeDisabled();
  });
}

const draft = (lines) =>
  Array.from({ length: lines }, (_, i) => `记录 ${i + 1}`).join("\n");

test("resizing a draft follows the latest reply but not a reader who scrolled up", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBotBackend(page);
  const items = Array.from({ length: 26 }, (_, i) => ({
    id: `reply-${i}`,
    type: "agentMessage",
    phase: "final",
    turnId: `turn-${i}`,
    text: `第 ${i + 1} 批已核对。`,
  }));
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, (route) =>
    route.fulfill({ json: { items, events: [] } })
  );
  await page.goto(`/?threadId=${normalThreadId}`);
  const root = page.locator("[data-jw-chat-scroll-root]");
  const latest = root.getByText(items.at(-1).text, { exact: true });
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  const dock = page.locator(".chat-composer-dock");
  const expectClearReply = async () => {
    await expect(latest).toBeInViewport({ ratio: 1 });
    // The dock's ResizeObserver follows the draft height on the next frame.
    await expect.poll(() => root.evaluate(node =>
      node.scrollHeight - node.clientHeight - node.scrollTop
    )).toBeLessThanOrEqual(1);
    const viewport = await root.boundingBox();
    const edge = viewport.y + viewport.height;
    const layers = await dock.evaluate(node =>
      ["::before", "::after"].map(pseudo => {
        const style = getComputedStyle(node, pseudo);
        return {
          top: node.getBoundingClientRect().top + parseFloat(style.top),
          mask: style.maskImage,
          blur: style.backdropFilter,
          pointer: style.pointerEvents,
        };
      })
    );
    const reply = await latest.boundingBox();
    for (const layer of layers) {
      expect(layer.top).toBeLessThan(edge);
      expect(layer.top).toBeGreaterThanOrEqual(reply.y + reply.height);
      expect(layer.mask).toContain("linear-gradient(to top");
      expect(layer.blur).toContain("blur(");
      expect(layer.pointer).toBe("none");
    }
  };
  await expectClearReply();
  await input.fill(draft(6));
  expect((await input.boundingBox()).height).toBeGreaterThan(44);
  await expectClearReply();
  await root.hover();
  await page.mouse.wheel(0, -5000);
  const first = root.getByText(items[0].text, { exact: true });
  await expect(first).toBeInViewport({ ratio: 1 });
  await input.fill(draft(24));
  const tall = await input.boundingBox();
  const handle = await page
    .getByRole("separator", { name: "调整输入框高度" })
    .boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 140, { steps: 5 });
  await page.mouse.up();
  expect((await input.boundingBox()).height).toBeCloseTo(tall.height - 140, 0);
  expect(
    await input.evaluate((node) => node.scrollHeight > node.clientHeight)
  ).toBe(true);
  await expect(first).toBeInViewport({ ratio: 1 });
  await expect(latest).not.toBeInViewport();
});

test("Bot keeps a long queue and questions reachable above a tall draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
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
  await page.route(`**/be/api/codex/threads/${botThreadId}`, (route) =>
    route.fulfill({
      json: {
        thread: { threadId: botThreadId, kind: "bot" },
        items: [],
        events: [],
        activeTurnId: "live",
      },
    })
  );
  await page.goto("/?view=bot");
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  for (let i = 0; i < 12; i++) {
    await input.fill(`待办 ${i + 1}`);
    await input.press("Enter");
  }
  await input.fill(draft(24));
  const toggle = page.getByRole("button", { name: "折叠排队消息" });
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await toggle.click();
  await page.getByRole("button", { name: "展开排队消息" }).click();
  await page.getByLabel("更多排队消息操作").last().click();
  const clear = page.getByRole("button", { name: "清空队列" });
  await expect(clear).toBeInViewport({ ratio: 1 });
  await clear.click();
  await expect(toggle).toHaveCount(0);
  await page.evaluate(() =>
    window.events.onmessage({
      data: JSON.stringify({
        seq: 1,
        type: "approval.requested",
        approval: {
          approvalId: "test",
          method: "item/tool/requestUserInput",
          params: {
            questions: [
              {
                id: "set",
                header: "资料",
                question: "选哪组数据？",
                options: Array.from({ length: 9 }, (_, i) => ({
                  label: `观测组 ${i + 1}`,
                })),
              },
            ],
          },
        },
      }),
    })
  );
  await expect(page.getByText("选哪组数据？")).toBeInViewport({ ratio: 1 });
  await page.getByText("观测组 9").click({ trial: true });
  await expect(input).toHaveValue(draft(24));
});
