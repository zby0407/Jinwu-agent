import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const config = { deploymentUrl: "**/be", assistantId: "JW" };

function updateService(kind) {
  return {
    kind,
    is_running: false,
    running: null,
    last_run: {
      run_id: `${kind}-run-1`,
      kind,
      trigger: "automatic",
      started_at: "2026-11-27T03:00:00+00:00",
      finished_at: "2026-11-27T03:02:00+00:00",
      status: "ok",
      summary: {
        message: "更新完成",
        total_items: 1,
        updated_count: kind === "data" ? 1 : 0,
        unchanged_count: 0,
        failed_count: 0,
        skipped_count: 0,
        result_count: kind === "literature" ? 4 : 0,
        new_source_count: kind === "literature" ? 2 : 0,
        new_family_count: kind === "literature" ? 1 : 0,
      },
      items: [],
    },
    history: [],
    auto_update: {
      enabled: true,
      scheduler_enabled: true,
      frequency: "daily",
      hour_utc: 3,
      due_now: false,
      next_due_at: "2026-11-28T03:00:00+00:00",
    },
  };
}

function updateCenterPayload() {
  return {
    status: "ok",
    schema_version: "jw-update-center-v1",
    generated_at: "2026-11-27T04:00:00+00:00",
    data: updateService("data"),
    literature: updateService("literature"),
  };
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/jw-config", route => route.fulfill({ json: { desktopManaged: false } }));
  await page.route("**/api/projects", route => route.fulfill({
    json: {
      projects: [
        { id: "default", name: "default", description: "", createdAt: "2026-01-01T00:00:00Z", runs: 0, isDefault: true },
      ],
    },
  }));
  await page.route(`${config.deploymentUrl}/**`, route => route.abort());
  await page.addInitScript((value) => localStorage.setItem("jw-config", JSON.stringify(value)), config);
});

const settingsSections = ["模型管理", "子 Agent", "项目管理", "连接", "技能", "金乌记忆", "定时任务", "用量统计"];

async function openSettings(page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("menuitem", { name: "设置", exact: true }).click();
  return page.getByRole("navigation", { name: "设置分类" });
}

// Kubai animates the SVG paths directly, outside the CSS animations API.
async function iconMoves(icon) {
  return icon.evaluate(async svg => {
    const start = svg.innerHTML;
    for (let frame = 0; frame < 6; frame++) {
      await new Promise(requestAnimationFrame);
      if (svg.innerHTML !== start) return true;
    }
    return false;
  });
}

test("Kubai icons play only on control activation and can replay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?view=chat");
  const nav = page.getByRole("navigation", { name: "平台导航" });
  const assistant = nav.getByRole("button", { name: "金乌科研助手" });
  const icon = assistant.locator("svg.kubai-icon[data-variant]");
  await icon.hover();
  expect(await iconMoves(icon)).toBe(false);
  await page.mouse.move(0, 0);
  await nav.getByRole("button", { name: "工作台" }).press("Tab");
  await expect(assistant).toBeFocused();
  expect(await iconMoves(icon)).toBe(false);

  await assistant.click({ position: { x: 6, y: 12 } });
  expect(await iconMoves(icon)).toBe(true);
  await expect.poll(() => iconMoves(icon)).toBe(false);
  await icon.click();
  expect(await iconMoves(icon)).toBe(true);
  await expect.poll(() => iconMoves(icon)).toBe(false);
  await assistant.press("Enter");
  expect(await iconMoves(icon)).toBe(true);
});

test("Kubai icons respect reduced motion on click", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?view=chat");
  const assistant = page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "金乌科研助手" });
  const icon = assistant.locator("svg.kubai-icon[data-variant]");
  await icon.click();
  expect(await iconMoves(icon)).toBe(false);
});

test("workbench navigation preserves research entry points", async ({ page }) => {
  await page.goto("/?view=home");
  await expect(page.getByRole("heading", { name: "科研工作台" })).toBeVisible();
  await expect(page.getByRole("link", { name: /观测与运行状态/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "科研能力" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "研究资源" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "今日太阳" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "会话记录" })).toBeVisible();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "观测设施" }).click();
  await expect(page.getByRole("heading", { name: "观测设施" })).toBeVisible();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "工作台" }).click();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "太阳活动" }).click();
  await expect(page).toHaveURL(/view=solar/);
  await expect(page.getByRole("heading", { name: "太阳活动监测", level: 2 })).toBeVisible();
  const overviewTab = page.getByRole("tab", { name: "多波段总览" });
  const forecastTab = page.getByRole("tab", { name: "耀斑预报" });
  await expect(overviewTab).toHaveAttribute("aria-selected", "true");
  await forecastTab.click();
  await expect(forecastTab).toHaveAttribute("aria-selected", "true");
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "工作台" }).click();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "太阳活动" }).click();
  await expect(overviewTab).toHaveAttribute("aria-selected", "true");
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "观测设施" }).click();
  await expect(page.getByRole("heading", { name: "观测设施" })).toBeVisible();
  await expect(page.getByText("仪器实时遥测与设施控制尚未接入。")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "科研工作流" })).toHaveCount(0);
  const settings = await openSettings(page);
  await settings.getByRole("button", { name: "定时任务" }).click();
  await expect(page).toHaveURL(/view=schedule/);
  await expect(page.getByRole("heading", { name: "定时任务", level: 1 })).toBeVisible();
  await page.goto("/?view=workflow");
  await expect(page).toHaveURL(/view=workflow/);
  await expect(settings.getByRole("button", { name: "定时任务" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "定时任务", level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "金乌科研助手" }).click();
  await expect(page).not.toHaveURL(/view=(workflow|schedule)/);
  await expect(page.getByRole("complementary", { name: "研究会话" })).toContainText("后端未连接");
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "知识库" }).click();
  await expect(page).toHaveURL(/view=wiki/);
  await expect(page.getByRole("complementary", { name: "研究会话" })).toBeHidden();
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "工作台" }).click();
  await page.getByRole("button", { name: "新建研究任务" }).click();
  await expect(page).not.toHaveURL(/view=home/);
});

