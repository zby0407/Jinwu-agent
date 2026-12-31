import { test, expect } from "@playwright/test";

const planner = {
  id: "planner-agent", name: "规划", template: "planner-agent", builtin: true, modified: false, canCopy: true,
  enabled: true, mention: true, description: "规划研究路线", summary: "规划研究路线", prompt: "规划研究任务",
  availableTools: ["search"], availableSkills: ["/skills/verify"], tools: ["search"], skills: ["/skills/verify"],
  model: null, effort: "", limit: null, effectiveLimit: 24, defaultLimit: 24, restricted: false,
  modes: [{
    id: "solar-planner", name: "太阳研究规划", enabled: true, prompt: "校验太阳物理研究计划", description: "太阳规划",
    availableTools: ["plan"], availableSkills: [], tools: ["plan"], skills: [], restricted: true, effectiveLimit: 48,
  }],
};

async function openSettings(page) {
  let agents = [planner];
  let revision = 0;
  const writes = [];
  await page.addInitScript(() => localStorage.setItem("jw-config", JSON.stringify({ deploymentUrl: "/be", assistantId: "JW" })));
  await page.route("**/api/jw-config", route => route.fulfill({ json: { desktopManaged: false } }));
  await page.route("**/api/model-config**", route => route.fulfill({ json: { available: true, configured: false } }));
  await page.route("**/be/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/be/, "");
    if (!path.startsWith("/api/codex/subagents")) return route.fulfill({ json: {} });
    if (request.method() === "POST") {
      const { action, id, changes, revision: saved } = request.postDataJSON();
      expect(saved).toBe(String(revision));
      writes.push({ action, id, changes });
      if (changes?.name === "规划") return route.fulfill({ status: 400, json: { error: "这个名称已被使用，请换一个。" } });
      if (action === "create") agents = [...agents, { ...planner, ...changes, modes: [], id: "custom-1", builtin: false, summary: changes.description }];
      if (action === "update") agents = agents.map(a => a.id === id ? {
        ...a, ...changes, modified: a.builtin, modes: a.modes.map(m => ({ ...m, ...changes.modes?.[m.id] })),
      } : a);
      if (action === "delete") agents = agents.filter(a => a.id !== id);
      if (action === "reset") agents = [planner];
      revision += 1;
    }
    const mentions = agents.filter(a => a.enabled && a.mention).map(a => ({ alias: a.id, name: a.name, description: a.summary }));
    await route.fulfill({ json: { agents, revision: String(revision), mentions } });
  });
  await page.goto("/?view=subagents");
  await expect(page.getByText(/共 1 个 · 1 个已启用/)).toBeVisible();
  return writes;
}

test("关闭金乌自动邀请仍可以手动点名", async ({ page }) => {
  const writes = await openSettings(page);
  await page.getByRole("button", { name: "配置规划" }).click();
  const dialog = page.getByRole("dialog");
  const automatic = dialog.getByRole("switch", { name: "允许金乌自动邀请" });
  await expect(automatic).toBeChecked();
  await automatic.click();
  await expect(dialog.getByRole("switch", { name: "允许在对话中点名" })).toBeChecked();
  await dialog.getByRole("button", { name: "保存更改" }).click();
  await expect(dialog).toBeHidden();
  expect(writes.at(-1).changes).toMatchObject({ autoInvite: false, mention: true });
  await page.reload();
  await expect(page.getByText("仅手动邀请")).toBeVisible();
  await expect(page.getByText(/1 个可在对话中 @ · 0 个可自动邀请/)).toBeVisible();
  await page.getByRole("button", { name: "配置规划" }).click();
  await expect(automatic).not.toBeChecked();
});

test("按分工找到所属专家，独立编辑提示词与工具，保存后仍只有一个入口", async ({ page }) => {
  const writes = await openSettings(page);
  await page.getByLabel("搜索子 Agent").fill("太阳研究规划");
  const configure = page.getByRole("button", { name: "配置规划" });
  await configure.click();
  const dialog = page.getByRole("dialog");
  const solar = dialog.getByRole("button", { name: "太阳研究规划" });
  const prompt = dialog.getByLabel("系统提示词");
  await solar.click();
  await expect(prompt).toHaveValue("校验太阳物理研究计划");
  await prompt.fill("检查太阳研究计划和观测窗口");
  await dialog.locator("summary").first().click();
  await dialog.getByLabel("plan", { exact: true }).uncheck();
  await dialog.getByRole("button", { name: "默认", exact: true }).click();
  await expect(prompt).toHaveValue(planner.prompt);
  await solar.click();
  await expect(prompt).toHaveValue("检查太阳研究计划和观测窗口");
  await dialog.getByRole("button", { name: "保存更改" }).click();
  await expect(dialog).toBeHidden();
  expect(writes.at(-1)).toMatchObject({ id: "planner-agent", changes: {
    modes: { "solar-planner": { prompt: "检查太阳研究计划和观测窗口", tools: [] } },
  } });
  await page.reload();
  await expect(page.getByText(/共 1 个 · 1 个已启用/)).toBeVisible();
  await configure.click();
  await solar.click();
  await expect(prompt).toHaveValue("检查太阳研究计划和观测窗口");
});

