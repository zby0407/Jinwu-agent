import assert from "node:assert/strict";

export const botThreadId = "b07b0d0e-0000-4000-8000-000000000001";
export const botSessionThreadId = "c7e341bc-9172-4917-bf00-9569d4a88c46";
export const normalThreadId = "d9b341bc-9172-4917-bf00-9569d4a88c47";
const now = "2026-12-11T06:00:00Z";
const botActor = { kind: "bot", thread_id: botThreadId };
const userActor = { kind: "user", thread_id: null };

function fixtureTask({ code, title, status, priority = "normal", assigned = null, result = null, comments = 0 }) {
  return {
    id: `00000000-0000-4000-8000-${code.replace("TASK-", "").padStart(12, "0")}`,
    code, title, description: "由金乌 bot 跟进的任务。", status, priority, revision: 1,
    created_by: botActor, assigned_thread_id: assigned, active_dispatch_id: null,
    latest_dispatch: assigned ? {
      id: crypto.randomUUID(), thread_id: assigned, runtime: "codex", workspace_path: "/workspace/runs/research",
      state: status === "in_progress" ? "running" : "finished", run_id: null, error: null, created_at: now, updated_at: now,
    } : null,
    result, cancellation_reason: null, comment_count: comments,
    created_at: now, updated_at: now,
    completed_at: result ? now : null, canceled_at: null,
  };
}

function makeResult(task, conclusion, artifacts = []) {
  return {
    id: crypto.randomUUID(), conclusion,
    artifacts: artifacts.map((input, index) => ({
      id: `artifact-${task.id}-${index + 1}`, label: input.label, filename: input.path.split("/").at(-1),
      media_type: "text/markdown", size_bytes: 2048, sha256: "b".repeat(64), thread_id: input.thread_id,
      workspace_path: "/workspace/runs/research", path: input.path,
      download_path: `/api/tasks/${task.id}/artifacts/artifact-${task.id}-${index + 1}`,
    })),
    author: botActor, dispatch_id: null, created_at: now,
  };
}