test("workbench filters real session rows and opens the chosen conversation", async ({ page }) => {
  const firstId = "00000000-0000-4000-8000-000000000081";
  const secondId = "00000000-0000-4000-8000-000000000082";
  const updated = "2026-12-02T13:00:00Z";
  await page.route(`${config.deploymentUrl}/api/runtime-status`, route =>
    route.fulfill({ json: { backendReady: true, canSend: true, agentRuntime: "deepagents" } }));
  await page.route(`${config.deploymentUrl}/info`, route => route.fulfill({ json: { version: "test" } }));
  await page.route(`${config.deploymentUrl}/threads/search`, route => route.fulfill({ json: [
    { thread_id: firstId, updated_at: updated, status: "busy", metadata: { title: "耀斑预测实验", graph_id: "JW" } },
    { thread_id: secondId, updated_at: updated, status: "idle", metadata: { title: "调研太阳风论文", graph_id: "JW" } },
  ] }));

  await page.goto("/?view=home");
  const workbench = page.getByRole("main", { name: "科研工作台" });
  const recent = workbench.getByRole("region", { name: "会话记录" });
  await expect(workbench.getByRole("button", { name: "登录", exact: true })).toHaveCount(0);
  await expect(workbench.getByRole("button", { name: "新建研究任务" })).toBeVisible();
  const status = page.getByRole("button", { name: "已连接", exact: true });
  await expect(status).toBeVisible();
  await expect(page.getByRole("navigation", { name: "平台导航" })).not.toContainText("已连接");

  const experiment = recent.getByRole("button", { name: /耀斑预测实验/ });
  const survey = recent.getByRole("button", { name: /调研太阳风论文/ });
  await expect(experiment).toContainText("运行中");
  await expect(experiment.locator("time")).toHaveAttribute("datetime", new Date(updated).toISOString());
  await expect(survey).toBeVisible();
  await recent.getByRole("combobox", { name: "筛选会话状态" }).selectOption("运行中");
  await expect(survey).toHaveCount(0);
  await recent.getByRole("textbox", { name: "搜索会话记录" }).fill("太阳风");
  await expect(recent.getByRole("status")).toHaveText("没有匹配的研究");
  await recent.getByRole("combobox", { name: "筛选会话状态" }).selectOption("");
  await survey.click();
  await expect(page).toHaveURL(new RegExp(`threadId=${secondId}`));
  await expect(status.locator(".platform-health-label")).toHaveCSS("max-width", "0px");
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "工作台" }).click();
  await expect(status.locator(".platform-health-label")).not.toHaveCSS("max-width", "0px");
});

test("workbench empty state opens a draft without submitting a research task", async ({ page }) => {
  let submitted = false;
  await page.route(`${config.deploymentUrl}/api/runtime-status`, route =>
    route.fulfill({ json: { backendReady: true, canSend: true, agentRuntime: "deepagents" } }));
  await page.route(`${config.deploymentUrl}/threads/search`, route => route.fulfill({ json: [] }));
  await page.route(`${config.deploymentUrl}/threads`, route => {
    if (route.request().method() === "POST") submitted = true;
    return route.abort();
  });
  await page.goto("/?view=home");
  await expect(page.getByRole("region", { name: "会话记录" }).getByRole("status")).toHaveText("暂无研究会话");
  await page.getByRole("button", { name: "预测 24h 内耀斑" }).click();
  await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("请给出未来 24 小时的太阳耀斑预报报告。");
  expect(submitted).toBe(false);
});

test("settings groups sections and preserves their addresses on refresh", async ({ page }) => {
  test.slow();
  await page.goto("/?view=home");
  const navigation = page.getByRole("navigation", { name: "平台导航" });
  await expect(navigation).toHaveAttribute("data-compact", "false");
  for (const name of ["太阳活动", "知识库"]) {
    const destination = navigation.getByRole("button", { name, exact: true });
    await destination.click();
    await expect(navigation).toHaveAttribute("data-compact", "true");
    await expect(destination).toHaveAttribute("aria-current", "page");
  }
  await navigation.getByRole("button", { name: "工作台" }).click();
  await expect(navigation).toHaveAttribute("data-compact", "false");
  for (const name of settingsSections) {
    await expect(navigation.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(navigation.getByText("协同与工具")).toHaveCount(0);

  const settings = await openSettings(page);
  await expect(navigation).toHaveAttribute("data-compact", "true");
  await expect(settings.getByRole("button")).toHaveText(settingsSections);
  await expect(settings.getByRole("button", { name: "模型管理" })).toHaveAttribute("aria-current", "page");
  const views = ["models", "subagents", "projects", "tools", "skills", "memory", "schedule", "usage"];
  const content = [
    page.getByRole("tab", { name: "模型与 API" }),
    page.getByRole("heading", { name: "子 Agent", exact: true }),
    page.getByRole("heading", { name: "项目管理" }),
    page.getByRole("main", { name: "连接" }),
    page.getByRole("heading", { name: "JW Skills" }),
    page.getByRole("heading", { name: "金乌记忆" }),
    page.getByRole("heading", { name: "定时任务" }),
    page.getByRole("heading", { name: "用量统计" }),
  ];
  for (const [index, name] of settingsSections.entries()) {
    const section = settings.getByRole("button", { name, exact: true });
    await section.click();
    await expect(page).toHaveURL(new RegExp(`view=${views[index]}`));
    await expect(section).toHaveAttribute("aria-current", "page");
    await expect(content[index]).toBeVisible();
    await page.reload();
    await expect(section).toHaveAttribute("aria-current", "page");
    await expect(content[index]).toBeVisible();
  }
});

test("gateway avatar menu retains account details and logout", async ({ page }) => {
  await page.route("**/auth/me", route => route.fulfill({ json: { authenticated: true, name: "研究员", email: "member@example.test" } }));
  await page.route("**/auth/logout", route => route.fulfill({ body: "signed out" }));
  await page.goto("/?view=home");

  const avatar = page.getByRole("button", { name: "研究员的账号菜单" });
  await avatar.focus();
  await avatar.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByText("member@example.test")).toBeVisible();
  await menu.getByRole("menuitem", { name: "设置" }).click();
  await expect(page.getByRole("tab", { name: "模型与 API" })).toBeVisible();
  await avatar.click();
  await menu.getByRole("menuitem", { name: "退出登录" }).click();
  await expect(page).toHaveURL(/\/auth\/logout$/);
});

test("mobile navigation opens settings and uses a compact category selector", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/auth/me", route => route.fulfill({ json: { authenticated: true, name: "本地研究员", devMode: true } }));
  await page.goto("/?view=home");
  await page.getByRole("button", { name: "打开平台导航" }).click();
  const drawer = page.getByRole("dialog", { name: "平台导航" });
  const navigation = drawer.getByRole("navigation", { name: "平台导航" });
  for (const name of settingsSections) {
    await expect(navigation.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await drawer.getByRole("button", { name: "本地研究员的账号菜单" }).click();
  const menu = drawer.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "退出登录" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "设置", exact: true }).click();
  await expect(drawer).toBeHidden();

  const categories = page.getByRole("combobox", { name: "设置分类" });
  await expect(categories).toBeVisible();
  await expect(categories).toHaveValue("models");
  await expect(page.getByRole("navigation", { name: "设置分类" })).toBeHidden();
  await categories.selectOption("schedule");
  await expect(page.getByRole("heading", { name: "定时任务" })).toBeVisible();
});

