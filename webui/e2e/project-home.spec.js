import { test, expect } from "@playwright/test";

const config = { deploymentUrl: "/be", assistantId: "JW" };

function estimateTokens(text) {
  if (!text) return 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 127) nonAscii += 1;
  }
  const ascii = text.length - nonAscii;
  return Math.max(1, Math.ceil(nonAscii * 0.7 + ascii / 4));
}

async function installProjectHomeBackend(page, { configured = false, empty = false, failUpload = false } = {}) {
  const bindings = [];
  const turns = [];
  const uploads = [];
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
      description: "24h M+ 耀斑预测与物理归因",
      createdAt: "2026-02-01T00:00:00Z",
      runs: 1,
      isDefault: false,
      hasInstructions: true,
      pinnedCount: 1,
      contextBudgetTokens: 8000,
    },
  ];

  const homeState = {
    extraThreads: [],
    instructions:
      "## pinned\n- 数据切分严格按 NOAA AR 编号，禁止跨窗口泄漏。\n- 报告 TSS/HSS 及 95% 置信区间。",
    context_budget_tokens: 8000,
    pinned_ground_truth: [
      {
        id: "pgt_r1",
        kind: "anchor_paper",
        mode: "pinned",
        ref_code: "R1",
        title: "Bobra & Couvidat (2015) SHARP Baseline",
        summary: "SHARP 25 参数基线，24h M+ TSS = 0.761",
        content: "25 SHARP magnetic parameters; SVM baseline TSS=0.761.",
        source_path: "https://doi.org/10.1088/0004-637X/798/2/135",
        source_id: "doi:10.1088/0004-637X/798/2/135",
        on_demand_meta: { pool: "literature", year: 2015 },
        pinned_at: "2026-02-02T00:00:00Z",
      },
    ],
  };

  function buildHomePayload() {
    const instTokens = estimateTokens(homeState.instructions.trim());
    const itemBreakdown = homeState.pinned_ground_truth.map((it) => {
      const tokens =
        it.mode === "pinned"
          ? estimateTokens(`${it.title}\n${it.summary}\n${it.content}`)
          : 0;
      return {
        id: it.id,
        title: it.title,
        kind: it.kind,
        mode: it.mode,
        ref_code: it.ref_code,
        chars: it.mode === "pinned" ? (it.title + it.summary + it.content).length : 0,
        tokens,
        omitted: false,
      };
    });
    const pinnedItemsTokens = itemBreakdown.reduce((s, r) => s + r.tokens, 0);
    const pinnedTokens = instTokens + pinnedItemsTokens;
    const budget = homeState.context_budget_tokens;
    const util = budget > 0 ? pinnedTokens / budget : 0;
    const status = pinnedTokens > budget ? "exceeded" : util >= 0.75 ? "warning" : "ok";
    const pinnedCount = homeState.pinned_ground_truth.filter(
      (i) => i.mode === "pinned"
    ).length;
    const onDemandCount = homeState.pinned_ground_truth.filter(
      (i) => i.mode === "on_demand"
    ).length;

    const prefixText = `<project_context project_id="flare-lab" name="耀斑预报">\n## 课题章程 (Project Instructions)\n${homeState.instructions}\n</project_context>`;

    return {
      project: {
        id: "flare-lab",
        name: "耀斑预报",
        display_name: "耀斑预报",
        description: "24h M+ 耀斑预测与物理归因",
        created_at: "2026-02-01T00:00:00Z",
        updated_at: "2026-03-01T00:00:00Z",
        runs: 1,
        is_default: false,
        instructions: homeState.instructions,
        pinned_ground_truth: homeState.pinned_ground_truth,
        context_budget_tokens: budget,
        has_instructions: Boolean(homeState.instructions.trim()),
        pinned_count: pinnedCount,
        pinned_tokens: pinnedTokens,
        utilization_pct: Math.round(util * 1000) / 10,
        budget_status: status,
      },
      context_budget: {
        budget_tokens: budget,
        pinned_tokens: pinnedTokens,
        pinned_chars: homeState.instructions.length,
        instructions_tokens: instTokens,
        instructions_chars: homeState.instructions.length,
        pinned_heading_tokens: instTokens,
        has_pinned_heading: /^##\s+pinned\b/im.test(homeState.instructions),
        pinned_items_tokens: pinnedItemsTokens,
        pinned_items_chars: 120,
        pinned_items_count: pinnedCount,
        on_demand_items_count: onDemandCount,
        utilization: Math.round(util * 10000) / 10000,
        utilization_pct: Math.round(util * 1000) / 10,
        status,
        remaining_tokens: Math.max(0, budget - pinnedTokens),
        overflow_tokens: Math.max(0, pinnedTokens - budget),
        will_truncate: pinnedTokens > budget,
        omitted_items: [],
        prefix_digest: "a1b2c3d4e5f60708",
        item_breakdown: itemBreakdown,
        on_demand_pool: {
          mode: "on_demand_retrieval",
          wiki_entries: 18,
          literature_papers: 64,
          project_files: 2,
          on_demand_refs: onDemandCount,
        },
      },
      prefix_preview: {
        text: prefixText,
        truncated: pinnedTokens > budget,
        raw_tokens: pinnedTokens,
        injected_tokens: pinnedTokens,
        budget_tokens: budget,
        omitted_items: [],
        digest: "a1b2c3d4e5f60708",
      },
      threads: [
        {
          id: "00000000-0000-4000-8000-000000000101",
          title: "AR 13842 统计分析",
          status: "idle",
          pinned: true,
          needs_user_input: false,
          updated_at: "2026-03-01T10:00:00Z",
          cwd: "/workspace/projects/flare-lab/runs/run_flare-lab_1234",
        },
        ...homeState.extraThreads,
      ],
      tasks: {
        counts: {
          backlog: 0,
          todo: 1,
          in_progress: 1,
          in_review: 0,
          done: 1,
          canceled: 0,
          total: 3,
        },
        items: [
          {
            id: "task-101",
            code: "JW-12",
            title: "SHARP 特征消融对比",
            status: "in_progress",
            priority: "high",
            updated_at: "2026-03-01T09:30:00Z",
          },
        ],
      },
      swarms: [
        {
          id: "swarm-1",
          code: "SWARM-3",
          title: "24h M+ 排序与校准并行验证",
          goal: "提升稀有 M+ 耀斑排序质量",
          status: "running",
          paper_count: 8,
          progress: { total: 2, settled: 1, running: 1, done: 1, all_settled: false },
          branches: [
            { branch_key: "temporal_attn", title: "时序注意力", branch_state: "done", settled: true },
            { branch_key: "rank_calib", title: "排序校准", branch_state: "running", settled: false },
          ],
          updated_at: "2026-03-01T09:45:00Z",
        },
      ],
      deliverables: [
        {
          id: "run:run_flare-lab_1234:deliverables/benchmark_summary.md",
          name: "benchmark_summary.md",
          path: "deliverables/benchmark_summary.md",
          source: "run_deliverable",
          run_id: "run_flare-lab_1234",
          thread_id: "00000000-0000-4000-8000-000000000101",
          size_bytes: 1240,
          updated_at: "2026-03-01T09:50:00Z",
        },
      ],
      project_files: [
        {
          path: "/project/data/sharp_dictionary.md",
          relative_path: "data/sharp_dictionary.md",
          name: "sharp_dictionary.md",
          bytes: 2048,
          updated_at: "2026-02-20T00:00:00Z",
        },
      ],
      next_ref_code: `R${homeState.pinned_ground_truth.length + 1}`,
    };
  }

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
  ];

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
      return json({ ok: true, available: true, configured, model: "test-model", provider: "openai", schema: [] });
    }
    if (path === "/api/model-config/models") return json({ models: ["test-model"] });
    if (path === "/api/workspace") return json({ entries: [], truncated: false });
    if (path === "/api/workspace/upload") {
      if (failUpload) return json({ error: "测试上传错误" }, 500);
      const data = await new Response(request.postDataBuffer(), {
        headers: { "content-type": request.headers()["content-type"] },
      }).formData();
      const files = await Promise.all(data.getAll("files").map(async file => ({
        name: file.name, path: "/inputs/" + file.name, size: file.size, text: await file.text(),
      })));
      uploads.push({ files, threadId: url.searchParams.get("threadId") });
      return json({ files });
    }
    if (path === "/api/workspace/bind") {
      bindings.push(request.postDataJSON());
      return json({ binding: { workspace: "/workspace/projects/flare-lab/runs/test" } });
    }
    if (path === "/api/memory") return json({ entries: [] });
    if (path === "/api/memory/observations") {
      const scoped = url.searchParams.get("scope") === "project" && url.searchParams.get("project_slug") === "flare-lab";
      return json({ projects: [{project_id: "P-1234", slug: "flare-lab", is_jinwu_project: true}], nodes: scoped ? [
        { key: "project:P-1234:1", id: "1", scope: "project", project_id: "P-1234", summary: "始终使用 UTC" },
        { id: "2", scope: "project", project_id: "other", summary: "其他课题记忆" },
      ] : [] });
    }
    if (path === "/api/memory/executions") return json({ executions: [], total: 0 });
    if (path === "/api/research-review/status") return json({ active: false });
    if (path === "/api/projects") return json({ projects });

    if (path.startsWith("/be/")) {
      const apiPath = path.slice(3);
      if (apiPath === "/api/runtime-status") {
        return json({ backendReady: true, canSend: true, agentRuntime: "codex", elapsedMs: 0 });
      }
      if (apiPath === "/info") return json({ version: "test" });
      if (apiPath === "/api/models") return json({ entries: [], default: null });
      if (apiPath === "/api/coding-plan-usage") return json({ available: false });
      if (apiPath === "/api/cron/jobs") return json({ jobs: [] });
      if (apiPath === "/api/codex/threads/list") return json({ threads });
      if (apiPath === "/api/codex/threads/" + threads[0].id) {
        return json({
          threadId: threads[0].id,
          thread: { projectId: "flare-lab" },
          items: empty ? [] : [
            { id: "dispatch", type: "userMessage", content: "请处理以下任务，并把进度和最终结果写回任务卡片。\n\n任务上下文 JSON\n" +
              JSON.stringify({ task_id: "task", dispatch_id: "dispatch", code: "TASK-6", title: "核对评估协议", description: "检查时间窗口。", instructions: "" }) },
            { id: "m1", type: "userMessage", content: [{ type: "text", text: "如何选择评估窗口？" }] },
            { id: "m2", type: "commandExecution", command: "工具调用详情" },
            { id: "m3", type: "agentMessage", phase: "final_answer", text: "统一使用 24 小时窗口" },
          ],
          messages: [],
        });
      }
      if (apiPath === "/api/codex/threads" && method === "POST") {
        return json({ threadId: request.postDataJSON().threadId });
      }
      if (apiPath === "/api/codex/turns" && method === "POST") {
        turns.push(request.postDataJSON());
        return json({ turnId: "test-turn" });
      }
      if (apiPath === "/api/projects/flare-lab/home") {
        return json(buildHomePayload());
      }
      if (apiPath === "/api/projects/flare-lab/context" && method === "PUT") {
        const body = request.postDataJSON();
        if (typeof body.instructions === "string") {
          homeState.instructions = body.instructions;
        }
        if (Array.isArray(body.pinned_ground_truth)) {
          homeState.pinned_ground_truth = body.pinned_ground_truth;
        }
        if (typeof body.context_budget_tokens === "number") {
          homeState.context_budget_tokens = body.context_budget_tokens;
        }
        const payload = buildHomePayload();
        return json({
          project: payload.project,
          context_budget: payload.context_budget,
          prefix_preview: payload.prefix_preview,
          next_ref_code: payload.next_ref_code,
        });
      }
      if (apiPath === "/api/projects/flare-lab/pinned" && method === "POST") {
        const body = request.postDataJSON();
        const created = {
          id: `pgt_${homeState.pinned_ground_truth.length + 1}`,
          kind: body.kind || "note",
          mode: body.mode || "pinned",
          ref_code: body.ref_code || "",
          title: body.title,
          summary: body.summary || "",
          content: body.content || "",
          source_path: body.source_path || "",
          source_id: body.source_id || "",
          on_demand_meta: body.on_demand_meta || {},
          pinned_at: "2026-03-01T10:00:00Z",
        };
        homeState.pinned_ground_truth.push(created);
        const payload = buildHomePayload();
        return json(
          {
            item: created,
            project: payload.project,
            context_budget: payload.context_budget,
            prefix_preview: payload.prefix_preview,
            next_ref_code: payload.next_ref_code,
          },
          201
        );
      }
      if (apiPath === "/api/projects/flare-lab/files/content") {
        return route.fulfill({
          status: 200,
          contentType: "text/markdown; charset=utf-8",
          body: "# Flare Benchmark Summary\n\n- Best TSS: **0.782**\n- Baseline TSS: 0.761\n",
        });
      }
      if (apiPath === "/api/projects/flare-lab/kb-candidates") {
        return json({ papers: [], wiki_entries: [] });
      }
      if (apiPath.endsWith("/events")) {
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
      }
      return json({});
    }

    return route.continue();
  });

  return { homeState, bindings, turns, uploads };
}