export async function mockBotBackend(page, { messages = [], infoDelayMs = 0, swarms = [], botStatus = "idle" } = {}) {
  const deliverableTask = fixtureTask({ code: "TASK-3", title: "复核太阳风数据处理结果", status: "done" });
  deliverableTask.result = makeResult(deliverableTask, "复核完成：数据版本一致，报告已交付。", [{ thread_id: botSessionThreadId, path: "deliverables/review.md", label: "复核报告" }]);
  deliverableTask.completed_at = now;
  const tasks = [
    fixtureTask({ code: "TASK-1", title: "比较两批耀斑预报的误差", status: "in_progress", priority: "high", assigned: botSessionThreadId, comments: 2 }),
    fixtureTask({ code: "TASK-2", title: "整理活动区观测资料", status: "todo" }),
    deliverableTask,
    fixtureTask({ code: "TASK-4", title: "旧数据清洗方案", status: "canceled" }),
  ];
  const comments = new Map();
  const activities = new Map();
  const results = new Map();
  const requests = [];
  const conversations = [
    { thread_id: botSessionThreadId, title: "活动区预报误差分析", runtime: "codex", status: "idle", workspace_path: "/workspace/runs/research", updated_at: now, dispatchable: true, unavailable_reason: null },
    { thread_id: normalThreadId, title: "太阳风数据整理", runtime: "codex", status: "idle", workspace_path: "/workspace/other", updated_at: now, dispatchable: true, unavailable_reason: null },
  ];
  let revision = 12;
  let paused = false;
  let enableCalls = 0;
  let snapshotItems = messages.map((message, index) => message.role === "user"
    ? { id: `item-${index + 1}`, type: "userMessage", turnId: `turn-${index + 1}`, content: [{ type: "text", text: message.content }] }
    : { id: `item-${index + 1}`, type: "agentMessage", turnId: `turn-${index + 1}`, phase: "final", text: message.content });
  const archivedThreads = new Map();
  let archiveSeq = 0;
  const summarizeItems = (id, items, isCurrent, titleOverride) => {
    const firstUser = items.find(item => item.type === "userMessage")?.content?.[0]?.text ?? "";
    const lastText = [...items].reverse().map(item => item.type === "agentMessage" ? item.text : item.content?.[0]?.text ?? "").find(Boolean) ?? "";
    return {
      thread_id: id,
      title: titleOverride || (firstUser ? firstUser.slice(0, 40) : "金乌 bot"),
      preview: lastText.slice(0, 80),
      message_count: items.length,
      created_at: 1765430400,
      updated_at: 1765430400,
      archived_at: isCurrent ? null : 1765430450,
      is_current: isCurrent,
      status: "idle",
    };
  };
  const botConversationsList = () => {
    const list = [];
    if (snapshotItems.length > 0) {
      list.push(summarizeItems(botThreadId, snapshotItems, true));
    }
    for (const [id, entry] of archivedThreads.entries()) {
      list.push(summarizeItems(id, entry.items, false, entry.title));
    }
    return list;
  };
  const deliverables = () => tasks.filter(task => task.result).map(task => ({
    task_id: task.id, code: task.code, title: task.title, status: task.status, result: task.result, completed_at: task.completed_at ?? now,
  }));
  const botInfo = () => ({
    thread_id: botThreadId, title: "金乌 bot", kind: "bot",
    status: botStatus,
    updated_at: 1765430400, has_conversation: snapshotItems.length > 0, paused,
  });
  const envelope = task => ({ task, workspace_revision: revision });
  const pageOf = items => ({ items, next_cursor: null, total: items.length, workspace_revision: revision });
  const bump = task => { task.revision += 1; task.updated_at = new Date().toISOString(); revision += 1; };
  const event = (task, type, actor = userActor, data = {}) => {
    const list = activities.get(task.id) ?? [];
    list.push({ seq: list.length + 1, type, actor, data, created_at: new Date().toISOString() });
    activities.set(task.id, list);
  };

  await page.addInitScript(() => localStorage.setItem("jw-config", JSON.stringify({ deploymentUrl: "/be", assistantId: "JW" })));
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    const error = (code, message, status = 409) => json({ error: { code, message, details: {}, request_id: "mock-request" } }, status);
    const body = method === "GET" ? null : request.postDataJSON();
    const testOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:4717").origin;
    if (url.origin !== testOrigin) return route.abort("blockedbyclient");

    if (url.pathname.startsWith("/be/")) {
      const path = url.pathname.slice(3);
      if (path === "/api/bot") {
        if (infoDelayMs) await new Promise(resolve => setTimeout(resolve, infoDelayMs));
        return json({ bot: botInfo() });
      }
      if (path === "/api/bot/enable" && method === "POST") {
        enableCalls += 1;
        paused = false;
        return json({ bot: botInfo() });
      }
      if (path === "/api/bot/conversations" && method === "GET") {
        return json({ active_thread_id: botThreadId, conversations: botConversationsList() });
      }
      if (path === "/api/bot/conversations/new" && method === "POST") {
        let archived = null;
        if (snapshotItems.length > 0) {
          archiveSeq += 1;
          const id = `b07b0d0e-0000-4000-8000-${String(archiveSeq + 10).padStart(12, "0")}`;
          const summary = summarizeItems(id, snapshotItems, false);
          archivedThreads.set(id, { items: [...snapshotItems], title: summary.title });
          archived = summary;
          snapshotItems = [];
        }
        paused = false;
        return json({ bot: botInfo(), archived, conversations: botConversationsList() });
      }
      if (path.startsWith("/api/bot/conversations/") && path.endsWith("/activate") && method === "POST") {
        const targetId = path.slice("/api/bot/conversations/".length, -"/activate".length);
        const entry = archivedThreads.get(targetId);
        if (!entry) return error("conversation_not_found", "未找到该金乌 bot 历史对话", 404);
        if (snapshotItems.length > 0) {
          archiveSeq += 1;
          const id = `b07b0d0e-0000-4000-8000-${String(archiveSeq + 10).padStart(12, "0")}`;
          const summary = summarizeItems(id, snapshotItems, false);
          archivedThreads.set(id, { items: [...snapshotItems], title: summary.title });
        }
        snapshotItems = [...entry.items];
        archivedThreads.delete(targetId);
        paused = false;
        return json({ bot: botInfo(), conversations: botConversationsList() });
      }
      if (path.startsWith("/api/bot/conversations/") && method === "DELETE") {
        const targetId = path.slice("/api/bot/conversations/".length);
        if (!archivedThreads.has(targetId)) return error("conversation_not_found", "未找到该金乌 bot 历史对话", 404);
        archivedThreads.delete(targetId);
        return json({ deleted: true, thread_id: targetId, conversations: botConversationsList() });
      }
      if (path === "/api/bot/overview") return json({ bot: botInfo(), workspace_revision: revision, tasks, swarms, deliverables: deliverables() });
      if (path === "/api/tasks/changes") return json({ revision, changed: Number(url.searchParams.get("since")) !== revision });
      if (path === "/api/tasks/conversations") return json(pageOf(conversations));
      if (path === "/api/tasks/dispatch-models") return json({
        model_provider: "custom-openai",
        models: ["atlas/research-pro", "atlas/research-flash", "orion/research-pro"],
      });
      if (path === "/api/tasks" && method === "GET") return json(pageOf(tasks));
      if (path === "/api/tasks" && method === "POST") {
        requests.push({ method, path, body, key: request.headers()["idempotency-key"] });
        const task = fixtureTask({ code: `TASK-${tasks.length + 1}`, title: body.title, status: body.status ?? "todo", priority: body.priority ?? "normal" });
        task.description = body.description ?? "";
        tasks.unshift(task);
        bump(task);
        event(task, "created");
        return json(envelope(task), 201);
      }
      if (path.startsWith("/api/tasks/")) {
        requests.push({ method, path, body, key: request.headers()["idempotency-key"] });
        const rest = path.slice("/api/tasks/".length);
        const [id, action] = rest.split("/");
        const task = tasks.find(item => item.id === id);
        if (!task) return error("task_not_found", "任务不存在", 404);
        if (action === "comments" && method === "GET") return json(pageOf(comments.get(id) ?? []));
        if (action === "activity" && method === "GET") return json(pageOf(activities.get(id) ?? []));
        if (action === "results" && method === "GET") return json(pageOf(results.get(id) ?? []));
        if (action === "comments" && method === "POST") {
          assert.ok(request.headers()["idempotency-key"], "task comment needs an idempotency key");
          const comment = { id: crypto.randomUUID(), body: body.body ?? "", artifacts: [], author: userActor, created_at: new Date().toISOString() };
          const list = comments.get(id) ?? [];
          list.push(comment);
          comments.set(id, list);
          task.comment_count += 1;
          bump(task);
          event(task, "commented", userActor, { comment_id: comment.id });
          return json({ comment, task, workspace_revision: revision }, 201);
        }
        if (action === "complete" && method === "POST") {
          assert.ok(request.headers()["idempotency-key"], "task complete needs an idempotency key");
          if (!body.conclusion?.trim()) return error("completion_required", "请填写结论");
          task.status = "done";
          task.result = makeResult(task, body.conclusion);
          task.completed_at = new Date().toISOString();
          task.active_dispatch_id = null;
          bump(task);
          event(task, "completed", userActor, { result_id: task.result.id });
          return json(envelope(task));
        }
        if (action === "cancel" && method === "POST") {
          task.status = "canceled";
          task.cancellation_reason = body.reason;
          task.canceled_at = new Date().toISOString();
          bump(task);
          event(task, "canceled", userActor, { reason: body.reason });
          return json(envelope(task));
        }
        if (action === "reopen" && method === "POST") {
          task.status = "todo";
          task.result = null;
          task.cancellation_reason = null;
          task.completed_at = null;
          task.canceled_at = null;
          bump(task);
          event(task, "reopened", userActor);
          return json(envelope(task));
        }
        if (action === "dispatch" && method === "POST") {
          assert.ok(request.headers()["idempotency-key"], "task dispatch needs an idempotency key");
          const threadId = body.target?.kind === "existing" ? body.target.thread_id : "aaaaaaaa-0000-4000-8000-0000000000aa";
          task.status = "in_progress";
          task.assigned_thread_id = threadId;
          task.active_dispatch_id = crypto.randomUUID();
          task.latest_dispatch = { id: task.active_dispatch_id, thread_id: threadId, runtime: "codex", workspace_path: "/workspace/runs/research", state: "pending", run_id: null, error: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
          if (body.model) Object.assign(task.latest_dispatch, { model: body.model, model_provider: body.model_provider });
          bump(task);
          event(task, "dispatched", userActor, { dispatch_id: task.active_dispatch_id });
          return json({ task, dispatch: task.latest_dispatch, workspace_revision: revision }, 202);
        }
        if (!action && method === "PATCH") {
          Object.assign(task, { title: body.title ?? task.title, description: body.description ?? task.description, status: body.status ?? task.status, priority: body.priority ?? task.priority });
          bump(task);
          event(task, "updated", userActor, { changed_fields: Object.keys(body).filter(key => key !== "expected_revision") });
          return json(envelope(task));
        }
        if (!action && method === "GET") return json(envelope(task));
        if (action?.startsWith("artifacts")) return route.fulfill({ contentType: "text/markdown", headers: { "Content-Disposition": 'attachment; filename="review.md"' }, body: "# 复核报告\n\n数据版本一致。" });
        return error("validation_error", `Unexpected task request ${method} ${path}`, 400);
      }
      if (path === "/api/runtime-status") return json({ backendReady: true, canSend: true, agentRuntime: "codex", elapsedMs: 0, agent: { state: "ready" } });
      if (path === "/api/codex/branches") return json({ branches: [], messageBranches: [] });
      if (path === "/api/codex/threads/list") return json({ threads: [
        { id: botThreadId, title: "金乌 bot", kind: "bot", status: "idle", updatedAt: 1765430400 },
        { id: normalThreadId, title: "太阳风数据整理", kind: "chat", status: "idle", updatedAt: 1765430400 },
      ] });
      if (path === `/api/codex/threads/${botThreadId}/delete` && method === "POST") {
        paused = true;
        snapshotItems = [];
        return json({ ok: true });
      }
      if (path === `/api/codex/threads/${botThreadId}`) return json({
        thread: snapshotItems.length ? { threadId: botThreadId, title: "金乌 bot", kind: "bot" } : null,
        messages: [], items: snapshotItems, activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [],
      });
      if (path.startsWith("/api/codex/threads/")) {
        const tid = path.slice("/api/codex/threads/".length);
        if (archivedThreads.has(tid)) {
          const entry = archivedThreads.get(tid);
          return json({
            thread: { threadId: tid, title: entry.title, kind: "bot", botArchived: true },
            messages: [], items: entry.items, activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [],
          });
        }
      }
      if (path === `/api/codex/threads/${normalThreadId}`) return json({ thread: { threadId: normalThreadId, title: "太阳风数据整理" }, messages: [], items: [], activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [] });
      if (path.endsWith("/events")) return route.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: "" });
      if (path.endsWith("/metadata")) return json({ thread: null, modelOverride: null });
      if (path === "/api/codex/turns" && method === "POST") {
        requests.push({ method, path, body });
        snapshotItems = [...snapshotItems, { id: `item-${snapshotItems.length + 1}`, type: "userMessage", turnId: `turn-${snapshotItems.length + 1}`, content: [{ type: "text", text: body.text }] }];
        return json({ threadId: body.threadId, turnId: "turn-1" });
      }
      if (path === "/api/codex/threads" && method === "POST") return json({ threadId: body.threadId });
      return json({});
    }

    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/jw-config") return json({ desktopManaged: false });
      if (url.pathname === "/api/model-config") return json({ ok: true, available: true, configured: false, schema: [] });
      if (url.pathname === "/api/workspace") return json({ entries: [], truncated: false });
      if (url.pathname === "/api/workspace/bind") return json({ binding: { workspace: "/workspace/runs/research" } });
      if (url.pathname === "/api/memory") {
        const rel = url.searchParams.get("path");
        if (rel) return json({ path: rel, content: "# 用户档案\n\n专注太阳物理与耀斑预报研究。" });
        return json({
          entries: [
            { path: "profile/USER_PROFILE.md", size: 64, mtime: 1765430400, editable: true },
            { path: "profile/RESEARCH_TASTE.md", size: 48, mtime: 1765430400, editable: true },
          ],
        });
      }
      if (url.pathname === "/api/memory/observations") {
        return json({
          nodes: [
            { id: "obs-1", path: "observations/obs-1.md", summary: "优先使用 24 小时前向窗口校验耀斑预报。", memory_type: "preference", scope: "default", created_at: now, degree: 1 },
          ],
          edges: [],
        });
      }
      return json({});
    }
    return route.continue();
  });

  return {
    tasks,
    conversations,
    event,
    requests,
    get enableCalls() { return enableCalls; },
    setPaused(value) { paused = value; },
    setMessages(value) {
      snapshotItems = value.map((message, index) => message.role === "user"
        ? { id: `item-${index + 1}`, type: "userMessage", turnId: `turn-${index + 1}`, content: [{ type: "text", text: message.content }] }
        : { id: `item-${index + 1}`, type: "agentMessage", turnId: `turn-${index + 1}`, phase: "final", text: message.content });
    },
  };
}