test("memory detail links open in the matching settings section", async ({ page }) => {
  await page.goto("/?view=memory&memoryObs=observation-1");
  await expect(page.getByRole("navigation", { name: "设置分类" }).getByRole("button", { name: "金乌记忆" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("tab", { name: "记忆图谱" })).toHaveAttribute("aria-selected", "true");
  await page.goto("/?view=memory&memoryExec=execution-1");
  await expect(page.getByRole("tab", { name: "历史记录" })).toHaveAttribute("aria-selected", "true");
});

test("chat activity opens the matching settings sections", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /最近 7 天/ }).click();
  await page.getByRole("button", { name: /打开金乌记忆图谱/ }).click();
  const settings = page.getByRole("navigation", { name: "设置分类" });
  await expect(settings.getByRole("button", { name: "金乌记忆" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("tab", { name: "记忆图谱" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "金乌科研助手" }).click();
  await page.getByRole("button", { name: /最近 7 天/ }).click();
  await page.getByRole("button", { name: /打开定时任务/ }).click();
  await expect(settings.getByRole("button", { name: "定时任务" })).toHaveAttribute("aria-current", "page");
});

test("connections keeps only external tool services", async ({ page }) => {
  await page.goto("/?view=tools");
  const content = page.getByRole("main", { name: "连接" });
  await expect(content.getByRole("heading", { name: "MCP 工具", exact: true })).toBeVisible();
  await expect(content.getByRole("tab", { name: "数据源" })).toHaveCount(0);
  await expect(content.getByRole("tab", { name: "文献源" })).toHaveCount(0);
  await expect(content.getByText("观测数据请前往数据中心，文献订阅已归入知识库。")).toBeVisible();
});

test("model management hides agent collaboration and consolidates system settings", async ({ page }) => {
  await page.route("**/api/model-config/models", route => route.fulfill({
    json: { ok: true, provider: "ollama", models: ["qwen3:8b", "llama3.2:3b"] },
  }));
  const saves = [];
  await page.route("**/api/model-config", route => {
    if (route.request().method() === "POST") saves.push(route.request().postDataJSON());
    return route.fulfill({
    json: {
      ok: true,
      available: true,
      configured: true,
      provider: "dashscope",
      model: "qwen3.7-plus",
      hasCredential: true,
      credentialProviders: ["dashscope"],
      configPath: "/tmp/jw/config.yaml",
      schema: [
        { id: "dashscope", label: "阿里云百炼 / DashScope（Qwen，默认）", defaultModel: "qwen3.7-plus", requiresApiKey: true, requiresBaseUrl: false, placeholder: "sk-..." },
        { id: "custom-openai", label: "自定义 OpenAI 兼容接口", defaultModel: "qwen3.7-plus", requiresApiKey: true, requiresBaseUrl: true, placeholder: "sk-..." },
        { id: "ollama", label: "Ollama（本机）", defaultModel: "qwen3:8b", requiresApiKey: false, requiresBaseUrl: false },
      ],
    },
    });
  });
  await page.route(`${config.deploymentUrl}/api/data-sources`, route => route.fulfill({ json: { status: "ok", sources: [] } }));
  await page.route(`${config.deploymentUrl}/api/kb/literature/feeds`, route => route.fulfill({ json: { status: "ok", schema_version: "literature-feed-catalog-v1", total_sources: 0, feeds: [] } }));
  const interfaceGroup = { id: "pdf", label: "PDF 表格识别", description: "文档表格提取配置" };
  const interfaceItems = [
    { group: "pdf", field: "pdf_provider", label: "表格识别服务", env: "JW_PDF_CLOUD_PROVIDER", kind: "provider", hint: "选择现有服务", options: ["", "generic"], configured: false, source: "", masked: "", value: "", env_override: false },
  ];
  await page.route(`${config.deploymentUrl}/api/scientific-data/interfaces`, route => route.fulfill({ json: { status: "ok", groups: [interfaceGroup], items: interfaceItems } }));

  await page.goto("/?view=home&inspector=1&inspectorTab=agents");
  await expect(page.getByRole("heading", { name: "科研工作台" })).toBeVisible();
  await expect(page.getByRole("button", { name: "智能体协同" })).toHaveCount(0);

  const settings = await openSettings(page);
  await expect(page).toHaveURL(/view=settings/);
  await expect(page.getByRole("tab", { name: "模型与 API" })).toBeVisible();
  await expect(page.getByRole("button", { name: "连接设置" })).toHaveCount(0);
  await page.getByRole("button", { name: "添加账号" }).click();
  await expect(page.getByText("自定义 OpenAI 兼容接口")).toBeVisible();
  await page.getByRole("button", { name: /Ollama（本机）/ }).click();
  await expect(page.getByText("连接本机或局域网内的 Ollama 服务")).toBeVisible();
  await expect(page.getByLabel(/Base URL/)).toHaveAttribute("placeholder", "http://127.0.0.1:11434");
  await expect(page.getByText(/无需云端 API Key/)).toBeVisible();
  const modelInput = page.getByLabel("模型", { exact: true });
  await modelInput.click();
  const modelOptions = page.getByRole("listbox");
  await expect(modelOptions).toBeVisible();
  await expect(page.getByRole("option", { name: "qwen3:8b" })).toBeVisible();
  await expect(page.getByRole("option", { name: "llama3.2:3b" })).toBeVisible();
  const inputBox = await modelInput.boundingBox();
  const optionsBox = await modelOptions.boundingBox();
  expect(inputBox).not.toBeNull();
  expect(optionsBox).not.toBeNull();
  expect(Math.abs(optionsBox.x - inputBox.x)).toBeLessThan(2);
  expect(Math.abs(optionsBox.width - inputBox.width)).toBeLessThan(2);
  expect(optionsBox.y).toBeGreaterThan(inputBox.y);
  await page.getByRole("option", { name: "llama3.2:3b" }).click();
  await expect(modelInput).toHaveValue("llama3.2:3b");
  await expect(modelOptions).toBeHidden();
  await page.getByLabel(/Base URL/).fill("http://192.168.1.10:11434");
  await page.getByRole("button", { name: "保存并设为默认" }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({
    provider: "ollama",
    model: "llama3.2:3b",
    base_url: "http://192.168.1.10:11434",
  });

  await expect(page.getByRole("tab", { name: "数据源" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "文献源" })).toHaveCount(0);
  await page.getByRole("tab", { name: "识别 API" }).click();
  await expect(page.getByRole("heading", { name: "识别 API", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /PDF 表格识别/ }).click();
  await expect(page.getByLabel("表格识别服务")).toBeVisible();
  await page.getByRole("tab", { name: "会话偏好" }).click();
  await expect(page.getByLabel("默认折叠 Agent 操作")).toBeVisible();
  await expect(page.getByTestId("research-mode")).toBeVisible();
  await expect(page.getByTestId("research-mode").getByRole("button", { name: "自由探索" })).toHaveAttribute("aria-pressed", "true");

  await settings.getByRole("button", { name: "连接" }).click();
  await expect(page).toHaveURL(/view=tools/);
  await expect(page.getByRole("heading", { name: "MCP 工具", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "数据源" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "文献源" })).toHaveCount(0);
});

test("model management recognition API settings keep edits scoped and save existing payload", async ({ page }) => {
  const updates = [];
  const group = { id: "pdf", label: "PDF 表格识别", description: "文档表格提取配置" };
  const items = [
    { group: "pdf", field: "pdf_provider", label: "表格识别服务", env: "JW_PDF_CLOUD_PROVIDER", kind: "provider", hint: "选择现有服务", options: ["", "generic"], configured: false, source: "", masked: "", value: "", env_override: false },
    { group: "pdf", field: "pdf_key", label: "服务密钥", env: "JW_PDF_KEY", kind: "key", hint: "只会提交到后端", options: [], configured: false, source: "", masked: "", value: "", env_override: false },
  ];
  await page.route(`${config.deploymentUrl}/api/scientific-data/interfaces`, async route => {
    if (route.request().method() === "PUT") {
      updates.push(route.request().postDataJSON());
      await route.fulfill({ json: { status: "ok", groups: [group], items, note: "已保存" } });
    } else await route.fulfill({ json: { status: "ok", groups: [group], items } });
  });
  await page.goto("/?view=models");
  await expect(page.getByRole("tab", { name: "模型与 API" })).toBeVisible();
  await expect(page.getByLabel("表格识别服务")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /PDF 表格识别/ })).toHaveCount(0);
  await page.getByRole("tab", { name: "识别 API" }).click();
  await expect(page.getByRole("heading", { name: "识别 API", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /PDF 表格识别/ }).click();
  await page.getByLabel("表格识别服务").selectOption("generic");
  await expect(page.getByText("1 项修改未保存")).toBeVisible();
  await page.getByRole("button", { name: "保存修改" }).click();
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0]).toEqual({ settings: { pdf_provider: "generic" } });
  await expect(page.getByRole("button", { name: "保存修改" })).toHaveCount(0);
  await page.getByRole("button", { name: "返回接口目录" }).click();
  await expect(page.getByLabel("表格识别服务")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "识别 API", exact: true })).toBeVisible();
});

