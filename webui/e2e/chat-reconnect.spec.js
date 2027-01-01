import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000001";
const RUN_ID = "00000000-0000-4000-8000-000000000002";
const HUMAN = {
  id: "question-1",
  type: "human",
  content: "请整理离线证据报告。",
};
const OLD_HUMAN = {
  id: "question-old",
  type: "human",
  content: "第一版问题。",
};
const NEW_HUMAN = {
  id: "question-new",
  type: "human",
  content: "第二版问题。",
};
const CHUNKS = Array.from({ length: 1000 }, (_, index) =>
  index === 0
    ? "# 离线回放报告\n\n"
    : index === 999
    ? "\n\n回放完成（1000块）"
    : "证"
);
const REPORT = CHUNKS.join("");
const ANSWER = { id: "answer-1", type: "ai", content: REPORT };
const ROUTER_OUTPUT = '{"mode":"full_research","task_intent":"general"}';
const SSE_TIME = 1_700_000_000_000;
const sseId = (offset) => `${SSE_TIME + offset}-0`;
const messageSseId = (index) => sseId(2 + Math.floor(index / 3));
const PROJECT_INPUT_PATH = "/project/data/solar/cycles.txt";
const PROJECT_INPUT_CONTENT =
  "registered solar data\nsource: isolated fixture\n";
const PROJECT_ANSWER = {
  id: "answer-project-input",
  type: "ai",
  content: `## 观测摘要\n\n登记输入：\`${PROJECT_INPUT_PATH}\`\n\n- 来源已登记\n\n| 观测 | 状态 |\n| --- | --- |\n| HMI | 可读 |`,
};
const ACTIVITY_TOOL_CALL = {
  id: "activity-tool-call",
  type: "ai",
  content: "",
  additional_kwargs: {
    tool_calls: [
      {
        id: "activity-tool-1",
        type: "function",
        function: {
          name: "execute",
          arguments: JSON.stringify({ command: "cat cycles.txt" }),
        },
      },
    ],
  },
};
const ACTIVITY_TOOL_RESULT = {
  id: "activity-tool-result",
  type: "tool",
  tool_call_id: "activity-tool-1",
  content: "cycles fixture output",
};
const ACTIVITY_PROGRESS = {
  id: "activity-progress",
  type: "ai",
  content: "先检查输入文件。",
};
const ACTIVITY_ANSWER = {
  id: "activity-answer",
  type: "ai",
  content: "## 最终总结\n\n输入检查完成。",
};
const CODEX_ITEMS = [
  {
    type: "userMessage",
    id: "codex-user-1",
    turnId: "codex-turn-1",
    content: [{ type: "text", text: HUMAN.content }],
    status: "completed",
    completedAtMs: 1,
  },
  {
    type: "reasoning",
    id: "codex-reasoning-1",
    turnId: "codex-turn-1",
    summary: ["先检查输入。"],
    status: "completed",
    completedAtMs: 2,
  },
  {
    type: "commandExecution",
    id: "codex-command-1",
    turnId: "codex-turn-1",
    command: "cat cycles.txt",
    cwd: "/fixture",
    aggregatedOutput: "cycles fixture output",
    status: "completed",
    completedAtMs: 3,
  },
  {
    type: "agentMessage",
    id: "codex-answer-1",
    turnId: "codex-turn-1",
    text: "## 最终总结\n\n输入检查完成。",
    status: "completed",
    completedAtMs: 4,
  },
];
const CODEX_STREAMING_ITEMS = [
  {
    type: "userMessage",
    id: "codex-streaming-user",
    turnId: "codex-turn-live",
    content: [{ type: "text", text: "检查两项数据。" }],
    status: "completed",
    completedAtMs: 1,
  },
  {
    type: "commandExecution",
    id: "codex-earlier-command",
    turnId: "codex-turn-live",
    command: "cat earlier.txt",
    cwd: "/fixture",
    aggregatedOutput: "earlier trace output",
    status: "completed",
    completedAtMs: 2,
  },
  {
    type: "agentMessage",
    id: "codex-live-update",
    turnId: "codex-turn-live",
    text: "第一项已检查，继续处理第二项。",
    status: "inProgress",
  },
  {
    type: "commandExecution",
    id: "codex-latest-command",
    turnId: "codex-turn-live",
    command: "cat latest.txt",
    cwd: "/fixture",
    status: "running",
  },
];
const CODEX_REGENERATION_ITEMS = [
  {
    type: "userMessage",
    id: "codex-regeneration-user",
    turnId: "codex-regeneration-turn",
    content: [{ type: "text", text: "原始用户问题" }],
    status: "completed",
    completedAtMs: 1,
  },
  {
    type: "agentMessage",
    id: "codex-regeneration-answer",
    turnId: "codex-regeneration-turn",
    phase: "final_answer",
    text: "可安全重生成的最终回答。",
    status: "completed",
    completedAtMs: 2,
  },
];
const observations = new WeakMap();

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    console.log(
      "Isolated backend observations:",
      JSON.stringify(observations.get(page))
    );
  }
  await testInfo.attach("isolated-backend-observations", {
    body: JSON.stringify(observations.get(page), null, 2),
    contentType: "application/json",
  });
});

function checkpoint(id) {
  return { thread_id: THREAD_ID, checkpoint_ns: "", checkpoint_id: id };
}

function snapshot(id, messages, parent = null) {
  return {
    values: { messages, todos: [], files: {}, async_tasks: {} },
    next: [],
    tasks: [],
    checkpoint: checkpoint(id),
    parent_checkpoint: parent ? checkpoint(parent) : null,
    created_at: "2026-01-01T00:00:00.000Z",
    metadata: { source: "loop", step: 1, parents: {} },
  };
}

/**
 * Fetch/SDK application and backend requests are answered in the browser's
 * isolated context. Unknown API routes and non-local traffic fail closed.
 * Native downloads can bypass page interception in Chromium, so download
 * links are inspected and fetched here; server route tests cover attachments.
 */
