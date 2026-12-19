import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

test("context and preferences share a validated auto-compaction ceiling", async ({ page }) => {
  const backend = await mockBotBackend(page);
  const settings = { tokenLimit: null, minTokens: 32000, maxTokens: 2000000, bodyOnly: false };
  const writes = [];
  let busy = true;
  await page.route("**/be/api/codex/auto-compact", (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (busy) return route.fulfill({ status: 409, json: { error: "请等运行中的会话结束后再保存。" } });
      settings.tokenLimit = body.tokenLimit;
    }
    return route.fulfill({ json: settings });
  });
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, (route) =>
    route.fulfill({ json: {
      thread: { threadId: normalThreadId }, messages: [], items: [],
      tokenUsage: { last: { totalTokens: 48000 }, total: { totalTokens: 520000 }, modelContextWindow: 128000 },
    } })
  );
  await page.goto(`/?assistantId=JW&threadId=${normalThreadId}`);
  const toggle = page.getByRole("button", { name: /^上下文占用 / });
  await expect(toggle).toContainText("38%");
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "上下文占用详情" });
  const presets = page.getByRole("group", { name: "压缩上限预设" });
  const option = (name) => presets.getByRole("button", { name, exact: true });
  await expect(presets.getByRole("button")).toHaveText(["自动", "64k", "128k", "200k"]);
  await expect(option("自动")).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /保存|取消|调整自动压缩上限/ })).toHaveCount(0);
  await expect(dialog.getByText(/达到上限时|保存后对所有会话|由模型决定/)).toHaveCount(0);
  await option("自动").click();
  expect(writes).toEqual([]);
  await option("128k").click();
  await expect(dialog.getByRole("alert")).toContainText("请等运行中的会话");
  await expect(option("自动")).toHaveAttribute("aria-pressed", "true");
  busy = false;
  await option("128k").click();
  await expect(option("128k")).toBeEnabled();
  await expect(option("128k")).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(toggle).toContainText("38%");
  expect(backend.requests.filter((r) => r.path === "/api/codex/turns")).toEqual([]);

  await page.goto("/?view=settings");
  await page.getByRole("tab", { name: "会话偏好" }).click();
  await expect(option("128k")).toHaveAttribute("aria-pressed", "true");
  await option("自动").click();
  await expect(option("自动")).toBeEnabled();
  await expect(option("自动")).toHaveAttribute("aria-pressed", "true");
  expect(writes).toEqual([{ tokenLimit: 128000 }, { tokenLimit: 128000 }, { tokenLimit: null }]);
});
