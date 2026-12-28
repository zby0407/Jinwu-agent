import { randomUUID } from "node:crypto";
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
  await expect(page.getByRole("button", { name: "添加账号" })).toBeVisible();
  await expect(page.locator("#model-api-key")).toHaveCount(0);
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
  await expect(section.getByText(/新会话中打开模型菜单/)).toBeVisible();
  await expect(page.getByText("系统默认", { exact: true })).toHaveCount(0);
  await expect(page.locator("#model-api-key")).toHaveCount(0);
  if (process.env.JW_CAPTURE_DIR)
    await page.screenshot({ path: `${process.env.JW_CAPTURE_DIR}/connected.png` });
  account.available = false;
  await section.getByRole("button", { name: "刷新" }).click();
  await expect(section.getByText("套餐额度暂不可用")).toBeVisible();
  await section.getByRole("button", { name: "断开连接" }).click();
  await expect(login).toBeVisible();
});

const custom = "custom-openai";
const shared = "lab/shared";
const schema = [
  { id: custom, label: "自定义 OpenAI 兼容接口", requiresApiKey: true, requiresBaseUrl: true },
  {
    id: "custom-anthropic",
    label: "自定义 Anthropic 兼容接口",
    requiresApiKey: true,
    requiresBaseUrl: true,
  },
  { id: "ollama", label: "Ollama（本机）", defaultModel: "qwen3:8b" },
  { id: "openai", label: "OpenAI", requiresApiKey: true, defaultModel: "gpt-test" },
  {
    id: "dashscope",
    label: "阿里云百炼 / DashScope（Qwen，默认）",
    requiresApiKey: true,
    defaultModel: "qwen-plus",
  },
  { id: "deepseek", label: "DeepSeek", requiresApiKey: true, defaultModel: "deepseek-chat" },
  { id: "google-genai", label: "Google Gemini", requiresApiKey: true, defaultModel: "gemini-test" },
];

async function capture(page, name) {
  if (process.env.JW_CAPTURE_DIR)
    await page.screenshot({ path: `${process.env.JW_CAPTURE_DIR}/${name}.png`, animations: "disabled" });
}

