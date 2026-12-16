import { test, expect } from "@playwright/test";
import path from "node:path";

const THREAD_ID = "00000000-0000-4000-8000-000000000099";

const NOW = Date.now();
const SUBAGENT_CODEX_ITEMS = [
  {
    type: "userMessage",
    id: "u-sub-1",
    turnId: "turn-sub-1",
    content: [
      {
        type: "text",
        text: "请并行调研 2024–2026 年太阳耀斑预报基线方法，并分析最新 AR 13664 的 X 级耀斑光变曲线特征。",
      },
    ],
    status: "completed",
    completedAtMs: NOW - 45_000,
  },
  {
    type: "reasoning",
    id: "r-sub-1",
    turnId: "turn-sub-1",
    summary: ["该任务可以拆分为文献检索与观测数据分析两个并行子任务，分别委派给子 Agent 执行。"],
    status: "completed",
    completedAtMs: NOW - 43_000,
  },
  {
    type: "collabAgentToolCall",
    id: "spawn-lit",
    turnId: "turn-sub-1",
    tool: "spawnAgent",
    receiverThreadIds: ["child-lit-01"],
    prompt:
      "JINWU_SPECIALIST:literature-reviewer\n检索 2024-2026 年太阳耀斑预测（SDO/HMI 磁图 + 深度学习）代表论文，汇总 TSS/HSS 指标与公开数据集。",
    agentsStates: {
      "child-lit-01": { status: "running", message: null },
    },
    status: "completed",
    startedAtMs: NOW - 42_000,
  },
  {
    type: "collabAgentToolCall",
    id: "wait-lit",
    turnId: "turn-sub-1",
    tool: "wait",
    receiverThreadIds: ["child-lit-01"],
    childItemsByThreadId: {
      "child-lit-01": [
        {
          type: "reasoning",
          id: "lit-r1",
          summary: ["优先检索 ADS 与 arXiv 中 2024-2026 年使用 SHARP/HMI 磁图的耀斑预报论文。"],
        },
        {
          type: "mcpToolCall",
          id: "lit-t1",
          tool: "ads_search",
          status: "completed",
          arguments: { query: "solar flare prediction SDO HMI deep learning 2024..2026" },
          result: "Found 18 peer-reviewed papers (ApJ, A&A, RAA).",
        },
        {
          type: "mcpToolCall",
          id: "lit-t2",
          tool: "extract_metrics",
          status: "completed",
          arguments: { metrics: ["TSS", "HSS", "Brier"] },
          result: "Extracted benchmark table for 6 baseline models.",
        },
      ],
    },
    agentsStates: {
      "child-lit-01": {
        status: "completed",
        message:
          "已整理 2024–2026 年 6 篇代表工作：\n\n- **SolarFormer (2025, ApJ)**：24h M+ 耀斑预报 `TSS = 0.84`，`HSS = 0.62`\n- **MagGraph-Net (2025, A&A)**：基于活动区磁通拓扑图，X 级耀斑 `TSS = 0.88`\n- **SWAN-SF v2 基线**：多模态光球矢量磁图 + EUV 序列融合显著降低虚警率。",
      },
    },
    status: "completed",
    completedAtMs: NOW - 16_000,
  },
  {
    type: "collabAgentToolCall",
    id: "spawn-data",
    turnId: "turn-sub-1",
    tool: "spawnAgent",
    receiverThreadIds: ["child-data-02"],
    prompt:
      "JINWU_SPECIALIST:solar-data-analyst\n下载并分析活动区 AR 13664 在 2024-05-14 的 GOES XRS 软 X 射线通量与 HMI 磁通量演化。",
    childItemsByThreadId: {
      "child-data-02": [
        {
          type: "reasoning",
          id: "data-r1",
          summary: ["先拉取 GOES-16 XRS 1 分钟级数据，再计算峰值通量与上升时标。"],
        },
        {
          type: "commandExecution",
          id: "data-c1",
          command: "python scripts/fetch_goes_xrs.py --region AR13664 --date 2024-05-14",
          status: "completed",
          aggregatedOutput: "Saved goes_xrs_20240514.csv (1440 rows, peak X8.7 at 16:51 UT)",
        },
        {
          type: "commandExecution",
          id: "data-c2",
          command: "python scripts/plot_flare_lightcurve.py --input goes_xrs_20240514.csv",
          status: "inProgress",
          aggregatedOutput: "Computing magnetic flux gradient and rendering figure...",
        },
      ],
    },
    agentsStates: {
      "child-data-02": { status: "running", message: null },
    },
    status: "inProgress",
    startedAtMs: NOW - 15_000,
  },
  {
    type: "agentMessage",
    id: "a-sub-1",
    turnId: "turn-sub-1",
    phase: "final_answer",
    text: "已启动两个子 Agent 并行处理：\n\n1. **文献调研（literature-reviewer）** 已完成，汇总了 2024–2026 年太阳耀斑预报代表模型与 TSS/HSS 基准指标。\n2. **观测数据分析（solar-data-analyst）** 正在绘制 AR 13664（X8.7 级耀斑）的 GOES 光变曲线与磁通量演化图，完成后将整合最终分析结论。",
    status: "completed",
    completedAtMs: NOW - 2_000,
  },
];

