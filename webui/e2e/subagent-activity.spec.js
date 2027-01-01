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

async function installMockCodexBackend(page, baseURL, items = SUBAGENT_CODEX_ITEMS) {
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
      if (apiPath === "/api/codex/subagents/mentions") {
        return json({ mentions: [
          { name: "文献", alias: "literature", description: "检索文献" },
          { name: "数据", alias: "data", description: "分析数据" },
        ] });
      }
      if (apiPath === `/api/codex/threads/${THREAD_ID}`) {
        return json({
          thread: { reasoningEffort: "medium" },
          messages: [],
          items,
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

async function expectPortraitsAtBubbleBottom(page) {
  const speakers = page.locator("[data-jw-chat-scroll-root] .group-speaker");
  await expect.poll(() => speakers.evaluateAll(nodes => nodes.length > 0 && nodes.every(node => {
    const portrait = node.querySelector(".group-portrait");
    if (portrait instanceof HTMLImageElement && !portrait.naturalWidth) return false;
    const avatar = portrait.getBoundingClientRect();
    const bubble = node.querySelector('[data-testid="group-chat-bubble"]').getBoundingClientRect();
    return avatar.height > 0 && avatar.right <= bubble.left && Math.abs(avatar.bottom - bubble.bottom) < 1;
  }))).toBe(true);
}

test("派发由金乌 bot 署名，任务全文直接展开，只有后续用户发言能编辑撤回", async ({ page, baseURL }) => {
  const task = {
    task_id: "assigned-task", dispatch_id: "internal-id", code: "TASK-12", workspace: "/private/run",
    title: "中位数的稳健性", network: false, inputs: ["inputs/样本.csv"],
    description: "## 研究目标\n\n**对照**：原始序列\n\n" + "请保留每组的计算方法。\n\n".repeat(24) + "- 核查第三项",
    instructions: "交付修改前后的差值。",
  };
  const prompt = "请处理以下任务，并把进度和最终结果写回任务卡片。\n\n任务上下文 JSON\n" +
    JSON.stringify(task, null, 2) + "\n\n请先调用 jw_task_get 读取最新任务。";
  await installMockCodexBackend(page, baseURL, [
    { type: "userMessage", id: "dispatch", content: [{ type: "text", text: prompt }] },
    { type: "agentMessage", id: "result", phase: "final_answer", text: "计算完成。" },
    { type: "userMessage", id: "followup", content: "帮我再算一组。" },
  ]);
  await page.setViewportSize({ width: 830, height: 665 });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const bot = chat.locator('[data-speaker="金乌 bot"]');
  await expect(bot.locator(".group-byline")).toContainText("金乌 bot");
  await expect(bot.getByRole("link", { name: "TASK-12" })).toHaveAttribute("href", "?view=tasks&taskId=assigned-task");
  const bubble = bot.locator(".bot-incoming");
  const portrait = bot.locator("img.group-portrait");
  await portrait.scrollIntoViewIfNeeded();
  await expect.poll(() => portrait.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
  const [photo, incoming] = await Promise.all([portrait.boundingBox(), bubble.boundingBox()]);
  expect(photo.x + photo.width).toBeLessThan(incoming.x);
  expect(Math.abs(photo.y - incoming.y)).toBeLessThan(1);
  await expect(bubble.getByRole("heading", { name: task.title })).toBeVisible();
  await expect(bubble.getByRole("heading", { name: "研究目标" })).toBeVisible();
  await expect(bubble.getByRole("list", { name: "任务附件" })).toContainText("样本.csv");
  await expect(bubble.locator("strong")).toHaveText("对照");
  await expect(bubble.getByText("核查第三项")).toBeVisible();
  await expect(bubble.getByText(task.instructions)).toBeVisible();
  await expect(bot).not.toContainText(/任务上下文 JSON|internal-id|workspace|jw_task_get|\/private\/run/);
  await expect(bot.getByRole("button", { name: "复制任务说明" })).toBeVisible();
  await expect(chat.locator(".chat-user-message")).toHaveText("帮我再算一组。");
  for (const name of ["编辑消息", "撤回消息"]) {
    await expect(bot.getByRole("button", { name })).toHaveCount(0);
    await expect(chat.getByRole("button", { name })).toHaveCount(1);
  }
  await page.setViewportSize({ width: 390, height: 780 });
  await page.reload();
  await expect(bubble.getByText(task.instructions)).toBeVisible();
  expect(await chat.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});

test("群聊按发言人展示，点回复能在原草稿继续点名", async ({ page, baseURL }) => {
  const items = structuredClone(SUBAGENT_CODEX_ITEMS);
  const turn = { turnId: "turn-sub-1", status: "completed" };
  items[0].content[0].text = "这几篇耀斑预测论文，哪种方法的效果最好？";
  items[1] = { ...turn, type: "agentMessage", id: "lead", phase: "commentary", text: "我请文献和数据专家一起看，先确认这些结果能不能直接比较。" };
  items[2].prompt = "JINWU_SPECIALIST:research-agent\n金乌邀请 @文献\n核对论文中的预测目标";
  items[3].agentsStates["child-lit-01"].message = "这几篇论文的预测目标不一样。有的预测未来 24 小时内的 M 级及以上耀斑，有的只看 X 级耀斑。";
  items[4].prompt = "JINWU_SPECIALIST:data-analysis-agent\n金乌邀请 @数据\n检查样本划分方式";
  items[4].status = "completed";
  items[4].childItemsByThreadId["child-data-02"].at(-1).status = "completed";
  items.splice(5, 0, {
    ...turn, type: "collabAgentToolCall", id: "wait-data", tool: "wait", receiverThreadIds: ["child-data-02"],
    agentsStates: { "child-data-02": { status: "completed", message: "我核对了测试集。随机划分时，同一个活动区的样本可能同时出现在训练集和测试集里，会高估预测效果。" } },
  });
  items.at(-1).text = "这几篇论文暂时不能直接排名。建议先统一为 **未来 24 小时内的 M 级及以上耀斑**，再用同一批未参与训练的活动区做对比。";
  await installMockCodexBackend(page, baseURL, items);
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const chat = page.locator("[data-jw-chat-scroll-root]");
  const bubbles = chat.getByTestId("group-chat-bubble");
  await expect(bubbles).toHaveCount(4);
  const speakers = () => chat.locator("[data-speaker]").evaluateAll(nodes => nodes.map(n => n.dataset.speaker));
  await expect.poll(speakers).toEqual(["金乌", "文献", "数据", "金乌"]);
  await expect(chat.locator(".group-invitation")).toHaveCount(1);
  await expect(chat.getByText("任务指令")).toHaveCount(0);
  await expect(chat.getByText(/随机划分时/)).toHaveCount(1);
  await expect(chat.getByText(/JINWU_SPECIALIST/)).toHaveCount(0);
  await expect(chat.locator(".group-outgoing")).toBeVisible();
  const taskTab = page.getByRole("tablist", { name: "研究工作区" }).getByRole("tab").first();
  await expect(taskTab).toHaveAccessibleName("任务");
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("inspector-subagent-item")).toHaveCount(2);
  await expectPortraitsAtBubbleBottom(page);
  const capture = async file => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(process.env.PREVIEW_OUT_DIR, file), animations: "disabled" });
  };
  if (process.env.PREVIEW_OUT_DIR) await capture("group-chat.png");
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await input.fill("再帮我确认一下");
  await chat.getByRole("button", { name: "回复 @数据" }).click();
  await expect(input).toHaveValue("再帮我确认一下 @数据 ");
  await expect(input).toBeFocused();
  await input.fill("");
  await page.setViewportSize({ width: 390, height: 1070 });
  await page.reload();
  await expect.poll(speakers).toEqual(["金乌", "文献", "数据", "金乌"]);
  await expect(page.getByRole("button", { name: "打开工作区侧栏" })).toHaveAttribute("aria-expanded", "false");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(bubbles.first()).toBeInViewport();
  await expectPortraitsAtBubbleBottom(page);
  expect(await chat.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  if (process.env.PREVIEW_OUT_DIR) await capture("group-chat-mobile.png");
  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("inspector-subagent-item")).toHaveCount(2);
  await expect(taskTab).toBeInViewport();
  if (process.env.PREVIEW_OUT_DIR) await capture("tasks-mobile.png");
});

test("长报告在专家气泡里展开，失败回执不会被当成专家结论", async ({ page, baseURL }) => {
  const items = structuredClone(SUBAGENT_CODEX_ITEMS);
  items[2].prompt = "JINWU_SPECIALIST:research-agent\n金乌邀请 @文献\n核对指标";
  items[3].agentsStates["child-lit-01"].message = [
    "## 样本说明", ...Array.from({ length: 16 }, (_, i) => "第 " + (i + 1) + " 组数据需要独立验证。"),
    "|指标|含义|\n|---|---|\n|TP|真阳性|",
  ].join("\n\n");
  items[4].prompt = "JINWU_SPECIALIST:custom-1234567890abcdef\n课题专家 @统计顾问\n检查样本";
  items[4].agentsStates["child-data-02"] = { status: "errored", message: "数据文件不存在" };
  items[4].status = "completed";
  await installMockCodexBackend(page, baseURL, items);
  await page.goto(`/?threadId=${THREAD_ID}`);
  const paper = page.locator('[data-speaker="文献"]');
  await paper.getByRole("button", { name: "展开完整回复" }).click();
  await expect(paper.getByRole("table")).toContainText("真阳性");
  await expectPortraitsAtBubbleBottom(page);
  await paper.getByRole("button", { name: "收起回复" }).click();
  await expect(paper.getByRole("button", { name: "展开完整回复" })).toBeVisible();
  const custom = page.locator('[data-speaker="统计顾问"]');
  await expect(custom).toContainText("任务未完成");
  await expect(custom.getByText(/数据文件不存在/)).toHaveCount(1);
  await expect(custom.getByRole("button", { name: /回复/ })).toHaveCount(0);
});

test("课题专家在原会话里署名展示结果，保留可展开的执行过程", async ({ page, baseURL }) => {
  const items = structuredClone(SUBAGENT_CODEX_ITEMS.slice(0, 4));
  items[0].content[0].text = "@文献 整理预测基线";
  items[2].prompt = "JINWU_SPECIALIST:research-agent\n课题专家 @文献\n整理预测基线";
  await installMockCodexBackend(page, baseURL, items);
  await page.goto(`/?threadId=${THREAD_ID}`);
  const card = page.getByTestId("subagent-call-card");
  await expect(card.getByText("@文献", { exact: true })).toBeVisible();
  await expect(card.getByText("金乌邀请")).toHaveCount(0);
  await expect(card.getByText(/已整理 2024/)).toBeVisible();
  await card.getByText("@文献", { exact: true }).click();
  await expect(card.getByText("整理预测基线", { exact: true })).toBeVisible();
  await expect(card.getByText("返回结果")).toBeVisible();
  await expectPortraitsAtBubbleBottom(page);
});

test("没有点名时，会话和活动栏标明金乌邀请的专家和真实任务", async ({ page, baseURL }) => {
  const items = structuredClone(SUBAGENT_CODEX_ITEMS.slice(0, 4));
  items[0].content[0].text = "整理预测基线，对比评估方法";
  items[2].prompt = "JINWU_SPECIALIST:research-agent\n金乌邀请 @文献\n整理预测基线";
  await installMockCodexBackend(page, baseURL, items);
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=activity`);
  const card = page.getByTestId("subagent-call-card");
  await expect(card.getByText("金乌邀请", { exact: true })).toBeVisible();
  await expect(card.getByText("@文献", { exact: true })).toBeVisible();
  await expect(card.getByText(/已整理 2024/)).toBeVisible();
  const row = page.getByTestId("inspector-subagent-item");
  await expect(row).toContainText("@文献 · 金乌邀请");
  await expect(row.getByText("整理预测基线", { exact: true })).toBeVisible();
  await row.click();
  await expect(page.getByRole("tabpanel", { name: "任务" }).getByText("@文献 · 金乌邀请")).toBeVisible();
});

test("多智能体对话默认展开任务，收起后仍可从对话打开任务详情", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockCodexBackend(page, baseURL);

  await page.goto(`/?threadId=${THREAD_ID}`);

  const cards = page.getByTestId("subagent-call-card");
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId("subagent-call-group")).toBeVisible();

  const activityPanel = page.getByRole("tabpanel", { name: /^任务/ });
  await expect(activityPanel).toBeVisible();
  await expect(page.getByRole("tab", { name: /任务.*1 个运行中/ })).toHaveAttribute("aria-selected", "true");
  await expect(activityPanel.getByTestId("inspector-subagent-item")).toHaveCount(2);

  const outDir = process.env.PREVIEW_OUT_DIR;
  if (outDir) {
    await page.screenshot({
      path: path.join(outDir, "subagent-ui-overview.png"),
      animations: "disabled",
      fullPage: false,
    });
  }

  const running = activityPanel.getByRole("button", { name: /^运行中/ });
  await running.click();
  await expect(running).toHaveAttribute("aria-pressed", "true");
  await expect(activityPanel.getByTestId("inspector-subagent-item")).toHaveCount(1);
  await expect(activityPanel.getByTestId("inspector-subagent-item")).toContainText("solar-data-analyst");

  // Click "查看详情" on the completed sub-agent card to jump straight to its detail view.
  await page.getByRole("button", { name: "关闭工作区侧栏" }).click();
  await expect(activityPanel).toBeHidden();
  await expect(page.getByRole("button", { name: "打开工作区侧栏" })).toHaveAttribute("aria-expanded", "false");
  await cards.first().getByRole("button", { name: "查看详情", exact: true }).click();
  await expect(activityPanel.getByRole("button", { name: "返回列表" })).toBeVisible();
  await expect(activityPanel.getByText("SolarFormer")).toBeVisible();

  // Also expand the first card in the main chat to show expanded state in screenshot 2.
  await cards.first().getByText("literature-reviewer").click();
  await expect(cards.first().getByText("任务指令")).toBeVisible();

  if (outDir) {
    await page.screenshot({
      path: path.join(outDir, "subagent-ui-detail.png"),
      animations: "disabled",
      fullPage: false,
    });
  }
});