async function installBackend(
  page,
  baseURL,
  {
    replay = false,
    versions = false,
    projectPreview = false,
    activityTurn = false,
    codex = false,
    codexItems = null,
    codexActiveTurnId = null,
    codexEvents = null,
    codexTokenUsage = null,
    codexBranches = false,
    regenerationFlow = false,
    holdRegeneration = false,
    failRegenerationCleanup = false,
    empty = false,
    extraThreads = 0,
    threadTitle = "隔离回放测试",
    threadActions = false,
    researchJobs = [],
    threadStatus = "idle",
    canonicalThreadId = null,
    editResponseThreadId = null,
    editResponseSnapshot = null,
    managedModels = null,
    dropFirstJoin = false,
    submitStream = false,
  } = {}
) {
  const backendPrefix = "/be";
  const origin = new URL(baseURL).origin;
  const efforts = new Map();
  const observed = {
    joins: [],
    mutations: [],
    turnEfforts: [],
    unexpected: [],
    errors: [],
    projectReads: [],
    submissions: [],
  };
  const regeneration = {
    starts: [],
    cleanup: [],
    release: null,
  };
  let currentCodexItems = codexItems ?? CODEX_ITEMS;
  let selectedBranch = THREAD_ID;
  const childThreadId = "codex-branch-child";
  const branchMetadata = () => ({
    threadId: selectedBranch,
    rootThreadId: THREAD_ID,
    branches: codexBranches ? [
      { branchId: THREAD_ID, threadId: THREAD_ID, parentThreadId: null, messageId: null, kind: "root", createdAt: "2026-12-09T00:00:00Z" },
      { branchId: childThreadId, threadId: childThreadId, parentThreadId: THREAD_ID, messageId: "codex-answer-1", kind: "regeneration", createdAt: "2026-12-09T00:01:00Z" },
    ] : [],
    messageBranches: codexBranches ? ["codex-user-1", "codex-answer-1"].map((messageId) => ({
      messageId,
      branch: selectedBranch,
      branchOptions: [THREAD_ID, childThreadId],
    })) : [],
  });
  const branchSnapshot = () => ({
    messages: [],
    items: selectedBranch === THREAD_ID ? CODEX_ITEMS : CODEX_ITEMS.map((item) =>
      item.id === "codex-answer-1" ? { ...item, text: "分支二的最终回答。" } : item),
    activeTurnId: null,
    pendingApprovals: [],
    events: [],
    ...branchMetadata(),
  });
  const responseSnapshot = (id, text) => ({
    messages: [],
    items: [
      {
        type: "userMessage",
        id: "edited-user-message",
        content: [{ type: "text", text }],
        status: "completed",
      },
      {
        type: "agentMessage",
        id: "edited-agent-message",
        text: "编辑后已切换到新 Codex 会话。",
        status: "completed",
      },
    ],
    activeTurnId: null,
    pendingApprovals: [],
    goal: null,
    events: [],
    ...branchMetadata(),
    threadId: id,
  });
  let releaseCodexEvents;
  const codexEventsReady = codexEvents
    ? new Promise((resolve) => {
        releaseCodexEvents = () => {
          currentCodexItems = [...currentCodexItems, ...codexEvents.map((event) => event.item)];
          resolve();
        };
      })
    : Promise.resolve();
  observations.set(page, observed);
  let persisted = false;
  let streamCompleted = false;
  let submittedHuman;
  let threadMetadata = { graph_id: "JW", title: threadTitle };
  let threadDeleted = false;
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // /auth/me 404s in single-user mode by design; the app tolerates it and
    // the browser logs a resource error that carries no signal.
    const location = message.location()?.url || "";
    if (location.includes("/auth/me")) return;
    observed.errors.push(message.text());
  });

  const root = snapshot("000", []);
  const older = snapshot("001", [OLD_HUMAN], "000");
  const newer = snapshot("002", [NEW_HUMAN], "000");
  const current = () =>
    versions
      ? newer
      : snapshot(
          "003",
          empty || (submitStream && !submittedHuman)
            ? []
            : activityTurn
            ? [
                HUMAN,
                ACTIVITY_TOOL_CALL,
                ACTIVITY_TOOL_RESULT,
                ACTIVITY_PROGRESS,
                ACTIVITY_ANSWER,
              ]
            : projectPreview
            ? [HUMAN, PROJECT_ANSWER]
            : persisted
            ? [submittedHuman ?? HUMAN, ANSWER]
            : [submittedHuman ?? HUMAN]
        );
  const history = () => (versions ? [newer, older, root] : [current()]);
  const thread = () => ({
    thread_id: THREAD_ID,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    status: threadStatus,
    metadata: threadMetadata,
    values: current().values,
    interrupts: {},
  });
  const assistant = {
    assistant_id: "00000000-0000-4000-8000-000000000003",
    graph_id: "JW",
    name: "JW",
    metadata: { created_by: "system" },
    config: {},
    context: {},
    version: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };

  const streamResponse = (lastEventId, drop, headers = {}) => {
    const message = (id, messageId, content, node) => ({
      id,
      event: "messages",
      data: [
        { type: "AIMessageChunk", id: messageId, content },
        { langgraph_node: node, langgraph_checkpoint_ns: "" },
      ],
    });
    const frames = [
      { id: sseId(0), event: "values", data: current().values },
      message(sseId(1), "internal-route", ROUTER_OUTPUT, "research_router.before_agent"),
      ...CHUNKS.slice(0, drop ? 10 : CHUNKS.length).map((content, index) =>
        message(messageSseId(index), ANSWER.id, content, "model")
      ),
    ];
    if (!drop) {
      persisted = true;
      streamCompleted = true;
    }
    return {
      status: 200,
      contentType: "text/event-stream",
      headers: { "Cache-Control": "no-cache", ...headers },
      body: frames
        .filter((frame) => frame.id > lastEventId)
        .map(({ id, event, data }) => `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        .join(""),
    };
  };

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
      const json = (body) => route.fulfill({ status: 200, json: body });

    if (url.origin !== origin) {
      observed.unexpected.push(`${method} ${request.url()}`);
      return route.abort("blockedbyclient");
    }
    if (path.startsWith(backendPrefix)) {
      const apiPath = path.slice(backendPrefix.length);
      if (method === "POST" && apiPath === "/api/codex/chatgpt" && request.postDataJSON()?.action === "status") {
        expect(request.headers()["x-jw-local"]).toBe("1");
        expect(request.postDataJSON()).toEqual({ action: "status" });
        return json({ state: "disconnected" });
      }
      if (method === "GET" && apiPath === "/api/codex/subagents/mentions")
        return json({ mentions: [] });
      if (method === "GET" && apiPath === "/api/background-processes")
        return json({ processes: [] });
      if (method === "GET" && apiPath === "/api/cron/runs")
        return json({ records: [], hasMore: false });
      if (method === "GET" && apiPath === "/api/bot")
        return json({ bot: { thread_id: "bot-fixture", title: "金乌 bot", kind: "bot", status: "idle", has_conversation: false, paused: false } });
      if (method === "GET" && apiPath === "/api/tasks/changes")
        return json({ revision: 0, changed: false });
      if (method === "GET" && ["/api/tasks", "/api/tasks/conversations"].includes(apiPath))
        return json({ items: [], next_cursor: null, total: 0, workspace_revision: 0 });
      if (method === "GET" && /^\/api\/codex\/threads\/[^/]+\/metadata$/.test(apiPath))
        return json({ modelOverride: null });
      if (method === "GET" && apiPath === "/api/codex/branches")
        return json(branchMetadata());
      if (method === "POST" && apiPath === "/api/codex/threads") {
        observed.mutations.push(`${method} ${apiPath}`);
        const body = request.postDataJSON();
        const id = canonicalThreadId || body.threadId;
        return json({
          thread: {
            threadId: id,
            codexThreadId: `codex-${id}`,
            cwd: body.cwd,
            model: body.model ?? null,
            provider: body.provider ?? null,
          },
        });
      }
      if (method === "POST" && apiPath === "/api/codex/messages/edit") {
        observed.mutations.push(`${method} ${apiPath}`);
        const body = request.postDataJSON();
        const id = editResponseThreadId || body.threadId;
        return json({
          threadId: id,
          turnId: "edited-turn",
          ...(editResponseSnapshot
            ? { snapshot: responseSnapshot(id, body.text) }
            : {}),
        });
      }
      if (method === "POST" && apiPath === "/api/codex/turns") {
        observed.mutations.push(`${method} ${apiPath}`);
        observed.turnEfforts.push(efforts.get(request.postDataJSON().threadId));
        return json({
          threadId: request.postDataJSON().threadId,
          turnId: "new-thread-turn",
        });
      }
      if (
        method === "PATCH" &&
        /^\/api\/codex\/threads\/[^/]+\/metadata$/.test(apiPath)
      ) {
        observed.mutations.push(`${method} ${apiPath}`);
        const patch = request.postDataJSON();
        if ("reasoningEffort" in patch) efforts.set(apiPath.split("/")[4], patch.reasoningEffort);
        return json({ ok: true });
      }
      if (
        editResponseThreadId &&
        method === "GET" &&
        apiPath === `/api/codex/threads/${editResponseThreadId}`
      ) {
        return json(responseSnapshot(editResponseThreadId, "编辑后的问题"));
      }
      if (
        canonicalThreadId &&
        method === "GET" &&
        apiPath === `/api/codex/threads/${canonicalThreadId}`
      ) {
        return json({
          thread: { reasoningEffort: efforts.get(canonicalThreadId) },
          messages: [],
          items: [],
          activeTurnId: null,
          pendingApprovals: [],
          goal: null,
          events: [],
          ...branchMetadata(),
          threadId: canonicalThreadId,
        });
      }
      if (
        (editResponseThreadId || canonicalThreadId) &&
        method === "GET" &&
        apiPath === `/api/codex/threads/${editResponseThreadId || canonicalThreadId}/events`
      ) {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: "retry: 5000\n\n",
        });
      }
      if (codexBranches && method === "POST" && apiPath === "/api/codex/branches/select") {
        observed.mutations.push(`${method} ${apiPath}`);
        selectedBranch = request.postDataJSON().branchId;
        return json({ threadId: selectedBranch, snapshot: branchSnapshot() });
      }
      if (codexBranches && method === "GET" && apiPath === `/api/codex/threads/${childThreadId}`)
        return json(branchSnapshot());
      if (codexBranches && method === "GET" && apiPath === `/api/codex/threads/${childThreadId}/events`)
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: "retry: 5000\n\n" });
      if (
        regenerationFlow &&
        method === "POST" &&
        apiPath === "/api/codex/messages/regenerate"
      ) {
        regeneration.starts.push(request.postDataJSON());
        if (holdRegeneration) {
          await new Promise((resolve) => {
            regeneration.release = resolve;
          });
        }
        return json({ threadId: "codex-regeneration-child", turnId: "regeneration-turn" });
      }
      if (
        regenerationFlow &&
        method === "POST" &&
        apiPath === "/api/codex/threads/codex-regeneration-child/regeneration-cleanup"
      ) {
        regeneration.cleanup.push(request.postDataJSON());
        if (failRegenerationCleanup) {
          return json({
            cleanupConfirmed: false,
            error:
              "Regeneration cancellation was not confirmed; its temporary thread may still be running.",
          });
        }
        return json({
          threadId: "codex-regeneration-child",
          turnId: "regeneration-turn",
          interrupted: true,
          deleted: true,
          cleanupConfirmed: true,
        });
      }
      if (method === "GET" && apiPath === `/api/codex/threads/${THREAD_ID}/events`) {
        if (codexEvents) await codexEventsReady;
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          headers: { "Cache-Control": "no-cache" },
          body: [
            "retry: 5000\n\n",
            ...(codexEvents ?? []).map(
              (event, index) =>
                `id: ${index + 1}\ndata: ${JSON.stringify(event)}\n\n`
            ),
          ].join(""),
        });
      }
      if (method === "GET" && apiPath === `/api/codex/threads/${THREAD_ID}`) {
        return json({
          thread: { reasoningEffort: efforts.get(THREAD_ID) },
          researchJobs,
          messages: [],
          items: regenerationFlow ? CODEX_REGENERATION_ITEMS : currentCodexItems,
          turnStatuses: {
            "codex-turn-1": "completed",
            "codex-regeneration-turn": "completed",
          },
          activeTurnId: codexActiveTurnId,
          tokenUsage: codexTokenUsage,
          pendingApprovals: [],
          goal: null,
          events: [],
          ...branchMetadata(),
        });
      }
      if (method === "GET" && apiPath === "/api/codex/threads/list") {
        return json({
          threads: [
            {
              id: THREAD_ID,
              updatedAt: 1_767_206_400,
              status: "idle",
              title: threadTitle,
              description: "",
              pinned: false,
              needsUserInput: false,
            },
          ],
        });
      }
      if (method === "POST" && apiPath === "/api/thread-titles/generate") {
        observed.mutations.push(`${method} ${apiPath}`);
        observed.titleContexts ??= [];
        observed.titleContexts.push(request.postDataJSON());
        return json({ title: "自动生成测试标题" });
      }
      if (method === "POST" && apiPath === "/assistants/search")
        return json([assistant]);
      if (method === "POST" && apiPath === "/threads/search") {
        const primary = thread();
        const more = Array.from({ length: extraThreads }, (_, index) => ({
          ...primary,
          thread_id: `00000000-0000-4000-8000-${String(1000 + index).padStart(12, "0")}`,
          metadata: { graph_id: "JW", title: `历史样例 ${index + 1}` },
        }));
        return json(threadDeleted ? more : [primary, ...more]);
      }
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}/state`)
        return json(current());
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}`)
        return json(thread());
      if (threadActions && apiPath === `/threads/${THREAD_ID}`) {
        if (method === "PATCH") {
          observed.mutations.push(`${method} ${apiPath}`);
          threadMetadata = request.postDataJSON().metadata;
          return json(thread());
        }
        if (method === "DELETE") {
          observed.mutations.push(`${method} ${apiPath}`);
          threadDeleted = true;
          return route.fulfill({ status: 204 });
        }
      }
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}/runs`)
        return json([]);
      if (method === "POST" && apiPath === `/threads/${THREAD_ID}/history`)
        return json(history());
      if (
        submitStream &&
        method === "POST" &&
        apiPath === `/threads/${THREAD_ID}/runs/stream`
      ) {
        const submission = request.postDataJSON();
        observed.submissions.push(submission);
        submittedHuman = submission.input.messages[0];
        observed.mutations.push(`${method} ${apiPath}`);
        return route.fulfill(streamResponse("-1", true, {
          "Content-Location": `/threads/${THREAD_ID}/runs/${RUN_ID}`,
        }));
      }
      if (
        method === "GET" &&
        apiPath === `/threads/${THREAD_ID}/runs/${RUN_ID}`
      ) {
        return json({
          run_id: RUN_ID,
          thread_id: THREAD_ID,
          status: streamCompleted ? "success" : "running",
        });
      }
      if (
        method === "GET" &&
        apiPath === `/threads/${THREAD_ID}/runs/${RUN_ID}/stream`
      ) {
        const lastEventId = request.headers()["last-event-id"];
        observed.joins.push({ lastEventId });
        return route.fulfill(streamResponse(
          lastEventId ?? "-1",
          dropFirstJoin && observed.joins.length === 1
        ));
      }
      if (apiPath === "/api/models")
        return json({ entries: [], default: null });
      if (apiPath === "/api/runtime-status")
        return json({
          backendReady: true,
          canSend: true,
          elapsedMs: 0,
          agentRuntime: codex ? "codex" : "deepagents",
        });
      if (method === "GET" && apiPath === "/api/solar-live/overview") {
        const unavailable = { status: "error", error: "No observations in chat fixture" };
        return json({ status: "partial", xray: unavailable, flares: unavailable, protons: unavailable, regions: unavailable, images: {} });
      }
      if (method === "POST" && apiPath === "/runs/crons/search")
        return json([]);
      if (method === "GET" && apiPath === "/api/cron/jobs")
        return json({ jobs: [] });
      if (apiPath === "/info") return json({ version: "e2e" });
      if (method === "GET" && apiPath === "/api/coding-plan-usage")
        return json({ available: false });
      if (method !== "GET") observed.mutations.push(`${method} ${apiPath}`);
      observed.unexpected.push(`${method} ${apiPath}`);
      return route.fulfill({
        status: 418,
        json: { error: "Unexpected isolated backend request" },
      });
    }
    if (path.startsWith("/api/")) {
      if (method === "GET" && path === "/api/jw-config")
        return json({ desktopManaged: false });
      if (method === "GET" && path === "/api/model-config")
        return json({
          ok: true,
          available: true,
          configured: Boolean(managedModels),
          provider: managedModels?.provider ?? null,
          model: managedModels?.model ?? null,
          reasoningEffort: managedModels?.reasoningEffort,
          schema: managedModels
            ? [{
                id: managedModels.provider,
                label: managedModels.provider,
                defaultModel: managedModels.defaultModel,
              }]
            : [],
          credentialProviders: managedModels ? [managedModels.provider] : [],
        });
      // This is a read-only provider query despite using POST because the
      // draft credential travels in the request body.
      if (method === "POST" && path === "/api/model-config/models")
        return json({
          ok: true,
          provider: managedModels?.provider ?? null,
          models: managedModels?.models ?? [],
        });
      if (method === "POST" && path === "/api/workspace/bind")
        return json({ binding: { workspace: "/isolated-fixture" } });
      if (method !== "GET") observed.mutations.push(`${method} ${path}`);
      if (
        projectPreview &&
        method === "GET" &&
        path === "/api/workspace/file" &&
        url.searchParams.get("threadId") === THREAD_ID &&
        url.searchParams.get("path") === PROJECT_INPUT_PATH
      ) {
        const download = url.searchParams.get("download") === "1";
        observed.projectReads.push({
          threadId: url.searchParams.get("threadId"),
          path: url.searchParams.get("path"),
          download,
        });
        return route.fulfill({
          status: 200,
          contentType: "text/plain; charset=utf-8",
          headers: {
            "Content-Security-Policy": "sandbox",
            "Content-Disposition": `${
              download ? "attachment" : "inline"
            }; filename="cycles.txt"`,
          },
          body: PROJECT_INPUT_CONTENT,
        });
      }
      if (method === "GET" && path === "/api/memory")
        return json({ entries: [] });
      if (method === "GET" && path === "/api/memory/observations")
        return json({ observations: [], total: 0 });
      if (method === "GET" && path === "/api/memory/executions")
        return json({ executions: [], total: 0 });
      if (method === "GET" && path === "/api/workspace")
        return json({ dir: "/isolated-fixture", entries: [] });
      if (method === "GET" && path === "/api/workspace/git")
        return json({ enabled: false });
      if (method === "GET" && path === "/api/workspace/artifacts")
        return json({ artifacts: [], truncated: false });
      if (method === "GET" && path === "/api/research-review/status")
        return json({ active: false });
      if (method === "GET" && path === "/api/projects")
        return json({
          projects: [
            {
              id: "default",
              name: "default",
              description: "",
              createdAt: "2026-01-01T00:00:00Z",
              runs: 0,
              isDefault: true,
            },
          ],
        });
      observed.unexpected.push(`${method} ${path}`);
      return route.fulfill({
        status: 418,
        json: { error: "Unexpected isolated application request" },
      });
    }
    return route.continue();
  });

  await page.addInitScript(
    ({ deploymentUrl, threadId, runId, shouldReplay }) => {
      localStorage.setItem(
        "jw-config",
        JSON.stringify({ deploymentUrl, assistantId: "JW" })
      );
      if (shouldReplay && !sessionStorage.getItem("jw-e2e-replay-seeded")) {
        sessionStorage.setItem(`lg:stream:${threadId}`, runId);
        sessionStorage.setItem("jw-e2e-replay-seeded", "1");
      }
    },
    {
      deploymentUrl: `${origin}${backendPrefix}`,
      threadId: THREAD_ID,
      runId: RUN_ID,
      shouldReplay: replay,
    }
  );

  return { observed, regeneration, releaseCodexEvents };
}

