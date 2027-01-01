import { expect, test } from "@playwright/test";
import { mockBotBackend } from "./helpers/bot-backend.js";

test("an upload reserves a workspace without persisting model preferences before the first turn", async ({ page }) => {
  const { requests } = await mockBotBackend(page);
  const provider = "custom-openai";
  const models = ["lab/default", "lab/first", "lab/final"];
  await page.route("**/api/model-config", route => route.fulfill({
    json: { ok: true, configured: true, provider, model: models[0] },
  }));
  await page.route("**/api/model-config/models", route => route.fulfill({ json: { models } }));
  let uploadId;
  await page.route("**/api/workspace/upload?*", route => {
    uploadId = new URL(route.request().url()).searchParams.get("threadId");
    return route.fulfill({ json: { files: [{ name: "data.csv", path: "/inputs/data.csv", size: 4 }] } });
  });
  const writes = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/be/api/codex/threads" || (path.endsWith("/metadata") && request.method() === "PATCH")) {
      writes.push({ path, body: request.postDataJSON() });
    }
  });

  await page.goto("/?assistantId=JW");
  const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
  const dialog = page.getByRole("dialog", { name: "选择当前会话使用的模型" });
  await trigger.click();
  await dialog.getByRole("button", { name: /选择模型 lab\/first/ }).click();
  await page.locator('input[type="file"][multiple]').setInputFiles({
    name: "data.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n"),
  });
  await expect(page.getByRole("button", { name: "从此消息中移除 data.csv" })).toBeVisible();
  expect(uploadId).toBeTruthy();
  await expect(trigger).toContainText("first");
  await trigger.click();
  await dialog.getByRole("slider", { name: "思考强度" }).press("End");
  await dialog.getByRole("button", { name: /选择模型 lab\/final/ }).click();
  await expect(trigger).toContainText("final");
  expect(writes).toEqual([]);

  await page.getByRole("textbox", { name: "消息", exact: true }).fill("分析附件");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  const turn = () => requests.find(r => r.path === "/api/codex/turns")?.body;
  await expect.poll(turn).toBeTruthy();
  const selection = { threadId: uploadId, model: "lab/final", provider };
  // The title generator can also PATCH metadata as soon as the turn starts.
  // Keep the pre-send assertion strict and count all model writes after send.
  const modelWrites = writes.filter(({ path, body }) =>
    path === "/be/api/codex/threads" || "model" in body || "provider" in body || "reasoningEffort" in body);
  expect(modelWrites).toMatchObject([
    { path: "/be/api/codex/threads", body: selection },
    { path: `/be/api/codex/threads/${uploadId}/metadata`, body: { reasoningEffort: "xhigh" } },
  ]);
  expect(turn()).toMatchObject(selection);
  expect(turn().text).toContain("/inputs/data.csv");
});