test("account overview separates saved accounts, discards drafts and switches by ID", async ({
  page,
}) => {
  const plan = await setup(page);
  plan.state = "connected";
  const primary = { id: custom, name: "研究组", baseUrl: "https://lab.example/v1", model: shared };
  const other = {
    id: `${custom}-${"a".repeat(32)}`,
    name: "太阳物理与空间天气联合研究中心个人推理接口",
    baseUrl: "https://personal.example/v1",
    model: shared,
  };
  const saves = [];
  let active = primary.id;
  await page.route("**/api/model-config/models", (route) =>
    route.fulfill({ json: { ok: true, models: [shared, "lab/large"] } })
  );
  await page.route("**/api/model-config", (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON();
      saves.push(payload);
      active = payload.account_id;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({
      json: {
        available: true,
        configured: true,
        provider: custom,
        model: shared,
        defaultAccountId: active,
        schema,
        customOpenAIAccounts: [other, primary],
        credentialProviders: [custom, "deepseek"],
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/?view=settings");
  const target = page.getByRole("region", { name: other.name });
  await expect(page.getByRole("button", { name: /研究组.*系统默认/ })).toBeVisible();
  await expect(page.getByText("已连接 · plus")).toBeVisible();
  await expect(target).toContainText("personal.example");
  await expect(page.getByText(shared, { exact: false })).toHaveCount(2);
  await expect(page.getByText("Ollama（本机）")).toHaveCount(0);
  await expect(page.locator("#model-api-key")).toHaveCount(0);
  await capture(page, "accounts");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await capture(page, "dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(target.getByRole("button", { name: "设为默认" })).toBeInViewport();
  expect(await target.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await capture(page, "narrow");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("region", { name: primary.name }).getByRole("button", { name: "编辑" }).click();
  await expect(page.locator("#model-name")).toHaveValue(shared);
  await expect(page.locator("#model-reasoning-effort")).toBeHidden();
  await expect(page.getByText(/已获取 2 个模型/)).toBeVisible();
  await capture(page, "edit");
  await page.locator("#model-account-name").fill("未保存的修改");
  await page.locator("#model-api-key").fill(randomUUID());
  await page.getByRole("button", { name: "取消", exact: true }).click();
  expect(saves).toHaveLength(0);
  await target.getByRole("button", { name: "编辑" }).click();
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await expect(page.locator("#model-base-url")).toHaveValue(other.baseUrl);
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await target.getByRole("button", { name: "设为默认" }).click();
  await expect(target.getByText("系统默认")).toBeVisible();
  expect(saves).toEqual([
    {
      provider: custom,
      account_id: other.id,
      account_name: other.name,
      model: shared,
      account_action: "apply",
    },
  ]);
});

test("service directory only opens on add and initial account waits for pending changes", async ({
  page,
}) => {
  await setup(page);
  const saves = [];
  await page.route("**/api/model-config", (route) => {
    if (route.request().method() === "POST") {
      const { api_key, ...payload } = route.request().postDataJSON();
      saves.push({ ...payload, hasKey: !!api_key });
      return route.fulfill({ json: { ok: true, pending: true } });
    }
    return route.fulfill({
      json: {
        available: true,
        configured: false,
        provider: "dashscope",
        model: "qwen-plus",
        schema,
        customOpenAIAccounts: [],
        credentialProviders: [],
      },
    });
  });
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: "添加账号" }).click();
  await expect(page.getByText("Ollama（本机）")).toBeVisible();
  await expect(page.getByText(/Qwen，默认/)).toHaveCount(0);
  await capture(page, "directory");
  await page.getByRole("button", { name: "OpenAI", exact: true }).click();
  await page.locator("#model-api-key").fill(randomUUID());
  await page.getByRole("button", { name: "返回服务列表" }).click();
  await page.getByRole("searchbox", { name: "搜索服务" }).fill("custom-openai");
  await page.getByRole("button", { name: "自定义 OpenAI 兼容接口" }).click();
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await page.locator("#model-base-url").fill("https://lab.example/v1");
  await page.locator("#model-api-key").fill(randomUUID());
  await page.locator("#model-name").fill(shared);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "保存并设为默认" }).click();
  await expect(page.getByText(/服务空闲时自动应用/)).toBeVisible();
  await expect(page.getByText("系统默认", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "重新读取配置" }).click();
  await expect(page.getByRole("button", { name: "添加账号" })).toBeVisible();
  expect(saves).toEqual([
    {
      account_id: "initial",
      account_name: "主账号",
      model: shared,
      provider: custom,
      base_url: "https://lab.example/v1",
      hasKey: true,
    },
  ]);
});

test("account overview edits the actual default and only applies a saved cloud credential explicitly", async ({
  page,
}) => {
  await setup(page);
  const saves = [];
  const status = {
    available: true,
    configured: true,
    provider: "openai",
    model: "gpt-saved",
    schema,
    customOpenAIAccounts: [],
    credentialProviders: ["deepseek", "openai"],
  };
  await page.route("**/api/model-config", (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON();
      saves.push(payload);
      status.provider = payload.provider;
      status.model = payload.model;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: status });
  });
  await page.goto("/?view=settings");
  await page.getByRole("button", { name: /OpenAI.*系统默认/ }).click();
  await expect(page.locator("#model-name")).toHaveValue("gpt-saved");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "添加账号" }).click();
  await expect(page.getByRole("button", { name: "DeepSeek", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "返回模型账号" }).click();
  await page.getByRole("region", { name: "DeepSeek" }).getByRole("button", { name: "选择模型" }).click();
  await expect(page.locator("#model-api-key")).toHaveValue("");
  await expect(page.locator("#model-name")).toHaveValue("deepseek-chat");
  expect(saves).toHaveLength(0);
  await page.getByRole("button", { name: "保存并设为默认" }).click();
  await expect(page.getByRole("button", { name: /DeepSeek.*系统默认/ })).toBeVisible();
  expect(saves).toEqual([{ provider: "deepseek", model: "deepseek-chat" }]);
});