test("workbench filters recent sessions and opens the selected conversation", async ({ page, baseURL }) => {
  const threadTitle = "怀柔望远镜采集记录与太阳活动观测图像质量核对及后续研究会话";
  await installBackend(page, baseURL, { projectPreview: true, extraThreads: 4, threadTitle });
  await page.goto("/?view=home");

  const recent = page.getByRole("region", { name: "最近研究" });
  const titles = recent.locator(".workbench-thread-item strong");
  await expect(titles).toHaveText([threadTitle, "历史样例 1", "历史样例 2", "历史样例 3", "历史样例 4"]);
  const timestamps = recent.locator("time");
  await expect(timestamps).toHaveCount(5);
  await expect(timestamps.first()).toHaveAttribute("datetime", "2026-01-01T00:00:00.000Z");
  await expect(timestamps.first()).toHaveText(/2026.*\d{2}:\d{2}/);
  await recent.getByRole("textbox", { name: "筛选最近研究" }).fill("怀柔望远镜");
  await expect(titles).toHaveText([threadTitle]);
  await page.setViewportSize({ width: 390, height: 844 });
  await recent.getByRole("button", { name: new RegExp(`^${threadTitle}`) }).click();

  await expect(page).toHaveURL(new RegExp(`threadId=${THREAD_ID}`));
  await expect(recent).toBeHidden();
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "打开研究会话" }).click();
  await expect(page.getByRole("dialog", { name: "研究会话" }).getByRole("button", { name: new RegExp(`^${threadTitle}`) })).toHaveAttribute("aria-current", "true");
});

test("desktop research history, icon hints and the chat palette work with existing threads", async ({ page, baseURL }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 2, 12));
  await installBackend(page, baseURL, { projectPreview: true, extraThreads: 16 });
  await page.goto("/?view=home");
  const nav = page.getByRole("navigation", { name: "平台导航" });
  const assistant = nav.getByRole("button", { name: "金乌科研助手" });
  const workbench = nav.getByRole("button", { name: "工作台" });
  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  await expect(sidebar).toBeHidden();
  const iconPositions = () => nav.locator("button > svg").evaluateAll(icons => icons.map(icon => {
    const { x, y } = icon.getBoundingClientRect();
    return { x, y };
  }));
  const expandedPositions = await iconPositions();
  await assistant.click();
  await expect(nav).toHaveAttribute("data-compact", "true");
  await expect(nav.getByRole("heading", { name: "研究", exact: true })).toBeHidden();
  expect(await iconPositions()).toEqual(expandedPositions);
  await expect.poll(() => nav.locator(".platform-navigation-heading").evaluateAll(headings =>
    headings.map(heading => getComputedStyle(heading, "::after").opacity)
  )).toEqual(["1", "1"]);
  expect(await iconPositions()).toEqual(expandedPositions);
  await expect(sidebar).toBeVisible();
  await workbench.hover();
  await expect(page.getByRole("tooltip")).toHaveText("工作台");
  await expect(workbench).toHaveCSS("background-size", "100% 100%");
  const search = sidebar.getByRole("searchbox", { name: "搜索研究会话" });
  await search.hover();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await workbench.focus();
  await page.keyboard.press("Tab");
  await expect(assistant).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText("金乌科研助手");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  const previous = sidebar.getByRole("button", { name: /^隔离回放测试/ });
  await expect(previous).toBeVisible();
  const historyViewport = sidebar.locator("[data-slot=scroll-area-viewport]");
  await expect.poll(() => historyViewport.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await search.fill("找不到的对话");
  await expect(sidebar.getByText("没有匹配搜索条件的研究会话。")).toBeVisible();
  await search.fill("隔离回放");
  await expect(sidebar.getByText("历史样例 1", { exact: true })).toHaveCount(0);
  await expect(sidebar.getByRole("combobox", { name: "筛选会话状态" })).toBeVisible();
  await expect(sidebar.getByLabel("更多会话操作")).toHaveCount(1);
  await previous.click();
  await expect(page).toHaveURL(new RegExp(`threadId=${THREAD_ID}`));
  await expect(previous).toHaveAttribute("aria-current", "true");

  const userMessage = page.locator('[data-message-role="user"] [data-message-content]');
  const reply = page.locator('[data-message-role="assistant"] [data-message-content]');
  await expect(userMessage).toHaveCSS("background-color", "rgb(53, 117, 180)");
  await expect(userMessage.locator("p")).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(reply).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(reply.locator("p")).toHaveCSS("color", "rgb(17, 24, 39)");
  await expect(reply.getByRole("heading", { name: "观测摘要" })).toHaveCSS("color", "rgb(17, 24, 39)");
  await expect(reply.getByRole("listitem")).toHaveCSS("color", "rgb(17, 24, 39)");
  await expect(reply.getByRole("cell", { name: "HMI" })).toHaveCSS("color", "rgb(17, 24, 39)");
  const background = page.locator(".chat-workspace-background");
  const canvas = background.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS("mask-image", "none");
  await expect(background).toHaveCSS("background-image", "none");
  await expect(background).toHaveCSS("position", "fixed");
  await expect(background).toHaveCSS("top", "0px");
  await expect(background).toHaveCSS("bottom", "0px");
  await expect(background).toHaveCSS("pointer-events", "none");
  const send = page.getByRole("button", { name: "发送消息", exact: true });
  await expect(send).toBeDisabled();
  await expect(send).toHaveCSS("opacity", "0.5");
  await page.getByRole("textbox", { name: "消息", exact: true }).fill("仅用于检查按钮配色");
  await expect(send).toBeEnabled();
  await expect(send).toHaveCSS("color", "rgb(255, 255, 255)");

  await page.getByRole("button", { name: "返回工作台" }).press("Enter");
  await expect(page.getByRole("heading", { name: "科研工作台" })).toBeVisible();
  await expect(nav).toHaveAttribute("data-compact", "false");
  await expect(sidebar).toBeHidden();
  await assistant.click();
  await expect(previous).toHaveAttribute("aria-current", "true");
  await expect(userMessage).toBeVisible();
  await sidebar.getByRole("button", { name: "开始新实验" }).click();
  await expect(page).not.toHaveURL(/threadId=/);
  await expect(page.getByRole("textbox", { name: "消息", exact: true })).toHaveValue("");
});

test("completed turns fold intermediate work and keep the final summary visible", async ({ page, baseURL }) => {
  await installBackend(page, baseURL, { activityTurn: true });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const trace = page.getByRole("button", { name: /执行轨迹/ });
  await expect(trace).toHaveCount(1);
  await expect(trace).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "最终总结" })).toBeVisible();
  await expect(page.locator('[data-message-role="assistant"]').getByText("先检查输入文件。", { exact: true })).toHaveCount(0);

  await trace.click();
  await expect(trace).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-message-role="assistant"]').getByText("先检查输入文件。", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "最终总结" })).toBeVisible();
});

test("codex traces collapse as one group after the final answer", async ({ page, baseURL }) => {
  await installBackend(page, baseURL, { codex: true });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const trace = page.getByRole("button", { name: /执行轨迹/ });
  await expect(trace).toHaveCount(1);
  await expect(trace).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "最终总结" })).toBeVisible();
  await expect(page.getByText("cat cycles.txt", { exact: true })).toHaveCount(0);

  await trace.click();
  await expect(trace).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /运行命令 cat cycles\.txt/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "最终总结" })).toBeVisible();
});