async function openProject(page) {
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  await sidebar.getByRole("button", { name: /^耀斑预报/ }).click();
  await expect(page).toHaveURL(/view=project/);
  await expect(page).toHaveURL(/projectId=flare-lab/);
  const home = page.getByRole("main", { name: "课题主页" });
  await expect(home.getByRole("heading", { name: "耀斑预报" })).toBeVisible();
  await expect(home.getByLabel("课题新会话")).toBeVisible();
  return home;
}

test("会话标题前的项目名指向会话所属课题，忽略地址里上次选过的项目", async ({ page }) => {
  await installProjectHomeBackend(page);
  const threadId = "00000000-0000-4000-8000-000000000101";
  await page.goto(`/?projectId=default&threadId=${threadId}`);
  const title = page.locator(".chat-thread-title");
  const project = title.getByRole("link", { name: "耀斑预报" });
  await expect(title).toHaveText(/耀斑预报\s*\/\s*AR 13842 统计分析/);
  await expect(title.getByRole("heading")).toHaveText("AR 13842 统计分析");
  await expect(title.getByRole("heading")).toHaveCSS("font-size", await project.evaluate(el => getComputedStyle(el).fontSize));
  await expect(project).toHaveAttribute("href", "/?view=project&projectId=flare-lab");
  await project.click();
  await expect(page).toHaveURL(/view=project/);
  await expect(page).toHaveURL(/projectId=flare-lab/);
  await expect(page.getByRole("main", { name: "课题主页" }).getByRole("heading", { name: "耀斑预报" })).toBeVisible();
});

