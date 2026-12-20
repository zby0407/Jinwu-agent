import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

async function setup(page, apiKey = false) {
  await mockBotBackend(page);
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.route("**/api/model-config", (route) =>
    route.fulfill({
      json: {
        ok: true,
        available: true,
        configured: apiKey,
        provider: "openai",
        model: "gpt-test",
        schema: [{ id: "openai", label: "OpenAI", requiresApiKey: true, defaultModel: "gpt-test" }],
        credentialProviders: apiKey ? ["openai"] : [],
      },
    })
  );
  await page.route("**/api/model-config/models", (route) =>
    route.fulfill({ json: { ok: true, models: ["gpt-test"] } })
  );
  const account = {
    state: "disconnected",
    models: ["gpt-test", "gpt-mini"],
    plan: "plus",
    available: true,
  };
  await page.route("**/be/api/codex/chatgpt", async (route) => {
    expect(route.request().headers()["x-jw-local"]).toBe("1");
    const { action } = route.request().postDataJSON();
    if (action === "start") {
      account.state = "pending";
      return route.fulfill({
        json: { state: "pending", authUrl: "https://auth.openai.com/oauth/authorize" },
      });
    }
    if (action === "cancel" || action === "logout") account.state = "disconnected";
    return route.fulfill({ json: account.state === "connected" ? account : { state: account.state } });
  });
  return account;
}

test("no API key: cancel, retry, restore, refresh quota and disconnect", async ({ page }) => {
  const account = await setup(page);
  await page.goto("/?view=settings");
  const section = page.getByRole("region", { name: "ChatGPT 账号" });
  const login = section.getByRole("button", { name: "使用 ChatGPT 登录" });
  await expect(login).toBeVisible();
  if (process.env.JW_CAPTURE_DIR)
    await page.screenshot({ path: `${process.env.JW_CAPTURE_DIR}/login.png` });
  await login.click();
  await section.getByRole("button", { name: "取消登录" }).click();
  await login.click();
  await expect(section.getByText("等待浏览器授权…")).toBeVisible();
  account.state = "failed";
  await expect(section.getByRole("alert")).toContainText("已过期");
  await login.click();
  await expect(section.getByText("等待浏览器授权…")).toBeVisible();
  account.state = "connected";
  await expect(section.getByText("已连接 · plus")).toBeVisible();
  await page.reload();
  await expect(section.getByText("gpt-test · gpt-mini")).toBeVisible();
  if (process.env.JW_CAPTURE_DIR)
    await page.screenshot({ path: `${process.env.JW_CAPTURE_DIR}/connected.png` });
  account.available = false;
  await section.getByRole("button", { name: "刷新" }).click();
  await expect(section.getByText("套餐额度暂不可用")).toBeVisible();
  await section.getByRole("button", { name: "断开连接" }).click();
  await expect(login).toBeVisible();
});

for (const apiKey of [false, true]) {
  test(`new turns explicitly use ChatGPT (API configured: ${apiKey})`, async ({ page }) => {
    const account = await setup(page, apiKey);
    account.state = "connected";
    const sent = [];
    for (const operation of ["threads", "turns"]) {
      await page.route(`**/be/api/codex/${operation}`, (route) => {
        expect(route.request().headers()["x-jw-local"]).toBe("1");
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { threadId: normalThreadId, turnId: "test" } });
      });
    }
    await page.route("**/be/api/codex/threads/*/metadata", (route) =>
      route.fulfill({ json: { modelOverride: { model: "gpt-test", model_provider: "chatgpt" } } })
    );
    await page.goto("/?assistantId=JW");
    const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
    await expect(trigger).toContainText(apiKey ? "gpt-test" : "选择模型");
    await trigger.click();
    const planModel = page.getByRole("button", { name: /选择模型 gpt-test，账号 ChatGPT/ });
    await expect(planModel).toBeVisible();
    if (apiKey && process.env.JW_CAPTURE_DIR)
      await page.screenshot({ path: `${process.env.JW_CAPTURE_DIR}/picker.png` });
    await planModel.click();
    await expect(trigger).toContainText("ChatGPT");
    await page.getByRole("textbox", { name: "消息", exact: true }).fill("仅回复 OK");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect.poll(() => sent.length).toBe(2);
    for (const body of sent) expect(body).toMatchObject({ model: "gpt-test", provider: "chatgpt" });
    await page.reload();
    await expect(trigger).toContainText("ChatGPT");
    await trigger.click();
    await expect(page.getByRole("button", { name: /选择模型 gpt-test/ })).toHaveCount(1);
  });
}