test("the chat title stays clear as the trace and answer fade at the scroll edge", async ({ page, baseURL }) => {
  const answer = CODEX_ITEMS.at(-1);
  await installBackend(page, baseURL, {
    codex: true,
    codexItems: [...CODEX_ITEMS.slice(0, -1), { ...answer, text: answer.text + "\n\n观测记录。".repeat(30) }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  // Compare the same text in one browser run, without the animated dot pattern.
  await page.addStyleTag({ content: ".chat-workspace-background { visibility: hidden; }" });
  const root = page.locator("[data-jw-chat-scroll-root]");
  const title = page.getByRole("heading", { name: "隔离回放测试" });
  await expect(title).toBeVisible();
  const trace = page.getByRole("button", { name: /执行轨迹/ });
  await expect(page.getByText("观测记录。", { exact: true }).last()).toBeInViewport({ ratio: 1 });
  await root.evaluate(el => el.scrollTop = 0);
  await trace.click();
  await page.mouse.move(0, 0);
  const step = page.getByRole("button", { name: /运行命令 cat cycles\.txt/ });
  const heading = page.getByRole("heading", { name: "最终总结" });
  const top = (await root.boundingBox()).y;
  const scrollToEdge = async row => {
    await root.evaluate((el, dy) => el.scrollBy(0, dy), (await row.boundingBox()).y - top);
    await expect.poll(async () => (await row.boundingBox()).y).toBe(top);
  };
  // Only sample the text side, away from the workspace button's shadow.
  const capture = async row => page.screenshot({ clip: { ...await row.boundingBox(), width: 200 } });
  const clearTitle = await capture(title);
  const clearStep = await capture(step);
  const clearHeading = await capture(heading);

  await scrollToEdge(step);
  expect((await capture(step)).equals(clearStep)).toBe(false);
  await scrollToEdge(heading);
  expect((await capture(heading)).equals(clearHeading)).toBe(false);
  expect((await capture(title)).equals(clearTitle)).toBe(true);
  await root.evaluate(el => el.scrollTop = 0);
  expect((await capture(step)).equals(clearStep)).toBe(true);
  expect((await capture(heading)).equals(clearHeading)).toBe(true);
});

test("codex native versions switch snapshots without starting turns", async ({ page, baseURL }) => {
  const backend = await installBackend(page, baseURL, { codex: true, codexBranches: true });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByRole("button", { name: "旧版历史 · 只读", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "下一个回答版本", exact: true }).click();
  await expect(page).toHaveURL(/threadId=codex-branch-child/);
  await expect(page.getByText("分支二的最终回答。", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "下一个回答版本", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "上一个消息版本", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`threadId=${THREAD_ID}`));
  await expect(page.getByRole("heading", { name: "最终总结" })).toBeVisible();
  expect(backend.observed.mutations).toEqual([
    "POST /api/codex/branches/select", "POST /api/codex/branches/select",
  ]);
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
  if (process.env.CODEX_SCREENSHOT_DIR)
    await page.screenshot({ path: `${process.env.CODEX_SCREENSHOT_DIR}/codex-branches.png`, fullPage: true });
});

test("codex ignores a branch selection response after starting a new conversation", async ({ page, baseURL }) => {
  const backend = await installBackend(page, baseURL, { codex: true, codexBranches: true });
  let release;
  let started = false;
  await page.route("**/be/api/codex/branches/select", async (route) => {
    started = true;
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ json: { threadId: "stale-branch", snapshot: { items: [{ ...CODEX_ITEMS[3], text: "过期分支回答" }] } } });
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await page.getByRole("button", { name: "下一个回答版本", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await page.getByRole("complementary", { name: "研究会话" }).getByRole("button", { name: "开始新实验" }).click();
  await expect(page).not.toHaveURL(/threadId=/);
  release();
  await expect(page.getByRole("button", { name: "下一个回答版本", exact: true })).toHaveCount(0);
  await expect(page.getByText("过期分支回答", { exact: true })).toHaveCount(0);
  expect(backend.observed.unexpected).toEqual([]);
});

const researchReply = [
  "M+ 首发预警建议先保留通量统计，下一轮单独验证磁场信息的增量。",
  "",
  "```genui",
  JSON.stringify({
    type: "research",
    scope: "exploratory",
    diagnosis: {
      summary: "加入分钟序列后，整体 TSS 略升，首发命中却从 25 次降到 22 次。",
      detail: "共 73 次可评估首发。TSS 增量为 0.014，95% 区间跨过零。",
    },
    hypotheses: [
      { summary: "报警阈值没有跟上活动水平的变化。", detail: "固定模型，按活动阶段比较相同误报上限下的检出率。" },
      { summary: "全日面通量缺少局地磁场演化信息。", detail: "保持签发窗口不变，仅增加活动区磁场变化率。" },
    ],
    lineage: {
      summary: "沿用 TASK-3 的 XRS 分钟观测，按 NOAA 合并目录重新标注。",
      detail: "7,428 个窗口符合覆盖要求。历史测试期已查看，不能当成新盲测。",
    },
    decision: {
      summary: "优先对比通量基线与加入 SHARP 磁场参数的模型。",
      detail: "同等误报代价下比较提前 12 小时命中数。若没有稳定增益，暂不扩大图像实验。",
    },
  }),
  "```",
].join("\n");

test("research GenUI renders expandable evidence in history and copies readable annotations", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 920 });
  const backend = await installBackend(page, baseURL, {
    codex: true,
    threadTitle: "全日面耀斑预测复核",
    codexItems: [
      { ...CODEX_ITEMS[0], content: [{ type: "text", text: "这轮耀斑预测效果怎么样？下一步怎么优化？" }] },
      { ...CODEX_ITEMS[3], text: researchReply },
    ],
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => { window.copiedResearch = text; } },
    });
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const section = page.getByRole("region", { name: "科研标注" });
  for (const label of ["主动诊断", "竞争性假设", "实验继承", "自主决策", "探索性分析"]) {
    await expect(section.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(section.locator("iframe")).toHaveCount(0);
  await expect(section.getByText(/95% 区间/)).toHaveCount(0);
  await section.getByRole("button", { name: "展开依据" }).click();
  await expect(section.getByText(/95% 区间/)).toBeVisible();
  await expect(section.getByText(/如何区分/)).toHaveCount(2);
  await expect(section.getByText(/判断标准/)).toBeVisible();
  if (process.env.RESEARCH_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.RESEARCH_SCREENSHOTS}/research-desktop.png` });
  }
  await section.getByRole("button", { name: "收起依据" }).click();
  await page.getByRole("button", { name: "复制消息", exact: true }).last().click();
  await expect.poll(() => page.evaluate(() => window.copiedResearch)).toContain("自主决策：");
  const copied = await page.evaluate(() => window.copiedResearch);
  expect(copied).toContain("历史测试期已查看");
  expect(copied).not.toContain("```genui");
  await page.reload();
  await expect(section).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section).toBeVisible();
  await expect.poll(() => section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.RESEARCH_SCREENSHOTS) {
    await section.screenshot({ path: `${process.env.RESEARCH_SCREENSHOTS}/research-mobile.png` });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await section.screenshot({ path: `${process.env.RESEARCH_SCREENSHOTS}/research-dark.png` });
  }
  expect(backend.observed.submissions).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
});

test("research GenUI waits for complete structured text when streaming", async ({ page, baseURL }) => {
  const item = {
    type: "agentMessage", id: "research-live", turnId: "codex-turn-live",
    phase: "final_answer", text: researchReply.slice(0, researchReply.indexOf("25 次")), status: "inProgress",
  };
  const backend = await installBackend(page, baseURL, {
    codex: true,
    codexActiveTurnId: item.turnId,
    codexItems: [CODEX_STREAMING_ITEMS[0], item],
    codexEvents: [{ type: "item.completed", item: { ...item, status: "completed", completedAtMs: 4, text: researchReply } }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByText("正在整理科研标注…")).toBeVisible();
  await expect(page.getByText(/"diagnosis":/)).toHaveCount(0);
  backend.releaseCodexEvents();
  await expect(page.getByRole("region", { name: "科研标注" })).toHaveCount(1);
  await expect(page.getByText("正在整理科研标注…")).toHaveCount(0);
});

test("research GenUI shows TASK-4 replay evidence outside a collapsed Codex trace without an AI answer", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 960 });
  const receipt = "32bc7941ac520a60".repeat(4);
  const payload = {
    status: "ok",
    receipt_sha256: receipt,
    research_genui: {
      type: "research",
      scope: "exploratory",
      diagnosis: {
        summary: "加入分钟序列后，整体 TSS 略升，但 M+ 首发命中从 25 次降到 22 次。",
        detail: "两种模型使用相同的 73 次可评估首发事件。",
        evidence: "diagnostics.m.episodes · 25/73 → 22/73",
      },
      hypotheses: [
        {
          summary: "分钟序列能稳定提高整体 TSS。", status: "inconclusive",
          detail: "配对月度差值的 95% 区间跨过零。",
          evidence: "diagnostics.m.paired_vs_flux.tss · ΔTSS = +0.014",
        },
        {
          summary: "分钟序列能检出更多首发事件。", status: "unsupported",
          detail: "在本轮报警阈值下，命中数减少了 3 次。仅为本样本计数，不代表泛化。",
          evidence: "diagnostics.m.episodes.models",
        },
      ],
      lineage: {
        summary: "沿用 TASK-3 的 XRS 分钟观测，按 NOAA 合并目录重新标注。",
        detail: "7,428 个窗口符合覆盖要求。历史测试期已查看，不能当成新盲测。",
        evidence: "parent_sha256, input_sha256, boundaries_utc",
      },
      decision: {
        summary: "建议固定通量统计，仅增加过去 24 小时同级事件指示量。",
        detail: "仅当 M+ 首发命中增加、TSS 差的区间下界大于零且误报不超上限时保留候选。建议不构成下一轮授权。",
        evidence: "diagnostics.m.episodes, paired_vs_flux, pofd_cap",
      },
    },
  };
  const replay = {
    type: "mcpToolCall", id: "replay-task-4", turnId: "codex-turn-1",
    server: "jw", tool: "jw_flare_replay", status: "completed", completedAtMs: 3,
    result: { structuredContent: { result: JSON.stringify(payload) } },
  };
  const backend = await installBackend(page, baseURL, {
    codex: true,
    threadTitle: "TASK-4 · 全日面耀斑预警复算",
    codexItems: [
      { ...CODEX_ITEMS[0], content: [{ type: "text", text: "复算 TASK-4：分钟序列改善了 M+ 首发预警吗？" }] },
      replay,
      { ...replay, id: "replay-task-4-retry" },
    ],
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => { window.copiedResearch = text; } },
    });
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const section = page.getByRole("region", { name: "科研标注" });
  await expect(page.getByRole("button", { name: /执行轨迹/ })).toHaveAttribute("aria-expanded", "false");
  await expect(section).toHaveCount(1);
  for (const text of ["程序复算", "探索性分析", "非独立验证", receipt.slice(0, 12), "尚无定论", "未获支持"]) {
    await expect(section.getByText(text, { exact: true })).toBeVisible();
  }
  await expect(section.getByText(/diagnostics\.m\.episodes/)).toHaveCount(0);
  await section.getByRole("button", { name: "展开依据" }).click();
  await expect(section.getByText(/25\/73 → 22\/73/)).toBeVisible();
  await expect(section.getByText(/ΔTSS = \+0\.014/)).toBeVisible();
  if (process.env.RESEARCH_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.RESEARCH_SCREENSHOTS}/research-replay.png` });
  }
  await section.getByRole("button", { name: "收起依据" }).click();
  await section.getByRole("button", { name: "复制标注" }).click();
  await expect.poll(() => page.evaluate(() => window.copiedResearch)).toContain(receipt);
  const copied = await page.evaluate(() => window.copiedResearch);
  expect(copied).toContain("未获支持");
  expect(copied).toContain("diagnostics.m.paired_vs_flux.tss · ΔTSS = +0.014");
  await page.reload();
  await expect(section).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.RESEARCH_SCREENSHOTS) {
    await section.screenshot({ path: `${process.env.RESEARCH_SCREENSHOTS}/research-replay-mobile.png` });
  }
  expect(backend.observed.submissions).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
});

test("research GenUI keeps notes inert and preserves ordinary sandboxed diagrams", async ({ page, baseURL }) => {
  const summary = '<button data-genui-prompt="不应提交">只作为文字</button>';
  const text = [
    "这是一条复核意见。",
    "```genui",
    JSON.stringify({ type: "research", scope: "review", lineage: { summary, detail: "只读复核" } }),
    "```",
    "",
    "```genui",
    "<!-- title: 普通图解 -->",
    "<strong>光球层</strong>",
    "```",
  ].join("\n");
  const backend = await installBackend(page, baseURL, {
    codex: true,
    codexItems: [CODEX_ITEMS[0], { ...CODEX_ITEMS[3], text }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const section = page.getByRole("region", { name: "科研标注" });
  await expect(section.getByText(summary)).toBeVisible();
  await expect(section.locator("[data-genui-prompt]")).toHaveCount(0);
  await expect(section.getByText("自主决策")).toHaveCount(0);
  const visual = page.locator('iframe[title="普通图解"]');
  await expect(visual).toHaveAttribute("sandbox", "allow-scripts");
  await expect(visual.contentFrame().getByText("光球层")).toBeVisible();
  expect(backend.observed.mutations).toEqual([]);
});

test("research GenUI keeps saved tool annotations with the trace when there is an answer", async ({ page, baseURL }) => {
  const annotation = JSON.parse(researchReply.split("```genui\n")[1].split("\n```")[0]);
  for (const item of annotation.hypotheses) item.status = "untested";
  const record = { status: "ok", receipt_sha256: "a".repeat(64), research_genui: annotation };
  const tool = {
    type: "mcpToolCall", id: "saved-result", turnId: "codex-turn-1",
    server: "jw", tool: "jw_flare_replay", status: "completed", completedAtMs: 3,
    result: { structuredContent: { result: JSON.stringify(record) } },
  };
  const text = "这次多报对了 4 次首发，也多出了 89 个误报窗口。";
  await installBackend(page, baseURL, {
    codex: true,
    codexItems: [CODEX_ITEMS[0], tool, { ...CODEX_ITEMS[3], text, phase: "final_answer" }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByText(text)).toBeVisible();
  const annotations = page.getByRole("region", { name: "科研标注" });
  await expect(annotations).toHaveCount(0);
  const trace = page.getByRole("button", { name: /执行轨迹/ });
  await trace.click();
  await expect(annotations).toHaveCount(1);
  await trace.click();
  await expect(annotations).toHaveCount(0);
  await expect(page.getByText(text)).toBeVisible();
});

test("research GenUI renders only the visual the author chose and skips empty fences", async ({ page, baseURL }) => {
  const text = [
    "```genui", "   ", "```", "",
    "```genui", "<figure data-title='多报对的代价'><strong style='color:#bbb;background:#ccc'>多命中 4 次</strong><svg><circle r='4'><title>原方案的数值</title></circle></svg><figcaption style='color:#eee;background:#111'>同时多出 89 个误报窗口</figcaption></figure>", "```",
  ].join("\n");
  await installBackend(page, baseURL, {
    codex: true,
    codexItems: [CODEX_ITEMS[0], { ...CODEX_ITEMS[3], text }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const frame = page.locator('iframe[sandbox="allow-scripts"]');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute("title", "多报对的代价");
  await expect(frame.contentFrame().getByText("多命中 4 次")).toBeVisible();
  await expect(frame.contentFrame().getByText("多命中 4 次")).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(frame.contentFrame().locator("figcaption")).toHaveCSS("color", "rgb(238, 238, 238)");
  await expect(page.getByRole("region", { name: "科研标注" })).toHaveCount(0);
});

test("codex keeps only the latest active trace open and toggles segments independently", async ({ page, baseURL }) => {
  const backend = await installBackend(page, baseURL, {
    codex: true,
    codexItems: CODEX_STREAMING_ITEMS,
    codexActiveTurnId: "codex-turn-live",
    codexEvents: [
      {
        type: "item.completed",
        item: {
          type: "agentMessage",
          id: "codex-live-update-2",
          turnId: "codex-turn-live",
          text: "第二项也在检查。",
          status: "inProgress",
        },
      },
      {
        type: "item.started",
        item: {
          type: "commandExecution",
          id: "codex-newest-command",
          turnId: "codex-turn-live",
          command: "cat newest.txt",
          cwd: "/fixture",
          status: "running",
        },
      },
    ],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const traces = page.getByRole("button", { name: /执行轨迹/ });
  const running = page.getByLabel("进行中");
  await expect(traces).toHaveCount(2);
  await expect(traces.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(traces.nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(traces.nth(0)).not.toHaveAttribute("aria-current", "step");
  await expect(traces.nth(1)).toHaveAttribute("aria-current", "step");
  await expect(traces.locator("xpath=ancestor::section[@data-active]")).toHaveCount(1);
  // A superseded segment is finished work: no spinner, no "正在执行" claim.
  await expect(running).toHaveCount(1);
  await expect(traces.nth(0)).toHaveAccessibleName(/^执行轨迹 · \d+ 步 · 已完成 运行命令$/);
  await expect(traces.nth(0)).not.toHaveAccessibleName(/正在执行|正在整理结果/);
  await expect(traces.nth(1)).toHaveAccessibleName(/正在执行 运行命令/);
  await expect(page.getByRole("button", { name: /运行命令 cat latest\.txt/ })).toBeVisible();
  // The floating top status pill duplicated the live trace line; only the trace
  // header may report a running state now.
  await expect(
    page.getByText("运行中，正在建立进度流…", { exact: true })
  ).toHaveCount(0);
  await expect(page.getByText(/已运行 \d/)).toHaveCount(0);

  await traces.nth(0).click();
  await expect(traces.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(traces.nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /运行命令 cat earlier\.txt/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /运行命令 cat latest\.txt/ })).toBeVisible();

  await traces.nth(1).click();
  await expect(traces.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(traces.nth(1)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: /运行命令 cat earlier\.txt/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /运行命令 cat latest\.txt/ })).toHaveCount(0);
  // A manually collapsed live segment still reads as the one running segment.
  await expect(running).toHaveCount(1);
  await expect(traces.nth(1)).toHaveAttribute("aria-current", "step");
  await expect(traces.nth(1)).toHaveAccessibleName(/正在执行 运行命令/);

  backend.releaseCodexEvents();
  await expect(traces).toHaveCount(3);
  await expect(traces.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(traces.nth(1)).toHaveAttribute("aria-expanded", "false");
  await expect(traces.nth(2)).toHaveAttribute("aria-expanded", "true");
  await expect(running).toHaveCount(1);
  await expect(traces.nth(2)).toHaveAttribute("aria-current", "step");
  await expect(traces.nth(1)).not.toHaveAttribute("aria-current", "step");
  await expect(traces.nth(1)).toHaveAccessibleName(/^执行轨迹 · \d+ 步 · 已完成 运行命令$/);
  await expect(traces.nth(1)).not.toHaveAccessibleName(/正在执行|正在整理结果/);
  await expect(traces.nth(2)).toHaveAccessibleName(/正在执行 运行命令/);
  await expect(page.getByRole("button", { name: /运行命令 cat newest\.txt/ })).toBeVisible();
});

test("sidebar row actions reveal on hover or keyboard focus and work with long titles", async ({ page, baseURL }) => {
  const threadTitle = "怀柔望远镜采集记录与太阳活动观测图像质量核对及后续研究会话";
  const renamedTitle = "太阳活动观测";
  const { observed } = await installBackend(page, baseURL, { threadTitle, threadActions: true });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  const row = sidebar.locator(".thread-list-row").filter({ hasText: threadTitle });
  const select = row.getByRole("button", { name: threadTitle, exact: true });
  const title = row.locator(".thread-list-title");
  const actions = row.locator(".thread-list-actions");
  const more = sidebar.getByRole("button", { name: `更多会话操作“${threadTitle}”` });
  const menu = page.getByRole("menu");
  const viewport = sidebar.locator("[data-slot=scroll-area-viewport]");
  await expect(select).toBeVisible();
  await expect(select).toHaveAttribute("aria-current", "true");
  await expect(row.getByRole("button")).toHaveCount(3);
  await expect(title).toHaveCSS("mask-image", "none");
  await expect(actions).toHaveCSS("pointer-events", "none");
  await expect(actions).toHaveCSS("opacity", "0");
  const idleTitleWidth = await title.evaluate(el => el.clientWidth);
  expect(await title.evaluate(el => el.scrollWidth)).toBeGreaterThan(idleTitleWidth);

  await select.hover();
  await expect(title).toHaveCSS("mask-image", /linear-gradient/);
  await expect(actions).toHaveCSS("opacity", "1");
  expect(await title.evaluate(el => el.clientWidth)).toBeLessThan(idleTitleWidth);
  expect(await viewport.evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true);
  const actionBounds = await more.boundingBox();
  const viewportBounds = await viewport.boundingBox();
  expect(actionBounds.x + actionBounds.width)
    .toBeLessThanOrEqual(viewportBounds.x + viewportBounds.width);

  await sidebar.getByRole("button", { name: "开始新实验" }).hover();
  await expect(title).toHaveCSS("mask-image", "none");
  await expect(actions).toHaveCSS("opacity", "0");
  expect(await title.evaluate(el => el.clientWidth)).toBe(idleTitleWidth);

  await select.press("Tab");
  await expect(row.getByRole("button", { name: `置顶“${threadTitle}”` })).toBeFocused();
  await expect(title).toHaveCSS("mask-image", /linear-gradient/);
  await expect(actions).toHaveCSS("opacity", "1");
  await page.keyboard.press("Tab");
  await expect(more).toBeFocused();
  await expect(more).toHaveCSS("box-shadow", /37, 99, 235/);
  await more.press("Enter");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "置顶",
    "重新生成标题",
    "重命名",
    "删除",
  ]);
  await expect(menu.getByRole("menuitem", { name: "置顶", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();

  await row.getByRole("button", { name: `置顶“${threadTitle}”` }).click();
  const pinned = sidebar.getByRole("heading", { name: "已置顶" });
  await expect(pinned).toBeVisible();
  await expect(row.getByRole("button", { name: `取消置顶“${threadTitle}”` })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(pinned).toBeVisible();
  await row.hover();
  await more.click();
  await menu.getByRole("menuitem", { name: "取消置顶" }).click();
  await expect(pinned).toHaveCount(0);

  await row.hover();
  await more.click();
  await menu.getByRole("menuitem", { name: "重命名" }).click();
  const rename = page.getByRole("dialog", { name: "重命名研究会话" });
  const titleInput = rename.getByRole("textbox");
  await expect(titleInput).toBeFocused();
  await titleInput.fill(renamedTitle);
  await titleInput.press("Enter");
  await expect(rename).toBeHidden();
  const renamedMore = sidebar.getByRole("button", { name: `更多会话操作“${renamedTitle}”` });
  await expect(renamedMore).toBeFocused();

  await renamedMore.click();
  await menu.getByRole("menuitem", { name: "删除" }).click();
  const confirm = page.getByRole("dialog", { name: "删除此研究会话？" });
  await confirm.getByRole("button", { name: "取消" }).click();
  await expect(renamedMore).toBeFocused();
  await renamedMore.click();
  await menu.getByRole("menuitem", { name: "删除" }).click();
  await confirm.getByRole("button", { name: "删除", exact: true }).click();
  await expect(renamedMore).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "开始新实验" })).toBeFocused();
  await expect(page).not.toHaveURL(/threadId=/);
  expect(observed.mutations).toEqual([
    `PATCH /threads/${THREAD_ID}`,
    `PATCH /threads/${THREAD_ID}`,
    `PATCH /threads/${THREAD_ID}`,
    `DELETE /threads/${THREAD_ID}`,
  ]);
});

test("thread menu regenerates and persists a title from real user messages", async ({
  page,
  baseURL,
}) => {
  const { observed } = await installBackend(page, baseURL, {
    threadActions: true,
    threadTitle: "原标题",
  });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  const row = sidebar.locator(".thread-list-row").filter({ hasText: "原标题" });
  const more = sidebar.getByRole("button", { name: "更多会话操作“原标题”" });
  await row.hover();
  await more.click();
  const menu = page.getByRole("menu");
  const regenerate = menu.getByRole("menuitem", {
    name: "重新生成标题",
    exact: true,
  });
  await expect(regenerate).toBeEnabled();
  await regenerate.click();

  await expect(
    sidebar.getByRole("button", {
      name: "自动生成测试标题",
      exact: true,
    })
  ).toBeVisible();
  const updatedMore = sidebar.getByRole("button", {
    name: "更多会话操作“自动生成测试标题”",
  });
  const pointerFocusShadow = await updatedMore.evaluate(
    (element) => getComputedStyle(element).boxShadow
  );
  expect(pointerFocusShadow).not.toContain("17, 24, 39");
  await expect(page.getByText("标题已重新生成。")).toBeVisible();
  if (process.env.CAPY_E2E_SCREENSHOT) {
    await page.screenshot({ path: process.env.CAPY_E2E_SCREENSHOT });
  }
  expect(observed.submissions).toEqual([]);
  expect(observed.titleContexts).toHaveLength(1);
  expect(observed.titleContexts[0].context).toContain(HUMAN.content);
  expect(observed.titleContexts[0]).toMatchObject({ runtime: "deepagents" });
  expect(observed.mutations).toEqual([
    "PATCH /threads/" + THREAD_ID,
    "POST /api/thread-titles/generate",
    "PATCH /threads/" + THREAD_ID,
  ]);
  expect(observed.unexpected).toEqual([]);
});

test("thread menu disables title regeneration while the session is busy", async ({
  page,
  baseURL,
}) => {
  await installBackend(page, baseURL, {
    threadStatus: "busy",
    threadTitle: "运行中的会话",
  });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const sidebar = page.getByRole("complementary", { name: "研究会话" });
  const row = sidebar
    .locator(".thread-list-row")
    .filter({ hasText: "运行中的会话" });
  await row.hover();
  await sidebar
    .getByRole("button", { name: "更多会话操作“运行中的会话”" })
    .click();
  await expect(
    page.getByRole("menuitem", { name: "重新生成标题", exact: true })
  ).toBeDisabled();
});

test("research workspace slides both ways and stays in the current conversation", async ({ page, baseURL }) => {
  await installBackend(page, baseURL, { codex: true, projectPreview: true });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const open = page.getByRole("button", { name: "打开工作区侧栏" });
  const close = page.getByRole("button", { name: "关闭工作区侧栏" });
  const tabs = page.getByRole("tablist", { name: "研究工作区" });
  const drawer = page.locator(".chat-workspace-dock");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await expect(tabs).toBeHidden();
  await drawer.evaluate(element => {
    element.addEventListener("transitionend", event => {
      if (event.target === element && event.propertyName === "width") {
        element.dataset.lastSlide = element.dataset.open === "true" ? "out" : "in";
      }
    });
  });
  const closedButton = await open.boundingBox();

  await open.click();
  await expect(drawer).toHaveAttribute("data-last-slide", "out");
  await expect(close).toHaveAttribute("aria-expanded", "true");
  expect((await close.boundingBox()).x).toBeLessThan(closedButton.x - 200);
  await expect(tabs.getByRole("tab")).toHaveText(["新标签页"]);
  await drawer.getByRole("button", { name: "任务", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "收起右侧工作区" })).toHaveCount(0);
  const tasks = tabs.getByRole("tab", { name: "任务", exact: true });
  await expect(tasks).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "任务" }).getByText("当前会话暂无任务")).toBeVisible();
  await drawer.getByRole("button", { name: "新建标签页" }).click();
  await drawer.getByRole("button", { name: "工作区", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "工作区" }).getByText("目录树")).toBeVisible();
  await drawer.getByRole("button", { name: "新建标签页" }).click();
  await drawer.getByRole("button", { name: "git", exact: true }).click();
  await expect(tabs.getByRole("tab")).toHaveText(["任务", "工作区", "git"]);
  await expect(page.getByRole("tabpanel", { name: "git", exact: true }).getByTestId("git-graph-panel")).toBeVisible();
  await tabs.getByRole("tab", { name: "git", exact: true }).press("Home");
  await expect(tasks).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "任务" })).toBeVisible();
  await tabs.getByRole("tab", { name: "工作区" }).click();
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`threadId=${THREAD_ID}`));

  await close.click();
  await expect(drawer).toHaveAttribute("data-last-slide", "in");
  await expect(drawer).toHaveCSS("width", "0px");
  await expect(tabs).toBeHidden();
  const conversationWorkspace = page.getByRole("button", { name: "打开工作区侧栏" });
  await expect(conversationWorkspace).toBeVisible();
  await conversationWorkspace.click();
  await expect(tabs).toBeVisible();
  // The conversation toggle reopens on the tab the user last had selected.
  await expect(page.getByRole("tabpanel", { name: "工作区" })).toBeVisible();
  await expect(page).not.toHaveURL(/view=workspace/);
});

