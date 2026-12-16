import { test, expect } from "@playwright/test";

const config = { deploymentUrl: "/be", assistantId: "JW" };

async function installProjectBackend(page, { includeBusyProject = false } = {}) {
  const projects = [
    {
      id: "default",
      name: "default",
      description: "",
      createdAt: "2026-01-01T00:00:00Z",
      runs: 1,
      isDefault: true,
    },
    {
      id: "flare-lab",
      name: "耀斑预报",
      description: "太阳耀斑预测",
      createdAt: "2026-02-01T00:00:00Z",
      runs: 1,
      isDefault: false,
    },
  ];

  const threads = [
    {
      id: "00000000-0000-4000-8000-000000000101",
      updatedAt: 1_767_206_400,
      status: "idle",
      title: "AR 13842 统计分析",
      description: "",
      pinned: false,
      needsUserInput: false,
      cwd: "/workspace/projects/flare-lab/runs/run_flare-lab_1234",
    },
    {
      id: "00000000-0000-4000-8000-000000000102",
      updatedAt: 1_767_206_300,
      status: "idle",
      title: "通用对话测试",
      description: "",
      pinned: false,
      needsUserInput: false,
      cwd: "/workspace/projects/default/runs/run_default_5678",
    },
  ];

  if (includeBusyProject) {
    projects.push({
      id: "busy-proj",
      name: "运行中项目",
      description: "正在执行实验",
      createdAt: "2026-02-02T00:00:00Z",
      runs: 1,
      isDefault: false,
    });
    threads.push({
      id: "00000000-0000-4000-8000-000000000103",
      updatedAt: 1_767_206_500,
      status: "busy",
      title: "活跃实验任务",
      description: "",
      pinned: false,
      needsUserInput: false,
      cwd: "/workspace/projects/busy-proj/runs/run_busy-proj_9999",
    });
  }

  const deletedThreadCalls = [];
  const deletedProjectCalls = [];

  await page.addInitScript(
    (value) => localStorage.setItem("jw-config", JSON.stringify(value)),
    config
  );

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, json: body });

    if (path === "/api/jw-config") return json({ desktopManaged: false });
    if (path === "/api/model-config") {
      return json({ ok: true, available: true, configured: false, schema: [] });
    }
    if (path === "/api/memory") return json({ entries: [] });
    if (path === "/api/memory/observations") return json({ observations: [], total: 0 });
    if (path === "/api/memory/executions") return json({ executions: [], total: 0 });
    if (path === "/api/research-review/status") return json({ active: false });

    if (path === "/api/projects") {
      if (method === "GET") {
        return json({ projects });
      }
      if (method === "POST") {
        const body = request.postDataJSON();
        const name = String(body?.name ?? "").trim();
        const description = String(body?.description ?? "").trim();
        const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(name)
          ? name
          : `project-${projects.length + 1}`;
        const created = {
          id,
          name,
          description,
          createdAt: "2026-03-01T00:00:00Z",
          runs: 0,
          isDefault: false,
        };
        projects.push(created);
        return json({ project: created });
      }
    }

    if (path.startsWith("/api/projects/")) {
      const id = decodeURIComponent(path.slice("/api/projects/".length));
      const idx = projects.findIndex((p) => p.id === id);
      if (idx === -1) return json({ error: "项目不存在。" }, 404);
      if (method === "PATCH") {
        const body = request.postDataJSON();
        if (typeof body?.name === "string") {
          projects[idx].name = body.name.trim();
        }
        if (typeof body?.description === "string") {
          projects[idx].description = body.description.trim();
        }
        return json({ project: projects[idx] });
      }
      if (method === "DELETE") {
        if (projects[idx].isDefault) {
          return json({ error: "默认项目不可删除。" }, 400);
        }
        projects.splice(idx, 1);
        deletedProjectCalls.push(id);
        return json({ deleted: true, id, removedBindings: 0, threadIds: [] });
      }
    }

    if (path === "/api/workspace") {
      const tid = url.searchParams.get("threadId");
      const thread = threads.find((t) => t.id === tid);
      return json({
        dir: thread?.cwd ?? "/workspace/projects/default/runs/run_default_5678",
        entries: [],
      });
    }
    if (path === "/api/workspace/git") return json({ enabled: false });
    if (path === "/api/workspace/artifacts") return json({ artifacts: [], truncated: false });
    if (path === "/api/workspace/bind" && method === "POST") {
      const body = request.postDataJSON();
      const pid = body?.projectId || "default";
      return json({
        binding: { workspace: `/workspace/projects/${pid}/runs/run_${pid}_1234` },
      });
    }

    if (path.startsWith("/be/")) {
      const apiPath = path.slice(3);
      if (apiPath === "/api/runtime-status") {
        return json({
          backendReady: true,
          canSend: true,
          agentRuntime: "codex",
          elapsedMs: 0,
        });
      }
      if (apiPath === "/info") return json({ version: "test" });
      if (apiPath === "/api/models") return json({ entries: [], default: null });
      if (apiPath === "/api/coding-plan-usage") return json({ available: false });
      if (apiPath === "/api/cron/jobs") return json({ jobs: [] });
      if (apiPath === "/api/solar-live/overview") {
        const unavailable = { status: "error", error: "fixture" };
        return json({
          status: "partial",
          xray: unavailable,
          flares: unavailable,
          protons: unavailable,
          regions: unavailable,
          images: {},
        });
      }
      if (apiPath === "/api/codex/branches") {
        return json({ branches: [], messageBranches: [] });
      }
      if (apiPath === "/api/codex/threads/list") {
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 20);
        return json({ threads: threads.slice(offset, offset + limit) });
      }
      const delMatch = apiPath.match(/^\/api\/codex\/threads\/([^/]+)\/delete$/);
      if (delMatch && method === "POST") {
        const tid = decodeURIComponent(delMatch[1]);
        const idx = threads.findIndex((t) => t.id === tid);
        if (idx !== -1) threads.splice(idx, 1);
        deletedThreadCalls.push(tid);
        return json({ deleted: true, threadId: tid });
      }
      if (apiPath.endsWith("/events")) {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: "",
        });
      }
      if (apiPath.endsWith("/metadata")) {
        return json({ thread: null, modelOverride: null });
      }
      if (apiPath.startsWith("/api/codex/threads/")) {
        const tid = decodeURIComponent(apiPath.slice("/api/codex/threads/".length));
        const t = threads.find((item) => item.id === tid);
        return json({
          thread: t ? { threadId: t.id, title: t.title, cwd: t.cwd } : null,
          messages: [],
          items: [],
          activeTurnId: null,
          turnStatuses: {},
          pendingApprovals: [],
          events: [],
        });
      }
      return json({});
    }

    return route.continue();
  });

  return { projects, threads, deletedThreadCalls, deletedProjectCalls };
}

