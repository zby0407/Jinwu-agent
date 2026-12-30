import { expect, test } from "@playwright/test";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const provider = "custom-openai";
const models = ["openai/gpt-5.2", "openai/gpt-5.1"];

for (const [view, threadId] of [["chat", normalThreadId], ["bot", botThreadId]]) {
  for (const width of [1440, 390]) {
    test(`${view} at ${width}px: the model button toggles without changing preferences`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await mockBotBackend(page);
      const writes = [];
      await page.route("**/api/model-config", route => route.fulfill({
        json: { ok: true, available: true, configured: true, provider, model: models[0] },
      }));
      const available = width === 390 ? [...models, ...Array.from({ length: 16 }, (_, i) => `openai/test-${i}`)] : models;
      await page.route("**/api/model-config/models", route => route.fulfill({ json: { ok: true, models: available } }));
      page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (path === "/api/model-config" && request.method() !== "GET") writes.push(path);
        if (request.method() === "PATCH" && path.endsWith("/metadata")) {
          const body = request.postDataJSON();
          if ("modelOverride" in body) writes.push([path, body.modelOverride]);
        }
      });
      await page.goto(view === "bot" ? "/?view=bot" : `/?threadId=${threadId}`);
      await expect(page).toHaveURL(new RegExp(`threadId=${threadId}`));
      const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
      const panel = page.getByRole("dialog", { name: "选择当前会话使用的模型" });
      await expect(trigger).toBeInViewport();
      const box = await trigger.boundingBox();
      const toggle = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 3; i++) {
        await toggle();
        await expect(panel).toBeVisible();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await toggle();
        await expect(panel).toBeHidden({ timeout: 2000 });
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
      }

      await trigger.press("Enter");
      await expect(panel.getByPlaceholder("搜索模型")).toBeFocused();
      await expect(panel).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(trigger).toBeFocused();
      await toggle();
      await expect(panel).toBeVisible();
      const input = page.getByRole("textbox", { name: "消息" });
      await input.click({ position: { x: (await input.boundingBox()).width - 8, y: 8 } });
      await expect(panel).toBeHidden();
      await expect(input).toBeFocused();
      expect(writes).toEqual([]);

      await toggle();
      const nextModel = panel.getByRole("button", { name: /选择模型 openai\/gpt-5\.1/ });
      await nextModel.click();
      await expect(panel).toBeHidden();
      await expect(trigger).toContainText("gpt-5.1");
      await page.mouse.move(0, 0);
      const notification = page.getByText(/模型已切换为/);
      await expect(notification).toBeVisible();
      await expect(notification).toBeHidden();
      await trigger.click();
      await expect(nextModel).toHaveAttribute("aria-pressed", "true");
      await trigger.click();
      await expect(panel).toBeHidden();
      if (width === 390) {
        await input.fill("整理观测结果\n".repeat(24));
        await trigger.click();
        const search = panel.getByPlaceholder("搜索模型");
        const first = panel.getByRole("button", { name: /^选择模型 / }).first();
        await expect(search).toBeInViewport({ ratio: 1 });
        await expect(first).toBeInViewport({ ratio: 1 });
        await search.click();
        await first.click({ trial: true });
        await input.click({ position: { x: 12, y: 12 } });
        await expect(panel).toBeHidden();
      }
      expect(writes).toEqual([[`/be/api/codex/threads/${threadId}/metadata`, {
        model: models[1], model_provider: provider,
      }]]);
    });
  }
}