test("ChatGPT keeps upload identity and local authorization through pending send, stop and queue", async ({ page }) => {
  const account = await setup(page, true);
  account.state = "connected";
  let reserved;
  let creation;
  const calls = [];
  let publishStart;
  const started = new Promise((resolve) => { publishStart = resolve; });
  await page.route(`**/be/api/codex/threads/${normalThreadId}/events?*`, async (route) => {
    const event = await started;
    await route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(event)}\n\n` });
  }, { times: 1 });
  await page.route("**/api/workspace/upload?*", (route) => {
    reserved = new URL(route.request().url()).searchParams.get("threadId");
    return route.fulfill({ json: { files: [{ name: "data.csv", path: "/inputs/data.csv", size: 3 }] } });
  });
  await page.route("**/be/api/codex/threads/*/metadata", (route) =>
    route.fulfill({ json: { modelOverride: { model: "gpt-test", model_provider: "chatgpt" } } })
  );
  for (const operation of ["threads", "turns", "interrupt"]) {
    await page.route(`**/be/api/codex/${operation}`, (route) => {
      const request = route.request();
      expect(request.headers()["x-jw-local"]).toBe("1");
      calls.push({ operation, ...request.postDataJSON() });
      if (operation === "threads") {
        creation = route;
        return;
      }
      const turnId = `turn-${calls.length}`;
      if (operation === "turns") publishStart({ type: "turn.started", seq: 1, turnId });
      return route.fulfill({ json: { threadId: normalThreadId, turnId } });
    });
  }
  await page.goto("/?assistantId=JW");
  await page.getByRole("button", { name: "更改当前会话的模型" }).click();
  await page.getByRole("button", { name: /选择模型 gpt-test，账号 ChatGPT/ }).click();
  await page.locator('input[type="file"][multiple]').first().setInputFiles({
    name: "data.csv", mimeType: "text/csv", buffer: Buffer.from("abc"),
  });
  await expect(page.getByText("data.csv", { exact: true })).toBeVisible();
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await input.fill("读取附件");
  await input.press("Enter");
  await expect(page.getByText("等待确认…", { exact: true })).toBeVisible();
  await expect.poll(() => calls.length).toBe(1);
  expect(reserved).toBeTruthy();
  expect(calls[0]).toMatchObject({ threadId: reserved, provider: "chatgpt", model: "gpt-test" });
  await input.fill("下一条");
  await input.press("Enter");
  await expect(page.getByTestId("queue-counter")).toBeVisible();
  await creation.fulfill({ json: { thread: { threadId: normalThreadId } } });
  await page.getByRole("button", { name: "停止生成" }).click();
  await expect.poll(() => calls.length).toBe(4);
  const turn = { operation: "turns", threadId: normalThreadId, provider: "chatgpt", model: "gpt-test" };
  expect(calls[1]).toMatchObject({
    ...turn, text: "读取附件\n\nWorkspace files uploaded for this request:\n- /inputs/data.csv",
  });
  expect(calls[2]).toMatchObject({ operation: "interrupt", threadId: normalThreadId, turnId: "turn-2" });
  expect(calls[3]).toMatchObject({ ...turn, text: "下一条" });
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

const subscriptions = [
  ["grok-sub", "Grok", "grok-4.6", "https://auth.x.ai/device"],
  ["kimi-code-sub", "Kimi Code", "k3.1-pro", "https://www.kimi.com/code/authorize"],
  ["opencode-go-sub", "OpenCode Go", "opencode-go/kimi-k3", "https://opencode.ai/console/device"],
  ["copilot-sub", "GitHub Copilot", "gpt-test", "https://github.com/login/device"],
];

test("Kimi region switch supports keyboard and pointer and only applies on login", async ({ page }) => {
  await setup(page);
  const starts = [];
  let state = "disconnected";
  await page.route("**/be/api/codex/subscriptions/kimi-code-sub", (route) => {
    const { action, region } = route.request().postDataJSON();
    if (action === "start") {
      starts.push(region);
      state = "pending";
    } else {
      expect(region).toBeUndefined();
      if (action === "cancel") state = "disconnected";
    }
    return route.fulfill({ json: { state } });
  });
  await page.goto("/?view=settings&assistantId=JW");
  const section = page.getByRole("region", { name: "Kimi Code 账号" });
  const picker = section.getByRole("radiogroup", { name: "Kimi 账号地区" });
  const domestic = picker.getByRole("radio", { name: "国内站" });
  const global = picker.getByRole("radio", { name: "国际站" });
  const login = section.getByRole("button", { name: "使用 Kimi Code 登录" });
  await expect(domestic).toBeChecked();
  await domestic.press("ArrowRight");
  await expect(global).toBeChecked();
  await expect(global).toBeFocused();
  expect(starts).toEqual([]);
  await login.click();
  await expect(picker).toBeHidden();
  await section.getByRole("button", { name: "取消登录" }).click();
  await expect(global).toBeChecked();
  await picker.getByText("国内站").click();
  await expect(domestic).toBeChecked();
  await login.click();
  await expect.poll(() => starts).toEqual(["global", "mainland-cn"]);
});

for (const [id, name, model, authUrl] of subscriptions) {
  test(`subscription login, picker and local send without API keys: ${name}`, async ({ page }) => {
    await setup(page);
    let state = "disconnected";
    await page.route("**/be/api/codex/subscriptions/*", (route) => {
      const request = route.request();
      expect(request.headers()["x-jw-local"]).toBe("1");
      if (!request.url().endsWith("/" + id)) return route.fulfill({ json: { state: "disconnected" } });
      const body = request.postDataJSON();
      expect(body.apiKey).toBeUndefined();
      if (body.action === "start") state = "pending";
      if (["cancel", "logout"].includes(body.action)) state = "disconnected";
      return route.fulfill({ json: state === "pending" && body.action === "status"
        ? { state, userCode: "ABCD-1234", authUrl }
        : { state, models: state === "connected" ? [model] : [] } });
    });
    const sent = [];
    for (const operation of ["threads", "turns"]) {
      await page.route(`**/be/api/codex/${operation}`, (route) => {
        expect(route.request().headers()["x-jw-local"]).toBe("1");
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { threadId: normalThreadId, turnId: "test" } });
      });
    }
    await page.route("**/be/api/codex/threads/*/metadata", (route) =>
      route.fulfill({ json: { modelOverride: { model, model_provider: id } } })
    );
    await page.goto("/?view=settings");
    const section = page.getByRole("region", { name: name + " 账号", exact: true });
    const login = section.getByRole("button", { name: "使用 " + name + " 登录" });
    await login.click();
    await section.getByRole("button", { name: "取消登录" }).click();
    await login.click();
    await expect(section.getByText("ABCD-1234")).toBeVisible();
    await expect(section.getByRole("button", { name: "重新打开授权页" })).toBeVisible();
    state = "connected";
    await expect(section.getByText("已连接")).toBeVisible();
    await expect(section.getByText("ABCD-1234")).toHaveCount(0);
    await page.goto("/?assistantId=JW");
    const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
    await trigger.click();
    await page.getByRole("button", { name: `选择模型 ${model}，账号 ${name}` }).click();
    await expect(trigger).toContainText(name);
    await page.getByRole("textbox", { name: "消息", exact: true }).fill("仅回复 OK");
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
    await expect.poll(() => sent.length).toBe(2);
    for (const body of sent) expect(body).toMatchObject({ model, provider: id });
    await page.goto("/?view=settings");
    await section.getByRole("button", { name: "断开连接" }).click();
    await expect(login).toBeVisible();
  });
}