test("project folders independently expand and collapse without limiting search or time groups", async ({
  page,
}) => {
  const { threads } = await installProjectBackend(page);
  const [flare, general] = threads;
  threads.length = 0;
  for (let i = 1; i <= 12; i++) {
    threads.push({ ...flare, id: `flare-${i}`, title: `耀斑记录 ${i}` });
    if (i <= 8) {
      threads.push({ ...general, id: `general-${i}`, title: `通用记录 ${i}` });
    }
  }
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  const flareRows = sidebar.getByRole("button", { name: /^耀斑记录 / });
  const generalRows = sidebar.getByRole("button", { name: /^通用记录 / });
  const more = sidebar.getByRole("button", { name: /展开.*耀斑预报.*会话/ });
  await expect(flareRows).toHaveCount(7);
  await expect(flareRows.last()).toHaveText("耀斑记录 7");
  await expect(generalRows).toHaveCount(7);
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(flareRows).toHaveCount(12);
  await expect(generalRows).toHaveCount(7);
  const less = sidebar.getByRole("button", { name: /收起.*耀斑预报.*会话/ });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await expect(flareRows.or(less).last()).toHaveText("收起");
  await less.click();
  await expect(flareRows).toHaveCount(7);

  const search = sidebar.getByRole("searchbox", { name: "搜索研究会话" });
  await search.fill("耀斑记录 12");
  await expect(flareRows).toHaveText("耀斑记录 12");
  await expect(more).toHaveCount(0);
  await search.clear();
  await expect(flareRows).toHaveCount(7);

  await sidebar.getByRole("combobox", { name: "会话排序方式" }).click();
  await page.getByRole("option", { name: "时间" }).click();
  await expect(flareRows).toHaveCount(12);
  await expect(generalRows).toHaveCount(8);
  await expect(more).toHaveCount(0);
});

test("only folders with an eighth thread show a toggle, even across pages", async ({
  page,
}) => {
  const { threads } = await installProjectBackend(page);
  const [flare, general] = threads;
  for (let i = 2; i <= 7; i++) {
    threads.push({ ...flare, id: `flare-${i}`, title: `耀斑记录 ${i}` });
    threads.push({ ...general, id: `general-${i}`, title: `通用记录 ${i}` });
  }
  while (threads.length < 100) {
    const id = `legacy-${threads.length}`;
    threads.push({ ...general, id, title: id, cwd: "/workspace" });
  }
  threads.push({ ...flare, id: "flare-8", title: "最早的耀斑记录" });
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  const more = sidebar.getByRole("button", { name: /展开.*耀斑预报.*会话/ });
  const oldest = sidebar.getByRole("button", {
    name: "最早的耀斑记录",
    exact: true,
  });
  await expect(more).toHaveText("展开其余 1 个会话");
  await expect(
    sidebar.getByRole("button", { name: /展开.*default.*会话/ })
  ).toHaveCount(0);
  await expect(oldest).toHaveCount(0);
  await more.press("Enter");
  await expect(oldest).toBeVisible();
  await oldest.click();
  await expect(page).toHaveURL(/threadId=flare-8/);
});