test("首个子任务到达时展开任务，保留正在查看的工作区", async ({ page, baseURL }) => {
  const backend = await installBackend(page, baseURL, {
    codex: true,
    codexItems: [CODEX_STREAMING_ITEMS[0]],
    codexActiveTurnId: "codex-turn-live",
    codexEvents: [{
      type: "item.started",
      item: {
        id: "spawn-data", type: "collabAgentToolCall", tool: "spawnAgent", turnId: "codex-turn-live",
        receiverThreadIds: ["child-data"], prompt: "核对观测时间", status: "inProgress",
      },
    }],
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByText("检查两项数据。", { exact: true })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "研究工作区" })).toBeHidden();
  backend.releaseCodexEvents();
  await expect(page.getByRole("tabpanel", { name: /^任务/ })).toContainText("核对观测时间");
  await page.getByRole("button", { name: "新建标签页" }).click();
  await page.getByRole("button", { name: "工作区", exact: true }).click();
  await expect(page).toHaveURL(/inspectorTab=workspace/);
  await page.reload();
  await expect(page.getByTestId("subagent-call-card")).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "工作区" }).getByText("目录树")).toBeVisible();
});

test("resource monitor is opt-in, fits the mobile drawer, and handles unavailable GPUs", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.clock.install();
  await installBackend(page, baseURL, { projectPreview: true });
  let samples = 0;
  const gib = 1024 ** 3;
  await page.route("**/api/resource-monitor", route => {
    samples++;
    return route.fulfill({ json: {
      sampledAt: new Date().toISOString(),
      cpuPercent: 12.5,
      memory: { usedBytes: 6 * gib, totalBytes: 16 * gib },
      workspaceDisk: { freeBytes: 50 * gib, totalBytes: 100 * gib },
      gpu: { status: "unsupported", source: null, devices: [] },
    } });
  });

  await page.goto("/?inspector=1&inspectorTab=activity");
  const tabs = page.getByRole("tablist", { name: "研究工作区" });
  const tasks = tabs.getByRole("tab", { name: "任务", exact: true });
  await expect(tasks).toHaveAttribute("aria-selected", "true");
  expect(samples).toBe(0);
  await page.getByRole("button", { name: "新建标签页" }).click();
  await page.getByRole("button", { name: "资源监控", exact: true }).click();
  await tasks.press("End");
  const resourceTab = tabs.getByRole("tab", { name: "资源监控" });
  await expect(resourceTab).toBeFocused();
  await expect(page).toHaveURL(/inspectorTab=resources/);
  const panel = page.getByRole("tabpanel", { name: "资源监控" });
  await expect(panel.getByText("后端主机 · 整机用量")).toBeVisible();
  await expect(panel.getByText("12.5%", { exact: true })).toBeVisible();
  await expect(panel.getByText("50 GiB 可用 / 100 GiB")).toBeVisible();
  await expect(panel.getByText("当前环境没有可用的 GPU 采集接口。")).toBeVisible();
  expect(await tabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await expect(panel).toBeHidden();
  const stoppedAt = samples;
  await page.clock.fastForward(6_000);
  expect(samples).toBe(stoppedAt);
});