async function installMockCodexBackend(page, baseURL) {
  const origin = new URL(baseURL).origin;
  const backendPrefix = "/be";
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();
    const json = (body) => route.fulfill({ status: 200, json: body });

    if (url.origin !== origin) {
      return route.abort("blockedbyclient");
    }
    if (pathname.startsWith(backendPrefix)) {
      const apiPath = pathname.slice(backendPrefix.length);
      if (apiPath === "/api/runtime-status") {
        return json({
          backendReady: true,
          canSend: true,
          elapsedMs: 0,
          agentRuntime: "codex",
          codexReady: true,
        });
      }
      if (apiPath === "/ok") return json({ ok: true });
      if (apiPath === "/info") {
        return json({
          version: "0.1.9",
          agent_runtime: "codex",
          codex: { ready: true },
        });
      }
      if (apiPath === "/api/codex/status") {
        return json({ ready: true, running: true });
      }
      if (apiPath === `/api/codex/threads/${THREAD_ID}`) {
        return json({
          thread: { reasoningEffort: "medium" },
          messages: [],
          items: SUBAGENT_CODEX_ITEMS,
          turnStatuses: { "turn-sub-1": "completed" },
          activeTurnId: null,
          tokenUsage: null,
          pendingApprovals: [],
          goal: null,
          events: [],
          threadId: THREAD_ID,
          rootThreadId: THREAD_ID,
          branches: [],
          messageBranches: [],
        });
      }
      if (apiPath === `/api/codex/threads/${THREAD_ID}/events`) {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          headers: { "Cache-Control": "no-cache" },
          body: "retry: 5000\n\n",
        });
      }
      if (apiPath === "/api/codex/threads/list") {
        return json({
          threads: [
            {
              id: THREAD_ID,
              updatedAt: Math.floor(NOW / 1000),
              status: "idle",
              title: "太阳耀斑预报调研与 AR 13664 分析",
              description: "",
              pinned: false,
              needsUserInput: false,
            },
          ],
        });
      }
      if (/^\/api\/codex\/threads\/[^/]+\/metadata$/.test(apiPath)) {
        return json({ modelOverride: null });
      }
      if (apiPath === "/api/codex/branches") {
        return json({
          threadId: THREAD_ID,
          rootThreadId: THREAD_ID,
          branches: [],
          messageBranches: [],
        });
      }
      if (apiPath === "/api/cron/runs") return json({ records: [], hasMore: false });
      if (apiPath === "/api/bot") {
        return json({
          bot: {
            thread_id: "bot-fixture",
            title: "金乌 bot",
            kind: "bot",
            status: "idle",
            has_conversation: false,
            paused: false,
          },
        });
      }
      if (apiPath === "/api/tasks/changes") return json({ revision: 0, changed: false });
      if (["/api/tasks", "/api/tasks/conversations"].includes(apiPath)) {
        return json({ items: [], next_cursor: null, total: 0, workspace_revision: 0 });
      }
      if (apiPath === "/assistants/search") {
        return json([{ assistant_id: "jw-1", graph_id: "JW", name: "JW" }]);
      }
      if (apiPath === "/threads/search") {
        return json([
          {
            thread_id: THREAD_ID,
            created_at: new Date(NOW - 60_000).toISOString(),
            updated_at: new Date(NOW).toISOString(),
            status: "idle",
            metadata: { graph_id: "JW", title: "太阳耀斑预报调研与 AR 13664 分析" },
            values: { messages: [] },
            interrupts: {},
          },
        ]);
      }
      if (apiPath === "/api/projects") return json({ projects: [] });
      if (apiPath === "/api/models/managed") return json({ models: [], accounts: [] });
      if (apiPath === "/api/auth/me") return route.fulfill({ status: 404, json: {} });
      return json({});
    }
    return route.continue();
  });
}

test("surfaces sub-agent cards in chat output and links with the Sub-Agent Activity sidebar tab", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockCodexBackend(page, baseURL);

  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=activity`);

  const cards = page.getByTestId("subagent-call-card");
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId("subagent-call-group")).toBeVisible();

  const activityPanel = page.getByRole("tabpanel", { name: /子 Agent 活动/ });
  await expect(activityPanel).toBeVisible();
  await expect(activityPanel.getByTestId("inspector-subagent-item")).toHaveCount(2);

  const outDir = process.env.PREVIEW_OUT_DIR;
  if (outDir) {
    await page.screenshot({
      path: path.join(outDir, "subagent-ui-overview.png"),
      fullPage: false,
    });
  }

  // Click "查看详情" on the completed sub-agent card to jump straight to its detail view.
  await cards.first().getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(activityPanel.getByRole("button", { name: "返回列表" })).toBeVisible();
  await expect(activityPanel.getByText("SolarFormer")).toBeVisible();

  // Also expand the first card in the main chat to show expanded state in screenshot 2.
  await cards.first().getByText("literature-reviewer").click();
  await expect(cards.first().getByText("任务指令")).toBeVisible();

  if (outDir) {
    await page.screenshot({
      path: path.join(outDir, "subagent-ui-detail.png"),
      fullPage: false,
    });
  }
});