test("left sidebar groups threads by project and creates new projects via dialog", async ({
  page,
}) => {
  await installProjectBackend(page);
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  await expect(sidebar.getByRole("button", { name: /^耀斑预报/ })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: /^AR 13842 统计分析/ })).toBeVisible();

  await sidebar.getByRole("button", { name: "新建项目" }).click();
  const dialog = page.getByRole("dialog", { name: "新建项目" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill("日冕物质抛射");
  await dialog.getByLabel("项目简介（可选）").fill("CME 观测分析");
  await dialog.getByRole("button", { name: "创建项目" }).click();

  await expect(dialog).toBeHidden();
  await expect(sidebar.getByRole("button", { name: /^日冕物质抛射/ })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "选择项目工作区" })
  ).toContainText("日冕物质抛射");
});

test("sidebar starts project-scoped chats, composer switcher is decluttered, and bound threads show read-only badge", async ({
  page,
}) => {
  await installProjectBackend(page);
  await page.goto("/");

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  await sidebar.getByRole("button", { name: /^耀斑预报/ }).hover();
  await sidebar
    .getByRole("button", { name: "在项目“耀斑预报”中新建会话" })
    .click();

  const switcher = page.getByRole("button", { name: "选择项目工作区" });
  await expect(switcher).toContainText("耀斑预报");
  await switcher.click();

  const menu = page.getByRole("menu", { name: "新会话项目" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("textbox")).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "管理项目…" }).click();

  await expect(page).toHaveURL(/view=projects/);
  await expect(page.getByRole("heading", { name: "项目管理" })).toBeVisible();

  // Open an existing bound thread and verify the composer shows a read-only badge
  await page
    .getByRole("navigation", { name: "平台导航" })
    .getByRole("button", { name: "金乌科研助手" })
    .click();
  await sidebar.getByRole("button", { name: /^AR 13842 统计分析/ }).click();

  await expect(page.getByLabel("本会话所属项目：耀斑预报")).toBeVisible();
  await expect(page.getByRole("button", { name: "选择项目工作区" })).toHaveCount(0);
});

test("settings project management edits, blocks busy deletion, and cascades idle deletion", async ({
  page,
}) => {
  const backend = await installProjectBackend(page, { includeBusyProject: true });
  await page.goto("/?view=projects");

  const main = page.getByRole("main", { name: "项目管理" });
  await expect(main.getByRole("heading", { name: "项目管理" })).toBeVisible();
  await expect(main.getByRole("button", { name: "默认项目不可删除" })).toBeDisabled();

  // Edit project name
  await main.getByRole("button", { name: "编辑项目“耀斑预报”" }).click();
  const editDialog = page.getByRole("dialog", { name: "编辑项目" });
  await editDialog.getByLabel("项目名称").fill("耀斑预报 v2");
  await editDialog.getByRole("button", { name: "保存修改" }).click();
  await expect(editDialog).toBeHidden();
  await expect(main.getByRole("heading", { name: "耀斑预报 v2" })).toBeVisible();

  // Busy project cannot be deleted
  await main.getByRole("button", { name: "删除项目“运行中项目”" }).click();
  const busyDialog = page.getByRole("dialog", { name: "删除项目「运行中项目」？" });
  await expect(
    busyDialog.getByText("该项目仍有 1 个正在运行的会话，请先停止运行后再删除。")
  ).toBeVisible();
  await expect(busyDialog.getByRole("button", { name: "确认删除" })).toBeDisabled();
  await busyDialog.getByRole("button", { name: "取消" }).click();

  // Idle project deletes its threads then removes the project
  await main.getByRole("button", { name: "删除项目“耀斑预报 v2”" }).click();
  const deleteDialog = page.getByRole("dialog", {
    name: "删除项目「耀斑预报 v2」？",
  });
  await expect(
    deleteDialog.getByText("关联研究会话", { exact: true }).locator("..")
  ).toContainText("1 个");
  await deleteDialog.getByRole("button", { name: "确认删除" }).click();

  await expect(deleteDialog).toBeHidden();
  await expect(main.getByRole("heading", { name: "耀斑预报 v2" })).toHaveCount(0);
  expect(backend.deletedThreadCalls).toEqual([
    "00000000-0000-4000-8000-000000000101",
  ]);
  expect(backend.deletedProjectCalls).toEqual(["flare-lab"]);
});