test("data center lists built-in sources and opens preview and query panels", async ({ page }) => {
  const localSource = {
    id: "silso-monthly-total-v2",
    relative: "solar_cycle/silso/monthly_total_v2/SN_m_tot_V2.0.txt",
    title_zh: "SILSO 月度总黑子数 V2.0",
    provider: "SILSO / Royal Observatory of Belgium",
    authority_url: "https://www.sidc.be/SILSO/DATA/SN_m_tot_V2.0.txt",
    category: "solar",
    query_mode: "local_dataset",
    description: "官方太阳活动观测数据集。",
    enabled: true,
    registration: {
      registered_at: "2026-11-01T00:00:00Z",
      retrieved_at: "2026-11-01T00:00:00Z",
      data_path: "solar_cycle/silso/monthly_total_v2/SN_m_tot_V2.0.txt",
      bytes: 2048,
      project: "default",
      coverage_start: "1749-01",
      coverage_end: "2026-10",
      row_count: 3334,
    },
  };
  const onlineSource = {
    id: "noaa-goes-xrs",
    relative: "",
    title_zh: "NOAA GOES XRS 近一天",
    provider: "NOAA Space Weather Prediction Center",
    authority_url: "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json",
    docs_url: "https://www.swpc.noaa.gov/products/goes-x-ray-flux",
    category: "solar",
    query_mode: "goes",
    default_query: "",
    description: "GOES 软 X 射线观测的近一天时间序列。",
    enabled: true,
    registration: null,
  };
  await page.route(`${config.deploymentUrl}/api/data-sources`, route => route.fulfill({ json: { status: "ok", sources: [localSource, onlineSource] } }));
  await page.route(`${config.deploymentUrl}/api/data-sources/silso-monthly-total-v2/preview`, route => route.fulfill({ json: {
    status: "ok",
    preview: {
      dataset_id: localSource.id,
      file: "SN_m_tot_V2.0.txt",
      registered: true,
      columns: [
        { name: "year", numeric: true, missing: 0 },
        { name: "month", numeric: true, missing: 0 },
        { name: "sunspot_number", numeric: true, missing: 0 },
      ],
      stats: [],
      row_count: 2,
      head_rows: [[1749, 1, 96.7], [1749, 2, 104.3]],
      tail_rows: [],
      omitted_rows: 0,
      series: [],
    },
  } }));
  await page.route(`${config.deploymentUrl}/api/data-sources/noaa-goes-xrs/query`, route => route.fulfill({ json: {
    status: "ok",
    source_id: onlineSource.id,
    query: "",
    columns: ["time_tag", "flux"],
    rows: [{ time_tag: "2026-11-27 00:00Z", flux: 0.0000012 }],
    row_count: 1,
    truncated: false,
    fetched_at: "2026-11-27T00:00:00Z",
    source_url: onlineSource.authority_url,
  } }));
  await page.route(`${config.deploymentUrl}/api/data-sources/silso-monthly-total-v2/preview?page=*`, route => {
    const params = new URL(route.request().url()).searchParams;
    const page = Number(params.get("page"));
    const query = (params.get("q") ?? "").toLocaleLowerCase();
    const sortBy = params.get("sort_by");
    const direction = params.get("sort_direction");
    let rows = Array.from({ length: 405 }, (_, index) => [1749, 1, index + 1]);
    if (query) rows = rows.filter(row => row.some(cell => String(cell).toLocaleLowerCase().includes(query)));
    if (sortBy === "sunspot_number") rows.sort((left, right) => (left[2] - right[2]) * (direction === "desc" ? -1 : 1));
    const offset = (page - 1) * 200;
    return route.fulfill({ json: {
      status: "ok",
      page: {
        columns: ["year", "month", "sunspot_number"],
        rows: rows.slice(offset, offset + 200),
        row_count: rows.length,
        total_row_count: 405,
        page,
        page_size: 200,
      },
    } });
  });
  await page.route(`${config.deploymentUrl}/api/data-sources/silso-monthly-total-v2/download`, route => route.fulfill({
    contentType: "text/csv",
    body: ["year,month,sunspot_number", ...Array.from({ length: 405 }, (_, index) => `1749,1,${index + 1}`)].join("\n"),
  }));
  let dataSourceUpdate = null;
  await page.route(`${config.deploymentUrl}/api/data-sources/silso-monthly-total-v2`, route => {
    dataSourceUpdate = route.request().postDataJSON();
    return route.fulfill({ json: { id: localSource.id, enabled: dataSourceUpdate.enabled } });
  });
  let literatureFeedRequests = 0;
  await page.route(`${config.deploymentUrl}/api/kb/literature/feeds`, route => {
    literatureFeedRequests += 1;
    return route.fulfill({ json: { status: "ok", schema_version: "literature-feed-catalog-v1", total_sources: 0, feeds: [] } });
  });
  let dataRefreshRequest = null;
  await page.route(`${config.deploymentUrl}/api/update-center/status`, route => route.fulfill({ json: updateCenterPayload() }));
  await page.route(`${config.deploymentUrl}/api/update-center/data/refresh`, route => {
    dataRefreshRequest = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { status: "ok", outcome: "started", update: updateService("data") } });
  });

  await page.goto("/?view=data");
  await expect(page.getByLabel("数据源统计")).toBeVisible();
  await expect(page.getByRole("table", { name: "数据源目录" })).toBeVisible();
  await expect(page.getByRole("button", { name: "配置", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /PDF 表格识别/ })).toHaveCount(0);
  await expect(page.getByText("2 个数据源")).toBeVisible();
  await page.getByText("更新状态", { exact: true }).click();
  await expect(page.getByLabel("内置数据更新状态")).toContainText("每天 03:00 UTC 自动检查");
  await page.getByRole("button", { name: "立即更新数据" }).click();
  expect(dataRefreshRequest).toEqual({ dataset_ids: [] });
  await expect(page.getByRole("button", { name: /SILSO 月度总黑子数/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /NOAA GOES XRS/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^文献订阅/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /太阳活动周预测与前兆/ })).toHaveCount(0);
  expect(literatureFeedRequests).toBe(0);

  const toolbar = page.locator(".dc-command");
  const directory = page.getByRole("table", { name: "数据源目录" });
  await directory.getByRole("button", { name: "按记录数排序" }).click();
  await expect(directory.getByRole("columnheader", { name: "按记录数排序" })).toHaveAttribute("aria-sort", "ascending");
  await page.getByLabel("搜索数据源").fill("NOAA");
  await expect(page.getByRole("button", { name: /SILSO 月度总黑子数/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /NOAA GOES XRS/ })).toBeVisible();
  await page.getByLabel("搜索数据源").fill("");
  await expect(page.getByRole("main", { name: "数据中心" })).toHaveCSS("scrollbar-gutter", "stable");
  const allBounds = await toolbar.boundingBox();
  await page.getByRole("button", { name: /^太阳观测数据集/ }).click();
  expect(await toolbar.boundingBox()).toEqual(allBounds);
  await page.getByRole("button", { name: /SILSO 月度总黑子数/ }).click();
  await expect(page.getByRole("heading", { name: "SILSO 月度总黑子数 V2.0" })).toBeVisible();
  const enableSwitch = page.getByRole("switch", { name: "启用 SILSO 月度总黑子数 V2.0" });
  await expect(enableSwitch).toHaveAttribute("aria-checked", "true");
  await enableSwitch.click();
  expect(dataSourceUpdate).toEqual({ enabled: false });
  await expect(enableSwitch).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("覆盖范围")).toBeVisible();
  const downloadButton = page.getByRole("button", { name: "下载 CSV", exact: true });
  const authority = page.getByRole("link", { name: "权威来源" });
  expect((await downloadButton.boundingBox()).x).toBeLessThan((await authority.boundingBox()).x);
  const downloadPromise = page.waitForEvent("download");
  await downloadButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("silso-monthly-total-v2.csv");
  const records = (await readFile(await download.path(), "utf8")).split("\n");
  expect(records).toHaveLength(406);
  expect(records.at(-1)).toBe("1749,1,405");
  const fullTable = page.getByRole("table", { name: "本地完整数据" });
  await expect(fullTable.locator("tbody tr")).toHaveCount(200);
  const recordSummaryHeight = await page.locator(".dc-record-heading").evaluate(element => {
    const metadata = element.nextElementSibling;
    return element.getBoundingClientRect().height + metadata.getBoundingClientRect().height;
  });
  expect(recordSummaryHeight).toBeLessThanOrEqual(122);
  const rowNumberWidth = await page.locator(".dc-row-number-heading").evaluate(element => element.getBoundingClientRect().width);
  expect(rowNumberWidth).toBeLessThanOrEqual(72);
  const desktopViewport = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize(desktopViewport);
  await expect(page.getByRole("button", { name: "上一页" })).toBeDisabled();
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(fullTable.getByRole("rowheader", { name: "201", exact: true })).toBeAttached();
  await expect(fullTable.locator("tbody tr")).toHaveCount(200);
  await page.getByRole("button", { name: "末页" }).click();
  await expect(fullTable.locator("tbody tr")).toHaveCount(5);
  await expect(fullTable.getByRole("rowheader", { name: "405", exact: true })).toBeAttached();
  await expect(page.getByRole("button", { name: "下一页" })).toBeDisabled();
  await page.getByRole("button", { name: "首页" }).click();
  await expect(fullTable.getByRole("rowheader", { name: "1", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "按 sunspot_number 排序" }).click();
  await expect(fullTable.locator("tbody tr").first().getByRole("cell").nth(2)).toHaveText("1");
  await page.getByRole("button", { name: "按 sunspot_number 排序" }).click();
  await expect(fullTable.getByRole("cell", { name: "405", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "下一页" }).click();
  await expect(fullTable.getByRole("cell", { name: "205", exact: true })).toBeVisible();
  await page.getByLabel("搜索观测记录").fill("405");
  await expect(fullTable.locator("tbody tr")).toHaveCount(1);
  await expect(fullTable.getByRole("cell", { name: "405", exact: true })).toBeVisible();
  await expect(page.getByText("1 条匹配", { exact: false })).toBeVisible();
  await page.getByLabel("搜索观测记录").fill("");
  await page.getByRole("button", { name: "返回数据源目录" }).click();
  await page.getByRole("button", { name: /^全部/ }).click();

  await page.getByRole("button", { name: /NOAA GOES XRS/ }).click();
  await expect(page.getByRole("heading", { name: "NOAA GOES XRS 近一天" })).toBeVisible();
  await page.getByRole("button", { name: "查询" }).click();
  await expect(page.getByRole("table", { name: "在线查询结果" }).getByRole("cell", { name: "2026-11-27 00:00Z" })).toBeVisible();
  await page.getByRole("button", { name: "返回数据源目录" }).click();
});


