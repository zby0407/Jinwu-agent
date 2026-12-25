import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

test("running command panel and pill stay centered above the composer", async ({ page }) => {
  await mockBotBackend(page);
  await page.route("**/be/api/background-processes?*", route => route.fulfill({
    json: {
      processes: [{
        process_id: "sample",
        name: "示例数据批次检查 · 样本数量与时间范围",
        status: "running",
        elapsed_seconds: 43,
      }],
    },
  }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?threadId=${normalThreadId}`);

  const composer = page.locator(".chat-composer-surface");
  const panel = page.getByTestId("bg-command-float-panel");
  const pill = page.getByTestId("bg-command-float-pill");
  async function expectCentered(control) {
    await expect(control).toBeVisible();
    const input = await composer.boundingBox();
    const box = await control.boundingBox();
    expect(Math.abs(box.x + box.width / 2 - (input.x + input.width / 2))).toBeLessThan(1);
    expect(box.width).toBeLessThanOrEqual(input.width);
    expect(box.y + box.height).toBeLessThan(input.y);
    expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }

  await expectCentered(panel);
  await page.getByRole("button", { name: "最小化浮窗" }).click();
  await expectCentered(pill);
  await page.setViewportSize({ width: 900, height: 800 });
  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await expect.poll(async () => (await composer.boundingBox()).width).toBeLessThan(360);
  await expectCentered(pill);
  await pill.click();
  await expectCentered(panel);
});