test("会话标题与左栏一致，保留任务编号并隐藏分支标记", async ({ page }) => {
  await installProjectHomeBackend(page);
  const id = "00000000-0000-4000-8000-000000000101";
  const title = "TASK-12 [SWARM-2·median_branch] 中位数分支：末项改值后的稳健性检验";
  const expected = "TASK-12 中位数分支：末项改值后的稳健性检验";
  await page.route("**/be/api/codex/threads/list*", route => route.fulfill({ json: {
    threads: [{ id, title, cwd: "/workspace/projects/flare-lab/runs/test" }],
  } }));
  await page.goto(`/?threadId=${id}`);
  await expect(page.locator('.thread-list-open[aria-current="true"] .thread-list-title')).toHaveText(expected);
  const header = page.locator(".chat-thread-title");
  await expect(header.getByRole("link", { name: "耀斑预报" })).toBeVisible();
  await expect(header.getByRole("heading")).toHaveText(expected);
  await expect(header.getByRole("heading")).toHaveAttribute("title", expected);
});

test("窄屏长项目名和长标题各自截断，工作区开关仍可用", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await installProjectHomeBackend(page);
  const id = "00000000-0000-4000-8000-000000000101";
  const name = "太阳物理跨年度多波段耀斑观测与预报评估";
  const title = "跨年度活动区多波段观测结果和预报模型误差对比分析";
  await page.route("**/api/projects", route => route.fulfill({ json: { projects: [{ id: "flare-lab", name }] } }));
  await page.route("**/be/api/codex/threads/list*", route => route.fulfill({ json: { threads: [{ id, title }] } }));
  await page.route("**/api/workspace?*", route => route.fulfill({ json: { dir: "/workspace/projects/flare-lab/runs/test" } }));
  await page.goto(`/?threadId=${id}`);
  const header = page.locator(".chat-thread-title");
  for (const item of [header.getByRole("link", { name }), header.getByRole("heading", { name: title })]) {
    await expect(item).toBeInViewport();
    expect(await item.evaluate(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth)).toBe(true);
  }
  await page.getByTestId("workspace-sidebar-toggle").click();
  await expect(page.getByRole("tab", { name: "新标签页" })).toBeVisible();
  await page.getByRole("tabpanel", { name: "新标签页" }).getByRole("button", { name: "任务", exact: true }).click();
  await expect(page.getByRole("tab", { name: "任务" })).toBeVisible();
});