test("mobile dismisses the workspace outside the drawer and can open an old artifacts link", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackend(page, baseURL, { projectPreview: true });
  await page.goto(`/?view=artifacts&threadId=${THREAD_ID}`);
  await expect(page.getByRole("tabpanel", { name: "git", exact: true })).toBeVisible();
  await expect(page.getByRole("separator", { name: "调整右侧工作区宽度" })).toBeHidden();
  await expect(page).not.toHaveURL(/view=artifacts/);
  await expect(page.getByRole("button", { name: "收起右侧工作区" })).toHaveCount(0);
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  const open = page.getByRole("button", { name: "打开工作区侧栏" });
  await expect(open).toBeInViewport();
  const background = page.locator(".chat-workspace-background");
  const backgroundBefore = await background.boundingBox();
  await open.click();
  await expect(page.getByRole("tablist", { name: "研究工作区" })).toBeInViewport();
  expect(await background.boundingBox()).toEqual(backgroundBefore);
  await page.getByRole("tablist", { name: "研究工作区" }).getByRole("tab", { selected: true }).press("Escape");
  await expect(open).toBeFocused();
  await expect(page.getByRole("tablist", { name: "研究工作区" })).toBeHidden();
});

test("desktop sidebar widths follow the mouse and keep room for the conversation", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await installBackend(page, baseURL, { codex: true, projectPreview: true });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const open = page.getByRole("button", { name: "打开工作区侧栏" });
  const close = page.getByRole("button", { name: "关闭工作区侧栏" });
  const history = page.getByRole("complementary", { name: "研究会话" });
  const historyGrip = page.getByRole("separator", { name: "调整左侧会话栏宽度" });
  const workspaceGrip = page.getByRole("separator", { name: "调整右侧工作区宽度" });
  const drawer = page.locator(".chat-workspace-dock");
  const chat = page.locator('[data-panel-id="chat"]');
  const background = page.locator(".chat-workspace-background");
  const composer = page.getByRole("textbox", { name: "消息", exact: true });
  const drag = async (grip, distance) => {
    const { x, y, width } = await grip.boundingBox();
    const startX = x + width / 2;
    const startY = y + 100;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + distance, startY, { steps: 6 });
    await page.mouse.up();
  };

  await expect(historyGrip).toBeVisible();
  const startingHistoryWidth = Number(await historyGrip.getAttribute("aria-valuenow"));
  await expect(composer).toBeVisible();
  const initialChat = await chat.boundingBox();
  const initialBackground = await background.boundingBox();
  const initialComposer = await composer.boundingBox();
  await open.click();
  const startingWorkspaceWidth = Number(await workspaceGrip.getAttribute("aria-valuenow"));
  await expect(drawer).toHaveCSS("width", `${startingWorkspaceWidth}px`);
  expect((await chat.boundingBox()).width).toBeLessThan(initialChat.width);
  expect(await background.boundingBox()).toEqual(initialBackground);
  const openComposer = await composer.boundingBox();
  expect(openComposer.width).toBeLessThan(initialComposer.width);
  expect(openComposer.x + openComposer.width).toBeLessThan((await drawer.boundingBox()).x);
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeInViewport();

  await drag(historyGrip, 72);
  await expect(history).toHaveCSS("width", `${startingHistoryWidth + 72}px`);
  await expect(drawer).toHaveCSS("width", `${startingWorkspaceWidth}px`);

  const resizedChat = await chat.boundingBox();
  await drag(workspaceGrip, -80);
  await expect(drawer).toHaveCSS("width", `${startingWorkspaceWidth + 80}px`);
  await expect(history).toHaveCSS("width", `${startingHistoryWidth + 72}px`);
  expect((await chat.boundingBox()).width).toBeLessThan(resizedChat.width);
  expect(await background.boundingBox()).toEqual(initialBackground);
  await drag(workspaceGrip, 34);
  const chosenWorkspaceWidth = startingWorkspaceWidth + 46;
  await expect(drawer).toHaveCSS("width", `${chosenWorkspaceWidth}px`);

  const widestHistory = Number(await historyGrip.getAttribute("aria-valuemax"));
  await historyGrip.press("End");
  await expect(history).toHaveCSS("width", `${widestHistory}px`);
  expect((await chat.boundingBox()).width).toBeGreaterThanOrEqual(260);

  await close.click();
  await expect(drawer).toHaveCSS("width", "0px");
  await expect(workspaceGrip).toBeHidden();
  expect((await chat.boundingBox()).width).toBeGreaterThan(resizedChat.width);
  await open.click();
  await expect(drawer).toHaveCSS("width", `${chosenWorkspaceWidth}px`);
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(drawer).toHaveCSS("position", "relative");
  await expect.poll(async () => (await chat.boundingBox()).width).toBeGreaterThanOrEqual(260);
  const narrowComposer = await composer.boundingBox();
  expect(narrowComposer.x + narrowComposer.width).toBeLessThan((await drawer.boundingBox()).x);
});

test.describe("platform daylight theme", () => {
  test.use({ timezoneId: "Asia/Shanghai", reducedMotion: "reduce" });

  test("uses local 07:00 and 21:00 boundaries and redraws after returning", async ({ page, baseURL }) => {
    await page.clock.install({ time: new Date("2026-11-29T06:59:50+08:00") });
    await installBackend(page, baseURL, { projectPreview: true });
    await page.goto(`/?threadId=${THREAD_ID}`);
    const chat = page.locator(".chat-surface");
    const canvas = page.locator(".chat-workspace-background canvas");
    const userMessage = chat.locator('[data-message-role="user"] [data-message-content]');
    const root = page.locator("html");
    const sidebar = page.locator(".platform-primary-sidebar");
    await expect(root).toHaveClass(/\bdark\b/);
    await expect(sidebar).toHaveCSS("background-color", "rgb(29, 36, 47)");
    await expect(chat).toHaveAttribute("data-chat-theme", "dark");
    await expect(canvas).toHaveAttribute("data-palette", "dark");
    await expect(chat).toHaveCSS("background-color", "rgb(15, 19, 26)");
    await expect(userMessage).toHaveCSS("background-color", "rgb(53, 117, 180)");
    await expect(userMessage.locator("p")).toHaveCSS("color", "rgb(255, 255, 255)");
    const composer = chat.locator("textarea");
    await expect(composer).toHaveCSS("color", "rgb(231, 236, 243)");
    await page.clock.fastForward(10_000);
    await expect(root).not.toHaveClass(/\bdark\b/);
    await expect(sidebar).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(chat).toHaveAttribute("data-chat-theme", "light");
    await expect(canvas).toHaveAttribute("data-palette", "light");
    await expect(chat).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(userMessage).toHaveCSS("background-color", "rgb(53, 117, 180)");
    await expect(userMessage.locator("p")).toHaveCSS("color", "rgb(255, 255, 255)");

    await page.clock.setSystemTime(new Date("2026-11-29T20:59:50+08:00"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(chat).toHaveAttribute("data-chat-theme", "light");
    await page.clock.fastForward(10_000);
    await expect(chat).toHaveAttribute("data-chat-theme", "dark");
    await page.getByRole("button", { name: "返回工作台" }).click();
    await expect(page.locator(".research-page")).toHaveCSS("background-color", "rgb(23, 29, 39)");
    await page.getByRole("button", { name: "金乌科研助手" }).click();
    await page.getByRole("button", { name: "打开工作区侧栏" }).click();
    await expect(page.locator(".chat-workspace-drawer")).toHaveCSS("background-color", "rgb(29, 37, 50)");
    await page.getByRole("button", { name: "关闭工作区侧栏" }).click();

    await page.clock.setSystemTime(new Date("2026-11-30T08:00:00+08:00"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(chat).toHaveAttribute("data-chat-theme", "light");
    const readCanvas = () => canvas.evaluate(element => element.toDataURL());
    const still = await readCanvas();
    expect(still).not.toBe(await canvas.evaluate(element => {
      const blank = document.createElement("canvas");
      blank.width = element.width;
      blank.height = element.height;
      return blank.toDataURL();
    }));
    await page.mouse.move(700, 550);
    await page.clock.fastForward(500);
    expect(await readCanvas()).toBe(still);
  });
});

test("mobile research history opens separately and closes after selecting or starting a thread", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBackend(page, baseURL, { projectPreview: true });
  await page.goto("/?view=home");
  await page.getByRole("button", { name: "打开平台导航" }).click();
  const navigation = page.getByRole("dialog", { name: "平台导航" });
  await navigation.getByRole("button", { name: "金乌科研助手" }).click();
  await expect(navigation).toBeHidden();
  const openHistory = page.getByRole("button", { name: "打开研究会话" });
  await openHistory.click();
  const history = page.getByRole("dialog", { name: "研究会话" });
  await expect(history).toBeVisible();
  const more = history.getByRole("button", { name: /^更多会话操作/ });
  await history.locator(".thread-list-row").hover();
  await more.click();
  await history.getByRole("menuitem", { name: "重命名" }).click();
  const rename = page.getByRole("dialog", { name: "重命名研究会话" });
  await expect(rename.getByRole("textbox")).toBeFocused();
  await rename.getByRole("button", { name: "取消" }).click();
  await expect(more).toBeFocused();
  await history.getByRole("button", { name: /^隔离回放测试/ }).click();
  await expect(history).toBeHidden();
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeVisible();
  await openHistory.click();
  await history.getByRole("button", { name: "开始新实验" }).click();
  await expect(history).toBeHidden();
  await expect(page).not.toHaveURL(/threadId=/);
});

test("starter buttons fill actionable editable drafts without submitting", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, { empty: true });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  const draft = page.getByRole("textbox", { name: "消息", exact: true });
  await expect(draft).toHaveValue("");
  for (const [label, expected] of [
    ["调研某个主题的最新论文", "太阳耀斑预测近三年"],
    ["设计一份实验方案", "暂不执行实验"],
    ["预测24h内耀斑爆发情况", "从本次真实签发时刻起未来24小时"],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(draft).toHaveValue(new RegExp(expected));
    await expect(draft).toBeFocused();
    expect(await draft.inputValue()).not.toBe(label);
    expect(backend.observed.mutations).toEqual([]);
  }
  await expect(draft).toHaveValue(/HTML下载入口/);
  await draft.fill((await draft.inputValue()) + " 请保留全部测试年份。");
  await expect(draft).toHaveValue(/请保留全部测试年份。$/);
  await expect(
    page.getByRole("button", { name: "分析工作区文件", exact: true })
  ).toHaveCount(0);
  expect(backend.observed.joins).toEqual([]);
  expect(backend.observed.mutations).toEqual([]);
});

test("reconnect replays 1000 message chunks without losing the report or creating a run", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, { replay: true });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);

  // Check both the rendered report and successful SSE consumption. A fallback
  // checkpoint alone cannot pass: the browser must consume the burst without
  // a nested-update error and clear the marker once the run is terminal.
  await expect(
    page.getByRole("heading", { name: "离线回放报告", exact: true })
  ).toBeVisible();
  await expect(page.getByText(ROUTER_OUTPUT, { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("回放完成（1000块）", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("证".repeat(998), { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "编辑消息", exact: true })
  ).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(
        (id) => sessionStorage.getItem(`lg:stream:${id}`),
        THREAD_ID
      )
    )
    .toBeNull();
  expect(backend.observed.joins).toEqual([{ lastEventId: "-1" }]);
  expect(backend.observed.mutations).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);

  await page.reload();
  await expect(page.getByText("证".repeat(998), { exact: true })).toBeVisible();
  await expect(
    page.getByText("回放完成（1000块）", { exact: true })
  ).toBeVisible();
  expect(backend.observed.joins).toHaveLength(1);
  expect(backend.observed.mutations).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("cleanly dropped SSE reconnects and replays the remaining run tail", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, {
    replay: true,
    dropFirstJoin: true,
  });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);

  await expect(
    page.getByText("回放完成（1000块）", { exact: true })
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        (id) => sessionStorage.getItem(`lg:stream:${id}`),
        THREAD_ID
      )
    )
    .toBeNull();
  expect(backend.observed.joins).toEqual([
    { lastEventId: "-1" },
    { lastEventId: messageSseId(8) },
  ]);
  expect(backend.observed.mutations).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("sending one message resumes its dropped stream without exposing the router", async ({
  page,
  baseURL,
}) => {
  const { observed } = await installBackend(page, baseURL, { submitStream: true });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  await page.getByRole("textbox", { name: "消息", exact: true }).fill(HUMAN.content);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();

  await expect(page.getByText("回放完成（1000块）", { exact: true })).toBeVisible();
  await expect(page.getByText("证".repeat(998), { exact: true })).toBeVisible();
  await expect(page.getByText(ROUTER_OUTPUT, { exact: true })).toHaveCount(0);
  expect(observed.joins).toEqual([{ lastEventId: messageSseId(8) }]);
  expect(observed.mutations).toEqual([`POST /threads/${THREAD_ID}/runs/stream`]);
  expect(observed.submissions).toHaveLength(1);
  expect(observed.submissions[0]).toMatchObject({
    on_disconnect: "continue",
    stream_resumable: true,
  });
  expect(observed.unexpected).toEqual([]);
  expect(observed.errors).toEqual([]);
});

