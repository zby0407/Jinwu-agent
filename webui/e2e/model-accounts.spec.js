import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const primary = "custom-openai";
const second = `custom-openai-${"a".repeat(32)}`;
const model = "lab/shared";
const accounts = [
  { id: primary, name: "研究组", baseUrl: "https://lab.example/v1", model },
  { id: second, name: "个人接口", baseUrl: "https://personal.example/v1", model },
];

async function setup(page, initial) {
  await mockBotBackend(page);
  const saved = initial.map((item) => ({ ...item }));
  let defaultAccountId = primary;
  let reasoningEffort = "low";
  let agentModelOverrides = "solar-data:qwen-plus:dashscope:medium";
  await page.route("**/api/model-config", async (route) => {
    if (route.request().method() === "POST") {
      const data = route.request().postDataJSON();
      if (data.account_action === "apply" || data.account_id === "new") {
        expect(data).not.toHaveProperty("reasoning_effort");
        expect(data).not.toHaveProperty("agent_model_overrides");
      }
      reasoningEffort = data.reasoning_effort ?? reasoningEffort;
      agentModelOverrides = data.agent_model_overrides ?? agentModelOverrides;
      if (data.account_id === "new") {
        expect(Boolean(data.api_key)).toBe(true);
        saved.push({ id: second, name: data.account_name, baseUrl: data.base_url, model: data.model });
      } else {
        expect(Boolean(data.api_key)).toBe(false);
        saved.find((item) => item.id === data.account_id).name = data.account_name;
      }
      if (data.account_action === "apply") defaultAccountId = data.account_id;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: {
      ok: true, available: true, provider: primary, model, configured: true,
      reasoningEffort, agentModelOverrides,
      credentialProviders: [primary], customOpenAIAccounts: saved, defaultAccountId,
      schema: [{ id: primary, label: "自定义 OpenAI 兼容接口", defaultModel: model, requiresApiKey: true, requiresBaseUrl: true }],
    } });
  });
  await page.route("**/api/model-config/models", (route) => {
    const id = route.request().postDataJSON().account_id;
    return route.fulfill({ json: { ok: true, models: [model, id === primary ? "lab/alpha" : "lab/beta"] } });
  });
  return saved;
}

test("add and edit custom accounts without overwriting the primary", async ({ page }) => {
  const saved = await setup(page, accounts.slice(0, 1));
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: /添加账号/ }).click();
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await expect(page.locator("#model-base-url")).toHaveValue("");
  await page.locator("#model-account-name").fill("个人");
  await page.locator("#model-name").fill(model);
  await page.locator("#model-api-key").fill(randomUUID());
  await page.locator("#model-base-url").fill(accounts[1].baseUrl);
  await page.getByRole("button", { name: "保存账号" }).click();
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await expect(page.getByRole("button", { name: "个人" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#model-base-url")).toBeEditable();
  await page.locator("#model-account-name").fill("个人接口");
  await page.getByText("高级设置", { exact: false }).click();
  await expect(page.locator("#model-reasoning-effort")).toHaveValue("low");
  await page.locator("#model-reasoning-effort").selectOption("medium");
  await page.locator("#agent-model-overrides").fill("");
  await page.getByRole("button", { name: "保存账号" }).click();
  await expect(page.getByRole("button", { name: "个人接口" })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.getByRole("button", { name: /研究组.*默认/ }).click();
  await expect(page.locator("#model-account-name")).toHaveValue("研究组");
  await expect(page.locator("#model-base-url")).toHaveValue(accounts[0].baseUrl);
  await page.getByRole("button", { name: "个人接口" }).click();
  await expect(page.locator("#model-base-url")).toHaveValue(accounts[1].baseUrl);
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await page.locator("#model-name").click();
  await expect(page.getByText("lab/beta", { exact: true })).toBeVisible();
  await expect(page.getByText("lab/alpha", { exact: true })).toHaveCount(0);
  expect(saved).toEqual(accounts);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "保存并设为默认" }).click();
  await expect(page.getByRole("button", { name: /个人接口.*默认/ })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /个人接口.*默认/ }).click();
  await page.getByText("高级设置", { exact: false }).click();
  await expect(page.locator("#model-account-name")).toHaveValue("个人接口");
  await expect(page.locator("#model-reasoning-effort")).toHaveValue("medium");
  await expect(page.locator("#agent-model-overrides")).toHaveValue("");
});

test("a conversation can switch accounts for the same model after reload", async ({ page }) => {
  await setup(page, accounts);
  const sent = [];
  let override;
  let reasoningEffort;
  await page.route("**/be/api/codex/threads", (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    override = { model: body.model, model_provider: body.provider };
    return route.fulfill({ json: { threadId: normalThreadId } });
  });
  await page.route("**/be/api/codex/turns", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { turnId: "simulated" } });
  });
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, (route) =>
    route.fulfill({ json: { thread: { threadId: normalThreadId, reasoningEffort }, messages: [], items: [] } })
  );
  await page.route("**/be/api/codex/threads/*/metadata", (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      if ("modelOverride" in body) override = body.modelOverride;
      if ("reasoningEffort" in body) reasoningEffort = body.reasoningEffort;
    }
    return route.fulfill({ json: { modelOverride: override, reasoningEffort } });
  });
  await page.goto("/?assistantId=JW");
  const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "选择当前会话使用的模型" });
  await expect(dialog.getByRole("button", { name: /选择模型 lab\/shared/ })).toHaveCount(2);
  const slider = dialog.getByRole("slider", { name: "思考强度" });
  await expect(slider).toHaveAttribute("aria-valuetext", "低");
  const filter = dialog.getByRole("combobox", { name: "按提供方筛选" });
  await filter.selectOption({ label: "研究组" });
  await expect(dialog.getByRole("button", { name: /账号 个人/ })).toHaveCount(0);
  await expect(dialog.getByText(model, { exact: true })).toBeVisible();
  await filter.selectOption("");
  await slider.press("ArrowRight");
  await dialog.getByPlaceholder("搜索模型或账号").fill("个人");
  await expect(dialog.getByRole("button", { name: /选择模型 lab\/shared/ })).toHaveCount(1);
  await dialog.getByRole("button", { name: /lab\/shared，账号 个人/ }).click();
  await expect(trigger).toContainText("个人");
  await page.getByRole("textbox", { name: "消息", exact: true }).fill("研究太阳风的周期性");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  for (const body of sent) expect(body).toMatchObject({ model, provider: second });
  await page.reload();
  await expect(trigger).toContainText("个人");
  await trigger.click();
  await expect(slider).toHaveAttribute("aria-valuetext", "中");
  await expect(dialog.getByRole("button", { name: /lab\/shared，账号 个人/ })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: /lab\/shared，账号 研究组/ }).click();
  await expect(trigger).toContainText("研究组");
  expect(override).toEqual({ model, model_provider: primary });
  await page.getByRole("textbox", { name: "消息", exact: true }).fill("继续分析");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(reasoningEffort).toBe("medium");
  expect(sent[2]).toMatchObject({ model, provider: primary, threadId: sent[1].threadId });
});