test("右侧课题资源保持原位，左栏输入框上滑吸顶后仍能滚动最近会话", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const { homeState } = await installProjectHomeBackend(page);
  homeState.extraThreads = Array.from({ length: 7 }, (_, i) => ({
    id: `00000000-0000-4000-8000-00000000011${i}`,
    title: `预报实验 ${i + 1}`,
    status: "idle",
    updated_at: "2026-02-28T10:00:00Z",
  }));
  const home = await openProject(page);
  const form = home.locator("form").filter({ has: page.getByLabel("课题新会话") });
  const tools = home.getByRole("complementary", { name: "课题资源" });
  const recent = home.getByRole("heading", { name: "最近会话" });
  const top = async (locator) => (await locator.boundingBox()).y;
  const toolbar = await home.locator("header").boundingBox();
  const start = await form.boundingBox();
  const initialTools = await top(tools);
  expect(Math.abs(initialTools - start.y)).toBeLessThan(1);

  await tools.getByRole("button", { name: /课题文件/ }).hover();
  await page.mouse.wheel(0, 300);
  await page.mouse.move(start.x + 50, start.y + start.height + 40);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => top(form)).toBeCloseTo(start.y - 60, 0);
  expect(await top(tools)).toBe(initialTools);

  await page.mouse.wheel(0, 130);
  const toolbarBottom = toolbar.y + toolbar.height;
  await expect.poll(() => top(form)).toBeLessThanOrEqual(toolbarBottom + 16);
  const pinned = await top(form);
  expect(pinned).toBeGreaterThanOrEqual(toolbarBottom);
  const previousRecent = await top(recent);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => top(recent)).toBeLessThan(previousRecent);
  await expect(home.getByText("预报实验 7")).toBeInViewport();
  expect(await top(form)).toBe(pinned);
  expect(await top(tools)).toBe(initialTools);

  await page.mouse.wheel(0, -800);
  await expect.poll(() => top(form)).toBe(start.y);
  expect(await top(tools)).toBe(initialTools);

  await page.setViewportSize({ width: 1280, height: 540 });
  const lastTool = tools.getByRole("button", { name: /并行研究/ });
  await expect(lastTool).toBeInViewport({ ratio: 1 });
});