test("project inputs preserve their namespace and thread binding in read-only preview and download links", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, { projectPreview: true });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  await page
    .getByRole("button", { name: PROJECT_INPUT_PATH, exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: PROJECT_INPUT_PATH,
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText("registered solar data", { exact: true })
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "编辑文件", exact: true })
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "删除文件", exact: true })
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "复制路径", exact: true })
  ).toBeVisible();
  const download = dialog.getByRole("link", { name: "下载", exact: true });
  await expect(download).toHaveAttribute("download", "cycles.txt");
  const downloadUrl = new URL(await download.getAttribute("href"), baseURL);
  expect(downloadUrl.pathname).toBe("/api/workspace/file");
  expect(Object.fromEntries(downloadUrl.searchParams)).toEqual({
    path: PROJECT_INPUT_PATH,
    download: "1",
    threadId: THREAD_ID,
  });
  // Keep the request inside the isolated page transport. Native browser
  // download handling can bypass page interception; the server route tests
  // separately verify attachment headers and the exact registered bytes.
  const downloaded = await page.evaluate(async (url) => {
    const response = await fetch(url);
    return {
      status: response.status,
      disposition: response.headers.get("content-disposition"),
      content: await response.text(),
    };
  }, downloadUrl.toString());
  expect(downloaded).toEqual({
    status: 200,
    disposition: 'attachment; filename="cycles.txt"',
    content: PROJECT_INPUT_CONTENT,
  });
  expect(backend.observed.projectReads).toEqual([
    { threadId: THREAD_ID, path: PROJECT_INPUT_PATH, download: false },
    { threadId: THREAD_ID, path: PROJECT_INPUT_PATH, download: true },
  ]);
  expect(backend.observed.mutations).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("editing and copying preserve their state across cancellation and version selection", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, { versions: true });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(baseURL).origin,
  });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  const edit = page.getByRole("button", { name: "编辑消息", exact: true });
  const draft = page.getByRole("textbox", { name: "编辑消息", exact: true });
  await expect(
    page.getByText(NEW_HUMAN.content, { exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "复制消息", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "已复制", exact: true })
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    NEW_HUMAN.content
  );
  // State updates from the copy action must not immediately reset its feedback.
  await expect(
    page.getByRole("button", { name: "已复制", exact: true })
  ).toBeVisible();
  await edit.click();
  await expect(draft).toHaveValue(NEW_HUMAN.content);
  await draft.fill("未提交的草稿");
  await draft.press("Escape");
  await expect(draft).toHaveCount(0);
  await edit.click();
  await expect(draft).toHaveValue(NEW_HUMAN.content);
  await draft.fill("另一份未提交草稿");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(draft).toHaveCount(0);

  await page
    .getByRole("button", { name: "上一个消息版本", exact: true })
    .click();
  await expect(
    page.getByText(OLD_HUMAN.content, { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "复制消息", exact: true })
  ).toBeVisible();
  await edit.click();
  await expect(draft).toHaveValue(OLD_HUMAN.content);
  await draft.fill("切换版本前未提交的草稿");
  await draft.press("Escape");
  await page
    .getByRole("button", { name: "下一个消息版本", exact: true })
    .click();
  await expect(draft).toHaveCount(0);
  await expect(
    page.getByText(NEW_HUMAN.content, { exact: true })
  ).toBeVisible();
  await edit.click();
  await expect(draft).toHaveValue(NEW_HUMAN.content);
  // Sending unchanged text simply closes the editor; it must not create a run.
  await draft.press("Enter");
  await expect(draft).toHaveCount(0);
  expect(backend.observed.mutations).toEqual([]);
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("editing selects the Codex thread returned by the edit response", async ({
  page,
  baseURL,
}) => {
  const editedThreadId = "codex-edited-thread";
  const backend = await installBackend(page, baseURL, {
    codex: true,
    editResponseThreadId: editedThreadId,
    editResponseSnapshot: true,
  });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  await expect(page.getByText(HUMAN.content, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "编辑消息", exact: true }).click();
  const draft = page.getByRole("textbox", { name: "编辑消息", exact: true });
  await draft.fill("编辑后的问题");
  await page.getByRole("button", { name: "保存并发送", exact: true }).click();

  await expect(
    page.getByText("编辑后已切换到新 Codex 会话。", { exact: true })
  ).toBeVisible();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("threadId"))
    .toBe(editedThreadId);
  expect(backend.observed.mutations).toContain("POST /api/codex/messages/edit");
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("new Codex messages select the canonical thread returned by creation", async ({
  page,
  baseURL,
}) => {
  const canonicalThreadId = "codex-canonical-thread";
  const backend = await installBackend(page, baseURL, {
    codex: true,
    empty: true,
    canonicalThreadId,
  });
  await page.goto("/?assistantId=JW");
  const draft = page.getByRole("textbox", { name: "消息", exact: true });
  await draft.fill("创建一个新的 Codex 会话");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();

  await expect
    .poll(() => new URL(page.url()).searchParams.get("threadId"))
    .toBe(canonicalThreadId);
  expect(backend.observed.mutations).toContain("POST /api/codex/threads");
  expect(backend.observed.mutations).toContain("POST /api/codex/turns");
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

const managedModels = {
  provider: "custom-openai",
  model: "openai/gpt-5.2",
  defaultModel: "openai/gpt-5.2",
  reasoningEffort: "medium",
  models: ["openai/gpt-5.2", "openai/gpt-5.1", "google/gemini-3-pro", "google/gemini-3-flash", "deepseek/deepseek-v3.2"],
};

test("conversation model picker toggles without changing the model until selection", async ({ page, baseURL }) => {
  const { observed } = await installBackend(page, baseURL, { codex: true, managedModels });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
  const dialog = page.getByRole("dialog", { name: "选择当前会话使用的模型" });

  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await trigger.click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(dialog).toBeVisible();

  const input = page.getByRole("textbox", { name: "消息", exact: true });
  await input.click({ position: { x: 8, y: 8 } });
  await expect(dialog).toBeHidden();
  await expect(input).toBeFocused();
  expect(observed.mutations).toEqual([]);

  await trigger.click();
  await dialog.getByRole("button", { name: "选择模型 openai/gpt-5.1" }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toContainText("gpt-5.1");
  expect(observed.mutations).toEqual([`PATCH /api/codex/threads/${THREAD_ID}/metadata`]);
});

test("conversation model picker saves effort independently of model and restores the configured default", async ({ page, baseURL }) => {
  const { observed } = await installBackend(page, baseURL, { codex: true, managedModels });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
  const dialog = page.getByRole("dialog", { name: "选择当前会话使用的模型" });
  const slider = dialog.getByRole("slider", { name: "思考强度" });
  await trigger.click();
  await expect(slider).toHaveAttribute("aria-valuetext", "中");
  await slider.hover();
  await page.mouse.wheel(0, -80);
  await expect(slider).toHaveAttribute("aria-valuetext", "高");
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", "极高");
  await dialog.getByRole("button", { name: "选择模型 openai/gpt-5.1" }).click();
  await trigger.click();
  await expect(slider).toHaveValue("5");
  await dialog.getByRole("button", { name: "恢复默认模型" }).click();
  await expect(trigger).toContainText("gpt-5.2");
  await page.reload();
  await trigger.click();
  await expect(slider).toHaveValue("5");
  await dialog.getByRole("button", { name: "恢复默认强度" }).click();
  await expect(slider).toHaveValue("3");
  await slider.click({ position: { x: 3, y: 12 } });
  await expect(slider).toHaveAttribute("aria-valuetext", "关闭");
  await trigger.click();
  await page.getByRole("textbox", { name: "消息", exact: true }).fill("只对当前会话关闭思考");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => observed.turnEfforts).toEqual(["none"]);
  expect(observed.mutations).not.toContain("POST /api/model-config");
});

test("conversation model picker stages effort for the first turn on the canonical thread", async ({ page, baseURL }) => {
  const { observed } = await installBackend(page, baseURL, {
    codex: true, empty: true, canonicalThreadId: "canonical-picker", managedModels,
  });
  await page.goto("/?assistantId=JW");
  const trigger = page.getByRole("button", { name: "更改当前会话的模型" });
  await trigger.click();
  await page.getByRole("dialog").getByRole("button", { name: "极低", exact: true }).click();
  const project = page.getByRole("button", { name: "选择项目工作区" });
  await project.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(project).toHaveAttribute("aria-expanded", "true");
  await project.click();
  expect(observed.mutations).toEqual([]);
  await page.getByRole("textbox", { name: "消息", exact: true }).fill("创建会话");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect.poll(() => observed.turnEfforts).toEqual(["minimal"]);
  await trigger.click();
  await expect(page.getByRole("slider", { name: "思考强度" })).toHaveValue("1");
});

test("conversation model picker uses only model-management models", async ({
  page,
  baseURL,
}) => {
  const backend = await installBackend(page, baseURL, { codex: true, managedModels });
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);

  const modelButton = page.getByRole("button", { name: "更改当前会话的模型" });
  await modelButton.click();
  const dialog = page.getByRole("dialog");
  const currentModel = dialog.getByRole("button", { name: "选择模型 openai/gpt-5.2" });
  const otherModel = dialog.getByRole("button", { name: "选择模型 openai/gpt-5.1" });
  await expect(currentModel).toBeVisible();
  await expect(otherModel).toBeVisible();
  if (process.env.MODEL_PICKER_SCREENSHOT_PATH) {
    await page.screenshot({ path: process.env.MODEL_PICKER_SCREENSHOT_PATH });
  }
  if (process.env.MODEL_PICKER_DARK_SCREENSHOT_PATH) {
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({
      path: process.env.MODEL_PICKER_DARK_SCREENSHOT_PATH,
      animations: "disabled",
    });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
  }
  await expect(dialog.getByPlaceholder("搜索模型")).toBeVisible();
  const all = dialog.getByRole("button", { name: "全部模型" });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "筛选 OpenAI" }).click();
  await expect(currentModel).toBeVisible();
  const gemini = dialog.getByRole("button", { name: "选择模型 google/gemini-3-pro" });
  await expect(gemini).toHaveCount(0);
  await all.click();
  await expect(gemini).toBeVisible();
  await dialog.getByPlaceholder("搜索模型").fill("5.1");
  await expect(otherModel).toBeVisible();
  await expect(currentModel).toHaveCount(0);
  await dialog.getByPlaceholder("搜索模型").fill("no-such-model");
  await expect(dialog.getByText(/没有匹配/)).toBeVisible();
  await dialog.getByRole("button", { name: "清空搜索" }).click();
  await expect(currentModel).toBeVisible();
  await expect(dialog.getByText("仅对当前研究会话生效")).toBeVisible();
  await expect(dialog.getByText("claude-sonnet-4-6")).toHaveCount(0);
  await expect(dialog.getByText("/api/models", { exact: false })).toHaveCount(0);
  await expect(dialog.getByText("精选模型", { exact: false })).toHaveCount(0);

  const modelButtonBox = await modelButton.boundingBox();
  const dialogBox = await dialog.boundingBox();
  expect(modelButtonBox).not.toBeNull();
  expect(dialogBox).not.toBeNull();
  expect(dialogBox.width).toBeLessThanOrEqual(544);
  expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(modelButtonBox.y);
  expect(Math.abs(dialogBox.x - modelButtonBox.x)).toBeLessThanOrEqual(8);

  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.MODEL_PICKER_MOBILE_SCREENSHOT_PATH) {
    await page.screenshot({
      path: process.env.MODEL_PICKER_MOBILE_SCREENSHOT_PATH,
      animations: "disabled",
    });
  }
  const mobileDialogBox = await dialog.boundingBox();
  expect(mobileDialogBox).not.toBeNull();
  expect(mobileDialogBox.x).toBeGreaterThanOrEqual(8);
  expect(mobileDialogBox.x + mobileDialogBox.width).toBeLessThanOrEqual(382);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(modelButton).toBeFocused();
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
  await modelButton.click();
  await dialog.getByRole("button", { name: "配置模型" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("main", { name: "模型管理" })).toBeVisible();
});