test("data center keeps the working set across queries and narrow layouts", async ({ page }) => {
  const source = {
    id: "archive-tap",
    title_zh: "模拟星表",
    provider: "Test Observatory",
    authority_url: "https://example.invalid/tap",
    category: "astronomy",
    query_mode: "tap",
    default_query: "SELECT TOP 10 ra, dec FROM stars",
    enabled: true,
    registration: null,
  };
  await page.route(`${config.deploymentUrl}/api/data-sources`, route => route.fulfill({ json: {
    status: "ok",
    sources: [source, { ...source, id: "archive-old", title_zh: "旧星表", enabled: false }],
  } }));
  await page.route(`${config.deploymentUrl}/api/update-center/status`, route => route.fulfill({ json: updateCenterPayload() }));
  await page.route(`${config.deploymentUrl}/api/data-sources/archive-tap/query`, route => route.fulfill({ json: {
    status: "ok",
    source_id: source.id,
    query: route.request().postDataJSON().query,
    columns: ["ra", "dec"],
    rows: [{ ra: 10.5, dec: null }],
    row_count: 1,
    truncated: true,
    fetched_at: "2026-11-27T00:00:00Z",
    source_url: source.authority_url,
  } }));
  await page.goto("/?view=data");
  const center = page.getByRole("main", { name: "数据中心" });
  const directory = center.getByRole("table", { name: "数据源目录" });
  await center.getByRole("button", { name: /^在线观测/ }).click();
  await center.getByLabel("搜索数据源").fill("星表");
  await center.getByLabel("按状态筛选").selectOption("在线可用");
  await expect(directory.locator("tbody tr")).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await center.getByLabel("目录排序").selectOption("provider");
  await center.getByRole("button", { name: "升序" }).click();
  const entry = directory.getByRole("button", { name: /模拟星表/ });
  await entry.click();
  await center.getByRole("button", { name: "查询", exact: true }).click();
  await expect(center.getByText(/已截断/)).toBeVisible();
  await center.getByLabel(/只读 ADQL 查询/).fill("SELECT TOP 1 ra FROM stars");
  await expect(center.getByText(/条件已修改/)).toBeVisible();
  await center.getByRole("button", { name: "恢复默认" }).click();
  await expect(center.getByLabel(/只读 ADQL 查询/)).toHaveValue(source.default_query);
  await expect(center.getByText(/条件已修改/)).toHaveCount(0);
  await center.getByRole("button", { name: "返回数据源目录" }).click();
  await expect(entry).toBeFocused();
  await expect(center.getByLabel("搜索数据源")).toHaveValue("星表");
  await expect(center.getByLabel("按状态筛选")).toHaveValue("在线可用");
  await expect(center.getByLabel("目录排序")).toHaveValue("provider");
  await expect(center.getByRole("button", { name: "降序" })).toBeVisible();
  await expect(center.getByRole("button", { name: /^在线观测/ })).toHaveAttribute("aria-pressed", "true");
  await center.getByLabel("搜索数据源").fill("none");
  await center.getByRole("button", { name: "清除筛选" }).click();
  await expect(directory.locator("tbody tr")).toHaveCount(2);
  expect(await center.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
});

test("knowledge base hosts literature subscription management", async ({ page }) => {
  const feed = {
    id: "solar_cycle_prediction",
    title_zh: "太阳活动周预测与前兆",
    query: "solar cycle prediction precursor amplitude",
    providers: ["arxiv"],
    lookback_years: 3,
    sort: "relevance",
    limit: 25,
    enabled: true,
    custom: false,
    required_terms: [],
    required_any_terms: [],
    source_count: 1,
    latest_run: {
      id: 1,
      feed_id: "solar_cycle_prediction",
      providers: ["arxiv"],
      status: "ok",
      result_count: 1,
      new_source_count: 1,
      new_family_count: 1,
      diagnostics: {},
      started_at: "2026-11-20T00:00:00Z",
      completed_at: "2026-11-20T00:00:01Z",
    },
  };
  await page.route(`${config.deploymentUrl}/api/kb/builtin`, route => route.fulfill({ json: {
    available: true,
    wiki_id: "solar-activity",
    version: "v1",
    status: "ready",
    language: "zh-CN",
    design_basis: "test",
    purpose: {},
    scope: {},
    always_load: [],
    task_bundles: [],
    catalog_entries: [],
    stats: {
      catalog_total: 0,
      seeded_total: 0,
      seeded_live: 0,
      canonical_live: 0,
      planned_total: 0,
      task_bundle_total: 0,
      state_counts: {},
      module_counts: {},
    },
  } }));
  let dataSourceRequests = 0;
  await page.route(`${config.deploymentUrl}/api/data-sources`, route => {
    dataSourceRequests += 1;
    return route.fulfill({ json: { status: "ok", sources: [] } });
  });
  let createdFeedRequest = null;
  await page.route(`${config.deploymentUrl}/api/kb/literature/feeds`, route => {
    if (route.request().method() === "POST") {
      createdFeedRequest = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: {
        ...feed,
        ...createdFeedRequest,
        custom: true,
        source_count: 0,
        latest_run: null,
      } });
    }
    return route.fulfill({ json: { status: "ok", schema_version: "literature-feed-catalog-v1", total_sources: 1, feeds: [feed] } });
  });
  let feedUpdate = null;
  await page.route(`${config.deploymentUrl}/api/kb/literature/feeds/solar_cycle_prediction`, route => {
    feedUpdate = route.request().postDataJSON();
    return route.fulfill({ json: { id: feed.id, enabled: feedUpdate.enabled } });
  });
  let literatureRefreshRequest = null;
  await page.route(`${config.deploymentUrl}/api/update-center/status`, route => route.fulfill({ json: updateCenterPayload() }));
  await page.route(`${config.deploymentUrl}/api/update-center/literature/refresh`, route => {
    literatureRefreshRequest = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { status: "ok", outcome: "started", update: updateService("literature") } });
  });
  await page.route(`${config.deploymentUrl}/api/kb/sources*`, route => route.fulfill({ json: [{
    source_id: "src-1",
    family_id: "fam-1",
    canonical_source_id: "src-1",
    provider: "arxiv",
    source_version: "v1",
    content_fingerprint: "fp",
    title: "Solar cycle prediction with polar precursors",
    authors: ["A. Researcher"],
    year: 2026,
    publication_date: "2026-01-01",
    doi: "",
    url: "https://example.org/paper",
    is_refereed: false,
    is_retracted: false,
    abstract_chars: 120,
    fetched_at: "2026-11-20T00:00:00Z",
    first_seen_at: "2026-11-20T00:00:00Z",
    last_seen_at: "2026-11-20T00:00:00Z",
    distillation_count: 0,
    stage: "fetched",
  }] }));

  await page.goto("/?view=wiki");
  const subscriptionsTab = page.getByRole("tab", { name: /文献订阅/ });
  await expect(subscriptionsTab).toBeVisible();
  await subscriptionsTab.click();
  await expect(subscriptionsTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /接入自定义文献订阅/ })).toBeVisible();
  await expect(page.getByLabel("文献库更新状态")).toContainText("每天 03:00 UTC 自动检查");
  await page.getByRole("button", { name: "立即更新文献" }).click();
  expect(literatureRefreshRequest).toEqual({ feed_ids: [] });
  await expect(page.getByRole("heading", { name: "太阳活动周预测与前兆", exact: true })).toBeVisible();
  const feedSwitch = page.getByRole("switch", { name: "启用 太阳活动周预测与前兆" });
  await expect(feedSwitch).toHaveAttribute("aria-checked", "true");
  await feedSwitch.click();
  expect(feedUpdate).toEqual({ enabled: false });
  await expect(feedSwitch).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("文献主题订阅 · 命中仅进入来源候选层")).toBeVisible();
  await expect(page.getByText("Solar cycle prediction with polar precursors")).toBeVisible();

  await page.getByRole("button", { name: /接入自定义文献订阅/ }).click();
  await page.getByLabel("订阅 ID").fill("coronal_hole_streams");
  await page.getByLabel("名称").fill("日冕洞与高速流");
  await page.getByLabel("检索式").fill("coronal hole high speed stream solar wind");
  await page.getByLabel("必须包含词（可选）").fill("solar");
  await page.getByLabel("任意匹配词（可选）").fill("coronal hole, high speed stream");
  await page.getByLabel("标题关键词（可选）").fill("coronal hole");
  await page.getByRole("button", { name: "创建订阅" }).click();
  await expect.poll(() => createdFeedRequest).toEqual({
    id: "coronal_hole_streams",
    title_zh: "日冕洞与高速流",
    query: "coronal hole high speed stream solar wind",
    providers: ["arxiv"],
    lookback_years: 3,
    limit: 25,
    sort: "relevance",
    required_terms: ["solar"],
    required_any_terms: ["coronal hole", "high speed stream"],
    required_any_title_terms: ["coronal hole"],
  });
  expect(dataSourceRequests).toBe(0);
});