test("新建、编辑、停用和删除子 Agent，会更新计数并保留未保存的表单", async ({ page }) => {
  const writes = await openSettings(page);
  await page.getByRole("button", { name: "新建子 Agent" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("名称", { exact: true }).fill("规划");
  await dialog.getByLabel("职责描述").fill("核对样本统计");
  await dialog.getByLabel("系统提示词").fill("仅依据实际数据计算");
  await dialog.getByLabel("能力模板").selectOption("planner-agent");
  await dialog.getByText("专业工具", { exact: false }).last().click();
  await dialog.getByLabel("search").uncheck();
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(dialog.getByRole("alert")).toContainText("名称已被使用");
  await expect(dialog.getByLabel("系统提示词")).toHaveValue("仅依据实际数据计算");
  await dialog.getByLabel("名称", { exact: true }).fill("统计顾问");
  await dialog.getByRole("button", { name: "创建" }).click();
  await expect(page.getByText(/共 2 个 · 2 个已启用 · 2 个可/)).toBeVisible();
  expect(writes.at(-1).changes.tools).toEqual([]);
  await page.getByRole("button", { name: "配置统计顾问" }).click();
  await dialog.getByLabel("能力模板").selectOption("");
  await expect(dialog.locator("details")).toHaveCount(0);
  await dialog.getByLabel("调用预算").fill("12");
  await dialog.getByLabel("推理强度").selectOption("low");
  await dialog.getByRole("switch", { name: "允许在对话中点名" }).click();
  await dialog.getByRole("button", { name: "保存更改" }).click();
  await expect(dialog).toBeHidden();
  expect(writes.at(-1).changes).toMatchObject({ limit: 12, effort: "low", mention: false, template: "", skills: [] });
  await page.getByRole("switch", { name: "启用统计顾问" }).click();
  await expect(page.getByText(/共 2 个 · 1 个已启用/)).toBeVisible();
  await page.reload();
  await page.getByLabel("搜索子 Agent").fill("统计");
  await expect(page.getByRole("button", { name: "配置规划" })).toHaveCount(0);
  await page.getByRole("button", { name: "删除统计顾问" }).click();
  await dialog.getByRole("button", { name: "取消" }).click();
  await page.getByRole("button", { name: "删除统计顾问" }).click();
  await dialog.getByRole("button", { name: "确认删除" }).click();
  await expect(page.getByText(/共 1 个 · 1 个已启用/)).toBeVisible();
  await expect(page.getByText("没有匹配的子 Agent")).toBeVisible();
});

test("内置角色可复制、停用和恢复默认，窄屏可以滚动编辑", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await openSettings(page);
  const dialog = page.getByRole("dialog");
  await expect(page.getByRole("combobox", { name: "设置分类" })).toHaveValue("subagents");
  await expect(page.getByRole("button", { name: "删除规划" })).toHaveCount(0);
  await page.getByRole("button", { name: "复制规划" }).click();
  await expect(dialog.getByLabel("名称", { exact: true })).toHaveValue("规划副本");
  await expect(dialog.getByLabel("系统提示词")).toHaveValue("规划研究任务");
  await dialog.getByLabel("调用预算").fill("10");
  await dialog.locator("summary").last().click();
  await dialog.getByLabel("verify").uncheck();
  await expect(dialog.getByLabel("verify")).not.toBeChecked();
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "取消" }).click();
  await page.getByRole("switch", { name: "启用规划" }).click();
  await dialog.getByRole("button", { name: "确认停用" }).click();
  await expect(page.getByText(/共 1 个 · 0 个已启用/)).toBeVisible();
  await page.getByRole("button", { name: "恢复规划默认配置" }).click();
  await dialog.getByRole("button", { name: "恢复默认" }).click();
  await expect(page.getByText("@规划")).toBeVisible();
});