test("tool approval menu opens above the trigger and switches mode", async ({ page, baseURL }) => {
  const backend = await installBackend(page, baseURL);
  await page.goto(`/?threadId=${THREAD_ID}&assistantId=JW`);
  const approvalButton = page.getByRole("button", { name: "手动批准", exact: true });
  await approvalButton.click();
  const approvalMenu = page.getByRole("menu", { name: "工具审批模式" });
  await expect(approvalMenu.getByRole("menuitemradio", { name: /自动批准/ })).toBeVisible();
  const approvalButtonBox = await approvalButton.boundingBox();
  const approvalMenuBox = await approvalMenu.boundingBox();
  expect(approvalButtonBox).not.toBeNull();
  expect(approvalMenuBox).not.toBeNull();
  expect(approvalMenuBox.y + approvalMenuBox.height).toBeLessThanOrEqual(approvalButtonBox.y);
  expect(Math.abs(approvalMenuBox.x - approvalButtonBox.x)).toBeLessThanOrEqual(8);

  await approvalMenu.getByRole("menuitemradio", { name: /自动批准/ }).click();
  await expect(page.getByRole("button", { name: "自动批准", exact: true })).toBeVisible();
  expect(backend.observed.unexpected).toEqual([]);
  expect(backend.observed.errors).toEqual([]);
});

test("context usage indicator shows real Codex token usage and warning at >=80%", async ({
  page,
  baseURL,
}) => {
  await installBackend(page, baseURL, {
    codex: true,
    codexTokenUsage: {
      last: {
        totalTokens: 168000,
        inputTokens: 152000,
        cachedInputTokens: 96000,
        cacheWriteInputTokens: 0,
        outputTokens: 16000,
        reasoningOutputTokens: 3200,
      },
      total: {
        totalTokens: 284000,
      },
      modelContextWindow: 200000,
    },
  });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const indicator = page.getByRole("button", { name: /上下文占用 84%/ });
  await expect(indicator).toBeVisible();
  await indicator.click();

  const dialog = page.getByRole("dialog", { name: "上下文占用详情" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("实时")).toBeVisible();
  await expect(dialog.getByText("168k")).toBeVisible();
  await expect(dialog.getByText(/上限 200k tokens/)).toBeVisible();
  await expect(dialog.getByText(/上下文占用已达高水位/)).toBeVisible();
});
for (const failCleanup of [false, true]) {
  test(
    failCleanup
      ? "stale Codex regeneration reports an unconfirmed cleanup"
      : "stale Codex regeneration confirms cleanup after switching sessions",
    async ({ page, baseURL }) => {
      const backend = await installBackend(page, baseURL, {
        codex: true,
        regenerationFlow: true,
        holdRegeneration: true,
        failRegenerationCleanup: failCleanup,
        threadTitle: "Codex regeneration fixture",
      });
      await page.goto(`/?threadId=${THREAD_ID}`);

      await expect(
        page.getByText("可安全重生成的最终回答。", { exact: true })
      ).toBeVisible();
      const regenerate = page.getByRole("button", {
        name: "重新生成回答",
        exact: true,
      });
      await expect(regenerate).toBeEnabled();
      await regenerate.click();
      await expect.poll(() => backend.regeneration.starts.length).toBe(1);

      const history = page.getByRole("complementary", { name: "研究会话" });
      await history.getByRole("button", { name: "开始新实验" }).click();
      await expect(page).not.toHaveURL(/threadId=/);
      backend.regeneration.release();

      await expect.poll(() => backend.regeneration.cleanup.length).toBe(1);
      expect(backend.regeneration.cleanup[0]).toEqual({
        turnId: "regeneration-turn",
      });
      if (failCleanup) {
        await expect(
          page.getByText(/Regeneration cancellation was not confirmed/)
        ).toBeVisible();
      } else {
        await expect(
          page.getByText("会话已切换；本次重生成已停止并清理临时会话。")
        ).toBeVisible();
      }
      expect(backend.observed.unexpected).toEqual([]);
      expect(backend.observed.errors).toEqual([]);
    }
  );
}


test("research jobs follow progress, paired regressions and independent review", async ({ page, baseURL }) => {
  const job = { job_id: "denoise", name: "声学降噪实验", status: "running", progress: 35 };
  const researchJobs = [job];
  await installBackend(page, baseURL, { codex: true, researchJobs });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const card = page.getByRole("region", { name: "科研进度与对照" });
  await expect(card.getByText("运行中 · 35%")).toBeVisible();
  delete job.progress;
  Object.assign(job, { status: "completed", comparison: {
    changed: "修改滤波器", protocol: "录音数据验证集", paired_n: 2, limitation: "按 ID 配对。",
    metrics: [{name: "误差", direction: "lower", baseline: 4, candidate: 3, delta: -1, outcome: "improved",
      improved: 1, regressed: 1, unchanged: 0, improved_cases: [{id: "sample-A", baseline: 6, candidate: 3}], regressed_cases: [{id: "sample-B", baseline: 2, candidate: 3}]}],
    artifacts: [{path: "deliverables/compare.md"}, {path: "deliverables/compare.json"}, {path:"deliverables/baseline.csv"}, {path:"work/new.csv"}],
  }});
  researchJobs.push({ job_id: "review", name: "独立复核", status: "review_returned", review: "请复查环境噪声。" });
  await card.getByText(/修改滤波器/).click();
  await card.getByText("退化 1", { exact: true }).click();
  await expect(card.getByText(/sample-B/)).toBeVisible();
  await expect(card.getByRole("link", { name: "对照报告" })).toHaveAttribute("href", /compare.md.*threadId=/);
  await card.getByText(/查看复核意见/).click();
  await expect(card.getByText("请复查环境噪声。")).toBeVisible();
  await expect(card.getByText(/sample-A/)).toBeVisible();
  const path = test.info().outputPath("research-comparison.png");
  await card.screenshot({path});
  await test.info().attach("科研交付示例", {path, contentType: "image/png"});
});

test("research jobs replay reveals truth only on the observation frame", async ({ page, baseURL }) => {
  const researchJobs = [{
    job_id: "rain", name: "降水预报", status: "verified", frames: [
      {time: 1000000000, phase:"issued", probability:0.75},
      {time: 1000086400, phase:"awaiting_truth"},
      {time: 1000086450, phase:"verified", outcome:false, delay_seconds:50},
    ],
  }, {
    job_id:"wave", name:"声学降噪复算", status:"compared", comparison:{
      changed:"频段滤波", protocol:"同一录音切片", paired_n:2, limitation:"按录音配对", metrics:[],
      frames:[{id:"音频 A",baseline:{loss:4},candidate:{loss:2},baseline_row:1,candidate_row:2},
        {id:"音频 B",baseline:{loss:2},candidate:{loss:3},baseline_row:2,candidate_row:1}],
      artifacts:[{path:"deliverables/report.md"},{path:"deliverables/stats.json"},{path:"deliverables/base.csv"},{path:"work/filtered.csv"},{path:"deliverables/compare.svg"}],
    }
  }, {job_id:"note",name:"复核",status:"review_returned",review:"注意重复样本",attachments:[{path:"deliverables/appendix.md"},{path:"deliverables/reply.md"}]},
  {job_id:"zip",kind:"package",name:"可复现实验包",status:"completed",attachments:[{path:"deliverables/research.zip"}]}];
  await installBackend(page, baseURL, { codex: true, researchJobs });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const card = page.getByRole("region", { name:"科研进度与对照" });
  const replay=card.getByRole("region",{name:"科研回放"}).first();
  await expect(replay.getByText("签发概率 75%")).toBeVisible();
  await expect(replay.getByText(/未发生/)).toHaveCount(0);
  await replay.getByRole("button",{name:"播放"}).click();
  await expect(replay.getByText(/等待真实观测/)).toBeVisible();
  await replay.getByRole("button",{name:"暂停"}).click();
  await replay.getByRole("slider").press("End");
  await expect(replay.getByText(/未发生 · 延迟 50 秒/)).toBeVisible();
  await replay.screenshot({path:test.info().outputPath("forecast-truth.png")});
  await replay.getByRole("slider").press("Home");
  await expect(replay.getByText(/未发生/)).toHaveCount(0);
  await card.getByText(/频段滤波/).first().click();
  const samples=card.getByRole("region",{name:"科研回放"}).last();
  await samples.getByRole("slider").press("End");
  await expect(samples.getByText(/音频 B · 基线第 2 条/)).toBeVisible();
  await samples.locator("svg").click({position:{x:5,y:25}});
  await expect(samples.getByText(/音频 A · 基线第 1 条/)).toBeVisible();
  await samples.scrollIntoViewIfNeeded();
  await samples.screenshot({path:test.info().outputPath("paired-samples.png")});
  await samples.getByRole("slider").press("End");
  await expect(samples.getByText(/音频 B · 基线第 2 条/)).toBeVisible();
  await samples.getByText("查看实验步骤").click();
  await expect(samples.getByText(/base.csv/)).toBeVisible();
  await expect(card.getByRole("link",{name:"作者更正与回应"})).toHaveAttribute("href",/reply.md/);
  await expect(card.getByRole("link",{name:"下载复算包"})).toHaveAttribute("href",/research.zip/);
  await card.screenshot({path:test.info().outputPath("research-replay.png")});
});
