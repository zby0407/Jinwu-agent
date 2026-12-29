import { test, expect } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

for (const [name, width, url] of [
  ["new chat", 1440, "/"],
  ["existing chat", 390, `/?threadId=${normalThreadId}`],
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
    await expect(input).toHaveCSS("height", "44px");
    await expect(send).toBeDisabled();
    await expect(page.locator(".bot-head, .bot-composer-dock")).toHaveCount(0);
    const viewport = await page
      .locator("[data-jw-chat-scroll-root]")
      .boundingBox();
    expect(viewport.y + viewport.height).toBeLessThanOrEqual(
      (await input.boundingBox()).y
    );

    await input.fill("整理观测记录");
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
    await expect(input).toHaveCSS("height", "44px");
    await expect(send).toBeDisabled();
  });
}