test("workbench brief links directly into the SolarMonitor observatory", async ({ page }) => {
  const end = Date.parse("2026-11-28T05:00:00Z");
  const minute = 60_000;
  const xrayPoints = Array.from({ length: 121 }, (_, index) => {
    const time = end - (120 - index) * minute;
    return [time, index === 60 ? 2.17e-6 : 7.5e-7];
  });
  const protonPoints = (flux) => Array.from({ length: 73 }, (_, index) => [end - (72 - index) * 3_600_000, flux]);
  const image = (label, instrument) => ({
    status: "ok", label, instrument, description: label, credit: "NASA/SDO",
    source_url: `https://example.test/${label}.jpg`, observed_at: "2026-11-28T04:59:00+00:00", fetched_at: "2026-11-28T05:00:00+00:00",
  });
  const overview = {
    status: "ok",
    generated_at: "2026-11-28T05:00:30+00:00",
    xray: {
      status: "ok", points: xrayPoints, latest_at: "2026-11-28T05:00:00+00:00",
      current: { flux: 7.5e-7, class: "B7.5" }, max_2h: { flux: 2.17e-6, class: "C2.1" }, max_24h: { flux: 3.93e-6, class: "C3.9" },
      source_url: "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json",
    },
    flares: { status: "ok", events: [{ begin_at: "2026-11-28T04:19:00+00:00", peak_at: "2026-11-28T04:28:00+00:00", end_at: "2026-11-28T04:44:00+00:00", class: "C2.1" }], source_url: "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-7-day.json" },
    protons: {
      status: "ok", series: { gte10: protonPoints(150), gte50: protonPoints(2), gte100: protonPoints(0.3) },
      latest_gte10: 150, s_scale: 2, source_url: "https://services.swpc.noaa.gov/json/goes/primary/integral-protons-3-day.json",
    },
    regions: {
      status: "ok", report_date: "2026-11-27", reference_at: "2026-11-28T00:00:00+00:00", projected_at: "2026-11-28T04:59:00+00:00", b0_deg: 1.3,
      rows: [
        { number: 4583, location: "N05E33", latitude: 5, longitude_west: -30.2, spots: 5, area: 30, spot_class: "Cao", mag_class: "B", c_probability: 20, m_probability: 1, x_probability: 1, first_date: null, disk: { x: -0.5, y: 0.07, visible: true } },
        { number: 4579, location: "N15W95", latitude: 15, longitude_west: 98, spots: 1, area: 10, spot_class: "Hsx", mag_class: "A", c_probability: 1, m_probability: 1, x_probability: 1, first_date: null, disk: { x: 0.93, y: 0.26, visible: false } },
      ],
      source_url: "https://services.swpc.noaa.gov/json/solar_regions.json",
    },
    images: {
      hmi: image("HMI 连续谱", "SDO/HMI"), aia193: image("AIA 193 Å", "SDO/AIA"), aia131: image("AIA 131 Å", "SDO/AIA"),
      ccor1: image("CCOR-1", "GOES-19/CCOR-1"), ccor2: image("CCOR-2", "SOLAR-1/CCOR-2"), lasco: { status: "error", error: "down" },
    },
  };
  const smManifest = {
    status: "ok",
    date: "20261128",
    utc_today: "20261128",
    has_data: true,
    warning: null,
    source_url: "https://solarmonitor.org/generated/2026/11/28/manifest.json",
    ar_summary: [
      { number: "14583", pos: ["N05E33", "(-480\",80\")"], hale: ["β", "α"], mcintosh: ["Cao", "Hsx"], area: ["0030", "0020"], nspots: ["05", "02"], events: "-" },
    ],
    na_events: "none",
    ch_summary: null,
    forecast: [{ region: "14583", mcintosh: "Cao", c: ["14", "17", "20"], m: ["1", "3", "1"], x: ["0", "0", "1"] }],
    ar_titles: { "14583": "NOAA 14583 - N05E33 - Beta" },
    motd: "",
    issue_time: ["28-Nov-2026 00:30 UT", "28-Nov-2026 05:00 UT"],
    imagemaps: { shmi_maglc: [[240, 310, "14583"]] },
    thmb: ["shmi_maglc_thumb.png"],
    fd: { shmi_maglc: "shmi_maglc_fd_20261128_045830.png" },
    fits: { shmi_maglc: "shmi_maglc_fd_20261128_045830.fts.gz" },
    ch: {},
    pr: {},
    fd_panels: {
      "1": [{ type: "shmi_maglc", state: "img", inst: "shmi", file: "shmi_maglc_fd_20261128_045830.png", caption: "HMI Mag 20261128 04:58" }],
    },
    regions: {
      "14583": {
        ar: { shmi_maglc: "shmi_maglc_ar_14583_20261128_045830.png" },
        ar_small: { shmi_maglc: "shmi_maglc_ar_14583_20261128_045830_small60.jpg" },
        panels: {
          "1": [{ type: "shmi_maglc", state: "img", inst: "shmi", file: "shmi_maglc_ar_14583_20261128_045830.png", caption: "HMI Mag 20261128 04:58" }],
        },
      },
    },
    smart_count: null,
    charm_count: null,
  };
  const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

  await page.route(`${config.deploymentUrl}/api/solar-live/overview`, route => route.fulfill({ json: overview }));
  await page.route(`${config.deploymentUrl}/api/solar-live/image/**`, route => route.fulfill({ body: jpeg, contentType: "image/jpeg" }));
  await page.route(`${config.deploymentUrl}/api/solarmonitor/manifest*`, route => route.fulfill({ json: smManifest }));
  await page.route(`${config.deploymentUrl}/api/solarmonitor/asset/**`, route => route.fulfill({ body: png, contentType: "image/png" }));
  await page.route(`${config.deploymentUrl}/api/solarmonitor/regions/lookup*`, route => route.fulfill({
    json: { status: "ok", query: "4583", exact: { region: "14583", last_date: "20261128" }, matches: [{ region: "14583", last_date: "20261128" }], total: 1 },
  }));
  await page.route(`${config.deploymentUrl}/api/solarmonitor/telemetry/**`, route => {
    const inst = new URL(route.request().url()).pathname.split("/").pop();
    return route.fulfill({
      json: {
        status: "ok",
        instrument: inst,
        label: inst === "goes-proton" ? "GOES 高能质子通量" : "GOES 软 X 射线通量",
        date: "20261128",
        is_recent: true,
        live: { scale: "log", unit: inst === "goes-proton" ? "pfu" : "W/m²", series: [{ id: "main", label: "主通道", color: "#dc2626", points: xrayPoints }], source_url: "https://services.swpc.noaa.gov/" },
        live_error: null,
        archive_plot_path: `/api/solarmonitor/plot/${inst}/20261128`,
        archive_source_url: "https://solarmonitor.org/",
        external_live_url: "https://services.swpc.noaa.gov/",
        caption: null,
      },
    });
  });

  await page.route(`${config.deploymentUrl}/api/runtime-status`, route => route.fulfill({ json: { backendReady: true, canSend: true } }));
  await page.goto("/?view=home");
  const brief = page.getByRole("region", { name: "今日太阳" });
  await expect(brief.getByRole("img", { name: /全日面观测/ })).toBeVisible();
  await expect(brief.getByText("11/28 04:59 UTC", { exact: true })).toBeVisible();
  await expect(brief.getByText("GOES X 射线通量（24h）")).toBeVisible();
  await expect(brief.locator("dd")).toHaveText(["B7.5", "C3.9", "1个", "150pfu"]);
  await expect(brief.getByText("AR 4583", { exact: true })).toBeVisible();

  await brief.getByRole("link", { name: "查看完整监测" }).click();
  await expect(page).toHaveURL(/view=solar/);
  await expect(page.getByRole("heading", { name: "太阳活动监测", level: 2 })).toBeVisible();
  await expect(page.getByRole("region", { name: "今日与昨日 NOAA 活动区总表" })).toContainText("14583");

  const openWorkbench = () => page.getByRole("navigation", { name: "平台导航" }).getByRole("button", { name: "工作台" }).click();
  await openWorkbench();
  await brief.getByRole("link", { name: "当前 X 射线" }).click();
  const telModal = page.getByRole("dialog", { name: "空间天气光变曲线监测" });
  await expect(telModal).toContainText("GOES 软 X 射线通量");
  await telModal.getByRole("button", { name: "关闭窗口" }).click();

  await openWorkbench();
  await brief.getByRole("link", { name: "≥10 MeV 质子" }).click();
  await expect(telModal).toContainText("GOES 高能质子通量");
  await telModal.getByRole("button", { name: "关闭窗口" }).click();

  await openWorkbench();
  await brief.getByRole("link", { name: /AR 4583/ }).click();
  await expect(page.getByRole("button", { name: "返回全日面", exact: true })).toBeVisible();

  await openWorkbench();
  await brief.getByRole("button", { name: "193 Å" }).click();
  await brief.getByRole("link", { name: /193 Å太阳全日面观测/ }).click();
  await expect(page.getByRole("tab", { name: "日冕洞分割" })).toHaveAttribute("aria-selected", "true");
});