test("课题主页突出新会话、成果和最近会话，指令与高级设置按需打开", async ({ page }) => {
  const { homeState } = await installProjectHomeBackend(page);
  const home = await openProject(page);
  await expect(home.getByText("AR 13842 统计分析")).toBeVisible();
  await expect(home.getByText(/tokens|## pinned|SWARM-3|JW-12|前缀指纹|projects\//i)).toHaveCount(0);
  await expect(home.getByLabel("课题章程编辑器")).toHaveCount(0);
  await home.getByRole("button", { name: /课题指令/ }).click();
  const instructions = home.getByRole("complementary", { name: "课题指令" });
  await instructions.getByLabel("课题章程编辑器").fill("## pinned\n- 严格按 NOAA AR 编号切分。");
  await instructions.getByRole("button", { name: "保存指令" }).click();
  await expect(instructions).toBeHidden();
  expect(homeState.instructions).toContain("严格按 NOAA");
  await home.getByRole("button", { name: "高级设置" }).click();
  const settings = home.getByRole("complementary", { name: "高级设置" });
  await expect(settings.getByText("含 ## pinned 优先块")).toBeVisible();
  await expect(settings.getByText("常驻上下文（每轮稳定注入）")).toBeVisible();
  await expect(settings.getByText("按需检索池（Wiki / 文献库 / 项目文件）")).toBeVisible();
  await expect(settings.getByText("18 条")).toBeVisible();
  await expect(settings.getByText("64 篇")).toBeVisible();
  await settings.getByRole("button", { name: "16K" }).click();
  await expect.poll(() => homeState.context_budget_tokens).toBe(16000);
  await settings.getByRole("button", { name: "预览注入前缀" }).click();
  const prefix = home.getByRole("complementary", { name: /稳定系统前缀预览/ });
  await expect(prefix.getByText(/严格按 NOAA AR 编号切分/)).toBeVisible();
  await prefix.getByRole("button", { name: "返回高级设置" }).click();
  await settings.getByRole("button", { name: "关闭" }).click();
  await home.getByRole("button", { name: "预览 benchmark_summary.md" }).click();
  const preview = home.getByRole("complementary", { name: "benchmark_summary.md" });
  await expect(preview.getByText("0.782")).toBeVisible();
  await preview.getByRole("button", { name: "关闭" }).click();
  await home.getByRole("button", { name: "添加或引用资料" }).click();
  await page.getByRole("menuitem", { name: "在此课题新建会话" }).click();
  await expect(page.getByRole("button", { name: "选择项目工作区" })).toContainText("耀斑预报");
});

test("参考资料仍可编辑和切换，课题记忆、任务和并行研究独立查看", async ({ page }) => {
  await installProjectHomeBackend(page);
  const home = await openProject(page);
  await home.getByRole("button", { name: /参考资料/ }).click();
  const library = home.getByRole("complementary", { name: "参考资料", exact: true });
  await library.getByRole("button", { name: "添加参考资料" }).click();
  const add = home.getByRole("complementary", { name: "添加参考资料" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await add.getByRole("button", { name: /基线指标表/ }).click();
  await add.getByLabel("资料标题 *").fill("24h M+ 基线对照表");
  await add.getByLabel("一句话摘要 / 口径说明（可选）").fill("2010–2024 盲测基线");
  await add.getByRole("button", { name: /添加到基线指标表/ }).click();
  await expect(add).toBeHidden();
  await expect(library.getByText("24h M+ 基线对照表")).toBeVisible();
  await library.getByRole("button", { name: "将“24h M+ 基线对照表”切换为按需检索" }).click();
  await expect(library.getByRole("button", { name: "按需使用 (1)" })).toBeVisible();
  await library.getByRole("button", { name: "关闭" }).click();
  for (const [title, content] of [["课题任务", "JW-12"], ["并行研究", "SWARM-3"], ["课题记忆", "始终使用 UTC"]]) {
    await home.getByRole("button", { name: new RegExp(title) }).click();
    const panel = home.getByRole("complementary", { name: title });
    await expect(panel.getByText(content)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(home.getByLabel("课题新会话")).toBeVisible();
    await expect(panel.getByText("其他课题记忆")).toHaveCount(0);
    if (title === "并行研究") await expect(panel.getByText("1/2 分支收敛")).toBeVisible();
    await panel.getByRole("button", { name: "关闭" }).click();
  }
});

test("从课题主页引用共享文件并回车，只向新的课题会话发送一次", async ({ page }) => {
  const { bindings, turns } = await installProjectHomeBackend(page, { configured: true });
  const home = await openProject(page);
  const composer = home.getByLabel("课题新会话");
  await expect(home.getByRole("button", { name: "发送课题消息" })).toBeDisabled();
  await composer.fill("检查字段");
  await composer.press("Shift+Enter");
  await home.getByRole("button", { name: /课题文件/ }).click();
  const files = home.getByRole("complementary", { name: "课题文件" });
  await files.getByRole("button", { name: "引用" }).click();
  await expect(composer).toHaveValue("检查字段\n");
  await expect(home.getByRole("listitem").getByText("sharp_dictionary.md")).toBeVisible();
  await composer.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(bindings[0].projectId).toBe("flare-lab");
  expect(turns[0].threadId).toBe(bindings[0].threadId);
  expect(turns[0].text).toContain("检查字段\n\nWorkspace files uploaded for this request:\n- /inputs/sharp_dictionary.md");
  await expect(page).toHaveURL(/threadId=/);
  expect(turns).toHaveLength(1);
});

test("窄屏下能搜索会话，未配置模型时保留新会话草稿", async ({ page }) => {
  const { turns } = await installProjectHomeBackend(page);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/?view=project&projectId=flare-lab");
  const home = page.getByRole("main", { name: "课题主页" });
  await home.getByRole("button", { name: "搜索课题会话" }).click();
  const search = home.getByRole("complementary", { name: "搜索课题会话" });
  await search.getByRole("searchbox").fill("不存在");
  await expect(search.getByText("没有匹配的会话。")).toBeVisible();
  await search.getByRole("searchbox").fill("13842");
  await expect(search.getByText("AR 13842 统计分析")).toBeVisible();
  await search.getByRole("button", { name: "关闭" }).click();
  expect(await home.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await home.getByRole("button", { name: "高级设置" }).click();
  const advanced = home.getByRole("complementary", { name: "高级设置" });
  await expect(advanced).toBeVisible();
  expect(await advanced.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await advanced.getByRole("button", { name: "关闭" }).click();
  await home.getByRole("button", { name: "引用「benchmark_summary.md」" }).click();
  await expect(home.getByText("benchmark_summary.md", { exact: true })).toHaveCount(2);
  expect(await home.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await home.getByLabel("课题新会话").fill("汇总预报进展");
  await home.getByRole("button", { name: "发送课题消息" }).click();
  await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("汇总预报进展");
  await expect(page.getByLabel("已附加文件")).toContainText("benchmark_summary.md");
  expect(turns).toHaveLength(0);
});

test("连续拖入成果和已有会话，去重、删除、再拖入后发送真实附件", async ({ page }) => {
  const { uploads, turns, bindings } = await installProjectHomeBackend(page, { configured: true });
  const home = await openProject(page);
  const input = home.getByLabel("课题新会话");
  const file = home.getByRole("button", { name: "预览 benchmark_summary.md" });
  const thread = home.getByRole("button", { name: /AR 13842 统计分析/ }).first();
  const chips = home.getByRole("list", { name: "已引用的上下文" });
  await input.fill("结合两份资料，检查统计方法");
  await file.dragTo(input);
  await expect(chips.getByText("benchmark_summary.md")).toBeVisible();
  await file.dragTo(input);
  await expect(chips.getByRole("listitem")).toHaveCount(1);
  await thread.dragTo(input);
  await expect(chips.getByText("AR 13842 统计分析")).toBeVisible();
  await chips.getByRole("button", { name: "移除引用「benchmark_summary.md」" }).click();
  await expect(chips.getByRole("listitem")).toHaveCount(1);
  await file.dragTo(input);
  await expect(input).toHaveValue("结合两份资料，检查统计方法");
  expect(uploads).toHaveLength(0);
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(uploads).toHaveLength(1);
  expect(uploads[0].threadId).toBe(turns[0].threadId);
  expect(bindings.every(binding => binding.projectId === "flare-lab" && binding.threadId === turns[0].threadId)).toBe(true);
  expect(uploads[0].files).toHaveLength(2);
  const [transcript, original] = uploads[0].files;
  expect(transcript.text).toContain("## 金乌 bot\n\nTASK-6 核对评估协议");
  expect(transcript.text).not.toContain("任务上下文 JSON");
  expect(transcript.text).toContain("## 用户\n\n如何选择评估窗口？");
  expect(transcript.text).toContain("统一使用 24 小时窗口");
  expect(transcript.text).not.toContain("工具调用详情");
  expect(original.text).toContain("0.782");
  expect(turns[0].text).toContain("结合两份资料，检查统计方法");
  expect(turns[0].text).toContain("/inputs/会话 - AR 13842 统计分析.md");
  expect(turns[0].text).toContain("/inputs/benchmark_summary.md");
  await expect(page).toHaveURL(/threadId=/);
  expect(turns).toHaveLength(1);
});

test("引用的会话为空时保留草稿，不发送不完整的内容", async ({ page }) => {
  const { uploads, turns } = await installProjectHomeBackend(page, { configured: true, empty: true });
  const home = await openProject(page);
  await home.getByRole("button", { name: "引用「AR 13842 统计分析」" }).click();
  const input = home.getByLabel("课题新会话");
  await input.fill("继续刚才的分析");
  await input.press("Enter");
  await expect(page.getByText(/还没有可引用的对话/)).toBeVisible();
  await expect(input).toHaveValue("继续刚才的分析");
  expect(uploads).toHaveLength(0);
  expect(turns).toHaveLength(0);
  await home.getByRole("button", { name: "移除引用「AR 13842 统计分析」" }).click();
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0].text).toBe("继续刚才的分析");
});

test("附件上传失败时保留草稿，禁止自动发出缺少上下文的消息", async ({ page }) => {
  const { turns } = await installProjectHomeBackend(page, { configured: true, failUpload: true });
  const home = await openProject(page);
  await home.getByRole("button", { name: "引用「benchmark_summary.md」" }).click();
  await home.getByLabel("课题新会话").fill("核对数值");
  await home.getByRole("button", { name: "发送课题消息" }).click();
  await expect(page.getByText("测试上传错误")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "消息" })).toHaveValue("核对数值");
  expect(turns).toHaveLength(0);
});

test("课题侧边栏与输入框并排，文件预览支持返回、拖放和切换资源", async ({ page }) => {
  await installProjectHomeBackend(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const home = await openProject(page);
  const composer = home.getByLabel("课题新会话");
  await composer.fill("核对统计口径");
  await home.getByRole("button", { name: /课题文件/ }).click();
  const files = home.getByRole("complementary", { name: "课题文件" });
  const file = files.getByRole("button", { name: /sharp_dictionary.md/ });
  await expect(files).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const [inputBox, panelBox] = await Promise.all([composer.boundingBox(), files.boundingBox()]);
  expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(panelBox.x);
  await file.dragTo(composer);
  await expect(home.getByRole("list", { name: "已引用的上下文" })).toContainText("sharp_dictionary.md");
  await expect(files).toBeVisible();
  await expect(files.getByRole("button", { name: "已引用" })).toBeDisabled();
  await file.click();
  const preview = home.getByRole("complementary", { name: "sharp_dictionary.md" });
  await expect(preview.getByText("0.782")).toBeVisible();
  await expect(preview.getByRole("link", { name: "下载" })).toHaveAttribute("href", /download=1/);
  await expect(preview.getByRole("button", { name: "已引用" })).toBeDisabled();
  await composer.fill("改一下问题");
  await preview.getByRole("button", { name: "返回课题文件" }).click();
  await expect(files).toBeVisible();
  await files.getByRole("button", { name: "切换课题资源" }).click();
  await page.getByRole("menuitem", { name: "课题任务" }).click();
  await expect(home.getByRole("complementary", { name: "课题任务" })).toContainText("JW-12");
  await page.keyboard.press("Escape");
  await expect(home.getByRole("complementary", { name: "课题资源" })).toBeVisible();
  await expect(composer).toHaveValue("改一下问题");
  await home.getByRole("button", { name: "预览 benchmark_summary.md" }).click();
  const output = home.getByRole("complementary", { name: "benchmark_summary.md" });
  await expect(home.getByRole("button", { name: "预览 benchmark_summary.md" })).toHaveAttribute("aria-current", "true");
  await output.getByRole("button", { name: "引用" }).click();
  await expect(output).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(composer).toHaveValue("改一下问题");
  await expect(home.getByRole("list", { name: "已引用的上下文" }).getByRole("listitem")).toHaveCount(2);
  await output.getByRole("button", { name: "关闭侧边栏" }).click();
  await expect(output).toBeHidden();
});

test("窄屏侧边栏可以返回列表，引用后回到原来草稿", async ({ page }) => {
  await installProjectHomeBackend(page);
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/?view=project&projectId=flare-lab");
  const home = page.getByRole("main", { name: "课题主页" });
  const input = home.getByLabel("课题新会话");
  await input.fill("检查表头");
  await home.getByRole("button", { name: /课题文件/ }).click();
  const files = home.getByRole("complementary", { name: "课题文件" });
  await files.getByRole("button", { name: /sharp_dictionary.md/ }).click();
  const preview = home.getByRole("complementary", { name: "sharp_dictionary.md" });
  await expect(preview.getByText("0.782")).toBeVisible();
  expect(await preview.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(files).toBeVisible();
  await files.getByRole("button", { name: "引用" }).click();
  await expect(input).toHaveValue("检查表头");
  await expect(input).toBeFocused();
  await expect(home.getByRole("list", { name: "已引用的上下文" })).toContainText("sharp_dictionary.md");
});

test("课题首条消息可以按顺序点名多位专家，直接在当前会话协作", async ({ page }) => {
  const { bindings, turns } = await installProjectHomeBackend(page, { configured: true });
  const home = await openProject(page);
  await expect(home.getByText(/作战室/)).toHaveCount(0);
  const input = home.getByLabel("课题新会话");
  await input.fill("@");
  await home.getByRole("group", { name: "引用类型" }).getByRole("button", { name: "专家" }).click();
  await expect(home.getByRole("option")).toHaveCount(7);
  await expect(home.getByRole("option", { name: /@Excelidraw/ })).toBeVisible();
  await input.press("Escape");
  await expect(home.getByRole("listbox")).toBeHidden({ timeout: 1500 });
  await expect(input).toHaveValue("@");
  await input.fill("");
  await input.fill("@");
  await input.press("ArrowDown");
  await expect(home.getByRole("option", { name: /@文献/ })).toHaveAttribute("aria-selected", "true");
  await input.press("Enter");
  await expect(input).toHaveValue("@文献 ");
  await input.pressSequentially("@");
  await home.getByRole("option", { name: /@数据/ }).click();
  await expect(input).toHaveValue("@文献 @数据 ");
  expect(turns).toHaveLength(0);
  await input.fill("@文献 @数据 对照样本");
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0].text).toBe("@文献 @数据 对照样本");
  expect(bindings[0].projectId).toBe("flare-lab");
  expect(turns[0].threadId).toBe(bindings[0].threadId);
  await expect(page).toHaveURL(/threadId=/);
});

test("未绑定课题的历史对话默认支持点名，直接在原对话发送", async ({ page }) => {
  const { turns } = await installProjectHomeBackend(page, { configured: true });
  const threadId = "00000000-0000-4000-8000-000000000101";
  await page.route("**/be/api/codex/threads/list*", route => route.fulfill({ json: {
    threads: [{ id: threadId, title: "历史对话", status: "idle", cwd: "/workspace/legacy" }],
  } }));
  await page.route("**/be/api/codex/threads/" + threadId, route => route.fulfill({ json: {
    threadId, thread: { cwd: "/workspace/legacy" }, messages: [],
    items: [{ id: "m1", type: "userMessage", content: [{ type: "text", text: "之前的研究问题" }] }],
  } }));
  await page.route("**/api/workspace?*", route => route.fulfill({ json: {
    dir: "/workspace/legacy", entries: [], truncated: false,
  } }));
  await page.route("**/api/workspace/bind", route => route.fulfill({ json: {
    binding: { threadId, workspace: "/workspace/legacy", legacy: true },
  } }));
  await page.route("**/be/api/codex/subagents/mentions", route => route.fulfill({ json: {
    mentions: [{ name: "统计顾问", alias: "custom-1", description: "核对样本统计" }],
  } }));
  await page.goto("/?threadId=" + threadId);
  await expect(page.locator(".chat-thread-title")).toHaveText("历史对话");
  await expect(page.locator(".chat-thread-title").getByRole("link")).toHaveCount(0);
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await expect(input).toHaveAttribute("placeholder", /邀请专家/);
  await input.fill("@");
  await page.getByRole("option", { name: /@统计顾问/ }).click();
  await expect(input).toHaveValue("@统计顾问 ");
  await input.fill("@统计顾问 复核上条消息的样本");
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0]).toMatchObject({ threadId, cwd: "/workspace/legacy", text: "@统计顾问 复核上条消息的样本" });
  await expect(page).toHaveURL(new RegExp("threadId=" + threadId));
});

test("已有课题会话中专家和文件共用 @ 菜单，中文文件仍按路径引用", async ({ page }) => {
  const { turns } = await installProjectHomeBackend(page, { configured: true });
  await page.route("**/api/workspace?*", (route) => route.fulfill({ json: {
    dir: "/workspace/projects/flare-lab/runs/test",
    entries: [{ name: "数据.csv", path: "数据.csv", type: "file", size: 512, ext: "csv" }],
    truncated: false,
  } }));
  const home = await openProject(page);
  await home.getByRole("button", { name: /AR 13842 统计分析/ }).first().click();
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await expect(input).toHaveAttribute("placeholder", /邀请专家/);
  await input.fill("@数据");
  await expect(page.getByRole("option", { name: /@数据 / })).toBeVisible();
  await expect(page.getByRole("option", { name: /数据\.csv/ })).toBeVisible();
  await input.press("Tab");
  await expect(input).toHaveValue("@数据 ");
  await input.fill("@数据 核对 @数据.csv");
  await page.getByRole("option", { name: /数据\.csv/ }).click();
  await expect(input).toHaveValue('@数据 核对 @"数据.csv" ');
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0].text).toBe('@数据 核对 @"数据.csv"');
  expect(turns[0].threadId).toBe("00000000-0000-4000-8000-000000000101");
});