test("mobile platform navigation opens and closes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=home");
  await page.getByRole("button", { name: "打开平台导航" }).click();
  const navigation = page.getByRole("navigation", { name: "平台导航" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("button", { name: "观测设施" }).click();
  await expect(navigation).toBeHidden();
  await expect(page.getByRole("heading", { name: "观测设施" })).toBeVisible();
  await page.getByRole("button", { name: "返回工作台" }).click();
  await expect(page).toHaveURL(/view=home/);
  await expect(page.getByRole("heading", { name: "科研工作台" })).toBeVisible();
});

test("a stopped scheduled task can be deleted while its results remain available", async ({ page }) => {
  const taskId = "00000000-0000-4000-8000-000000000011";
  const threadId = "00000000-0000-4000-8000-000000000012";
  const date = "2026-11-28T00:00:00.000Z";
  const taskName = "每日测试任务";
  const result = "保留的定时任务执行结果";
  const runRecord = {
    run_id: "run-1",
    thread_id: threadId,
    job_id: taskId,
    task_key: taskId,
    trigger: "scheduled",
    started_at: date,
    completed_at: date,
    status: "completed",
    feedback: result,
  };
  let task = {
    cron_id: taskId,
    task_key: taskId,
    name: taskName,
    prompt: "测试任务",
    schedule: "0 9 * * *",
    timezone: "Asia/Shanghai",
    enabled: true,
    on_run_completed: "keep",
    archived: false,
    next_run_date: date,
    created_at: date,
    updated_at: date,
  };
  let deleteAttempts = 0;
  await page.route(`${config.deploymentUrl}/**`, route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/be/, "");
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type",
    };
    const json = (body, status = 200) => route.fulfill({ headers, status, json: body });
    if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    if (path === "/api/runtime-status") return json({ backendReady: true, canSend: true, agentRuntime: "codex", elapsedMs: 0 });
    if (path === "/ok") return json({ ok: true });
    if (path === "/api/cron/jobs" && request.method() === "GET") {
      return json({ jobs: task ? [task] : [] });
    }
    if (path === `/api/cron/jobs/${taskId}` && request.method() === "PATCH") {
      task = { ...task, ...request.postDataJSON() };
      return json({ job: task });
    }
    if (path === `/api/cron/jobs/${taskId}` && request.method() === "DELETE") {
      expect(task.enabled).toBe(false);
      deleteAttempts++;
      if (deleteAttempts === 1) return json({ detail: "暂时无法删除测试任务" }, 503);
      task = null;
      return json({ ok: true });
    }
    if (path === `/api/cron/jobs/${taskId}/runs`) {
      return json({ records: [runRecord], hasMore: false });
    }
    if (path === "/api/cron/runs") {
      return json({ records: [runRecord], hasMore: false });
    }
    return json([]);
  });

  await page.goto("/?view=schedule");
  const row = page.getByRole("button", { name: new RegExp(taskName) });
  await row.click();
  const deleteButton = page.getByRole("button", { name: "删除任务", exact: true });
  await expect(deleteButton).toHaveCount(0);
  await page.getByRole("button", { name: "停止调度", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "停止调度", exact: true }).click();
  await expect(page.getByText("历史任务 · 已停止调度")).toBeVisible();
  await expect(row).toContainText("已停止调度");
  await expect(page.getByText(result, { exact: true })).toBeVisible();

  await deleteButton.click();
  const dialog = page.getByRole("dialog", { name: "删除这项定时任务？" });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(deleteAttempts).toBe(0);
  await deleteButton.click();
  const confirm = dialog.getByRole("button", { name: "删除任务", exact: true });
  await confirm.click();
  await expect(page.getByText("暂时无法删除测试任务")).toBeVisible();
  await expect(dialog).toBeVisible();
  expect(task.archived).toBe(true);
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
  expect(deleteAttempts).toBe(2);

  await page.reload();
  await page.getByRole("button", { name: "未归属记录" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText(result, { exact: true })).toBeVisible();
});