test("课题首条消息按设置中启用的名单点名", async ({ page }) => {
  await installProjectHomeBackend(page, { configured: true });
  await page.route("**/be/api/codex/subagents/mentions", route => route.fulfill({
    json: { mentions: [{ name: "统计顾问", alias: "custom-1", description: "核对样本统计" }] },
  }));
  const home = await openProject(page);
  const input = home.getByLabel("课题新会话");
  await input.fill("@");
  await home.getByRole("group", { name: "引用类型" }).getByRole("button", { name: "专家" }).click();
  await expect(home.getByRole("option")).toHaveCount(1);
  await home.getByRole("option", { name: /@统计顾问/ }).click();
  await expect(input).toHaveValue("@统计顾问 ");
});

test("课题白板入口与选区草稿都跟随当前课题，草稿不会自动发送", async ({page}) => {
  const { turns } = await installProjectHomeBackend(page, { configured: true });
  await page.goto("/?view=project&projectId=flare-lab&board=peak%2Cstroke-1");
  const home = page.getByRole("main", { name: "课题主页" });
  await expect(home.getByRole("link", { name: "白板" })).toHaveAttribute("href", "/projects/flare-lab/whiteboard");
  await expect(home.getByLabel("课题新会话")).toHaveValue(/白板.*peak,stroke-1/);
  await expect(page).not.toHaveURL(/board=/);
  expect(turns).toHaveLength(0);
});

test("课题首页通过 @ 引用已有会话，首条消息保留原项目和所选会话", async ({ page }) => {
  const { bindings, turns } = await installProjectHomeBackend(page, { configured: true });
  const home = await openProject(page);
  const input = home.getByLabel("课题新会话");
  await input.fill("复核@13842");
  await home.getByRole("option", { name: /AR 13842/ }).click();
  await expect(input).toHaveValue("复核");
  await expect(home.getByRole("list", { name: "引用对象" })).toContainText("AR 13842");
  await input.press("Enter");
  await expect.poll(() => turns.length).toBe(1);
  expect(bindings[0].projectId).toBe("flare-lab");
  expect(turns[0].text).toContain("复核\n\n引用内容：\n> 对象引用：");
  expect(turns[0].text).toContain('"id":"00000000-0000-4000-8000-000000000101"');
});
