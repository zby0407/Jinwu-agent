import assert from "node:assert/strict";

export const taskThreadId = "c7e341bc-9172-4917-bf00-9569d4a88c46";
export const otherTaskThreadId = "a8e341bc-9172-4917-bf00-9569d4a88c46";
const user = { kind: "user", thread_id: null };
const agent = { kind: "agent", thread_id: taskThreadId };
const now = "2026-12-09T02:30:00Z";
const titles = ["比较两批耀斑预报的误差", "整理活动区观测资料", "评估磁场特征的稳定性", "复核太阳风数据处理结果", "交付本周研究报告", "旧数据清洗方案"];

export function taskFixture(index = 0, status = "todo") {
  return {
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    code: `TASK-${index + 1}`, title: titles[index] ?? "新研究任务", description: "比较近期观测数据，记录误差来源并形成可复查的分析结论。\n\n- 汇总输入数据\n- 验证分析结果",
    status, priority: ["high", "normal", "urgent", "normal", "low", "low"][index] ?? "normal",
    revision: 1, created_by: user, assigned_thread_id: index === 2 ? taskThreadId : null,
    active_dispatch_id: null, latest_dispatch: null, result: null, cancellation_reason: status === "canceled" ? "数据源已替换" : null,
    comment_count: 0, created_at: now, updated_at: now, completed_at: status === "done" ? now : null, canceled_at: status === "canceled" ? now : null,
  };
}

export async function mockTaskBackend(page, { seeded = false } = {}) {
  const tasks = seeded ? ["todo", "backlog", "in_progress", "in_review", "done", "canceled"].map((status, index) => taskFixture(index, status)) : [];
  const comments = new Map();
  const results = new Map();
  const activities = new Map();
  const requests = [];
  const unexpected = [];
  const keys = new Map();
  let revision = 1;
  let sequence = tasks.length;
  let failChanges = false;
  let conflictNext = false;
  const conversations = [
    { thread_id: taskThreadId, title: "活动区预报误差分析", runtime: "codex", status: "idle", workspace_path: "/workspace/runs/research", updated_at: now, dispatchable: true, unavailable_reason: null },
    { thread_id: otherTaskThreadId, title: "太阳风数据整理", runtime: "codex", status: "idle", workspace_path: "/workspace/other", updated_at: now, dispatchable: true, unavailable_reason: null },
  ];
  const envelope = task => ({ task, workspace_revision: revision });
  const pageOf = items => ({ items, next_cursor: null, total: items.length, workspace_revision: revision });
  function update(task) { task.revision += 1; task.updated_at = new Date().toISOString(); revision += 1; }
  function event(task, type, actor = user, data = {}) {
    const list = activities.get(task.id) ?? [];
    list.push({ seq: list.length + 1, type, actor, data, created_at: new Date().toISOString() }); activities.set(task.id, list);
  }
  function result(task, conclusion, actor = user, artifactInputs = []) {
    const inputs = artifactInputs === true ? [{ thread_id: taskThreadId, path: "deliverables/analysis.md", label: "误差分析报告" }] : artifactInputs;
    const value = { id: crypto.randomUUID(), conclusion, artifacts: inputs.map((input, index) => ({ id: `result-artifact-${index + 1}`, label: input.label || input.path.split("/").at(-1), filename: input.path.split("/").at(-1), media_type: "application/octet-stream", size_bytes: 92, sha256: "a".repeat(64), thread_id: input.thread_id, workspace_path: input.thread_id === otherTaskThreadId ? "/workspace/other" : "/workspace/runs/research", path: input.path, download_path: `/api/tasks/${task.id}/artifacts/result-artifact-${index + 1}` })), author: actor, dispatch_id: task.active_dispatch_id, created_at: new Date().toISOString() };
    const history = results.get(task.id) ?? []; history.push(value); results.set(task.id, history);
    task.result = value; task.status = "done"; task.completed_at = value.created_at; task.active_dispatch_id = null;
    update(task); event(task, "completed", actor, { result_id: value.id }); return value;
  }

  await page.addInitScript(() => localStorage.setItem("jw-config", JSON.stringify({ deploymentUrl: "/be", assistantId: "JW" })));
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    const error = (code, message, status = 409) => json({ error: { code, message, details: {}, request_id: "mock-request" } }, status);
    const testOrigin = new URL(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:4717").origin;
    if (url.origin !== testOrigin) return route.abort("blockedbyclient");
    if (url.pathname.startsWith("/be/")) {
      const path = url.pathname.slice(3);
      if (path === "/api/tasks/changes") {
        if (failChanges) return error("task_store_unavailable", "任务服务暂时不可用", 503);
        return json({ revision, changed: Number(url.searchParams.get("since")) !== revision });
      }
      if (path === "/api/tasks/conversations") return json(pageOf(conversations));
      if (path === "/api/tasks" || path.startsWith("/api/tasks/")) {
        const body = method === "GET" ? null : request.postDataJSON();
        requests.push({ method, path, body, key: request.headers()["idempotency-key"] });
        if (method === "POST") {
          assert.ok(request.headers()["idempotency-key"], "All task POST requests need an idempotency key");
          const identity = `${path}:${request.headers()["idempotency-key"]}`;
          if (keys.has(identity)) { assert.deepEqual(keys.get(identity).body, body); return json(keys.get(identity).response, keys.get(identity).status); }
        }
        const respond = (response, status = 200) => {
          if (method === "POST") keys.set(`${path}:${request.headers()["idempotency-key"]}`, { body, response: structuredClone(response), status });
          return json(response, status);
        };
        if (path === "/api/tasks") {
          if (method === "GET") {
            const filtered = tasks.filter(task => (!url.searchParams.get("status") || url.searchParams.get("status").split(",").includes(task.status)) && (!url.searchParams.get("priority") || url.searchParams.get("priority").split(",").includes(task.priority)) && (!url.searchParams.get("assignee_thread_id") || (url.searchParams.get("assignee_thread_id") === "none" ? !task.assigned_thread_id : task.assigned_thread_id === url.searchParams.get("assignee_thread_id"))) && (!url.searchParams.get("q") || `${task.code} ${task.title} ${task.description}`.toLowerCase().includes(url.searchParams.get("q").toLowerCase())));
            const thread = url.searchParams.get("conversation_thread_id");
            const related = thread ? filtered.filter(task =>
              (task.assigned_thread_id === thread && !["done", "canceled"].includes(task.status)) ||
              (task.created_by.kind === "research" && task.created_by.thread_id === thread && task.swarm?.role === "parent")
            ).map(task => task.swarm ? { ...task, swarm: { ...task.swarm, proposals: undefined, branches: undefined, synthesis: undefined } } : task) : filtered;
            return json(pageOf(related.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id))));
          }
          assert.deepEqual(Object.keys(body).sort(), ["description", "priority", "status", "title"]);
          const task = { ...taskFixture(sequence++), ...body }; tasks.push(task); update(task); event(task, "created"); return respond(envelope(task), 201);
        }
        const [, , , id, action] = path.split("/");
        const task = tasks.find(item => item.id === id);
        if (!task) return error("task_not_found", "找不到任务", 404);
        if (action === "artifacts") return route.fulfill({ contentType: "text/markdown", headers: { "Content-Disposition": 'attachment; filename="analysis.md"' }, body: "# 误差分析报告\n\n<script>window.taskArtifactExecuted = true</script>\n分析完成。" });
        if (method === "GET") {
          if (!action) return json(envelope(task));
          if (action === "comments") return json(pageOf(comments.get(id) ?? []));
          if (action === "activity") return json(pageOf(activities.get(id) ?? []));
          if (action === "results") return json(pageOf(results.get(id) ?? []));
        }
        if (action !== "comments" && (conflictNext || body.expected_revision !== task.revision)) {
          conflictNext = false; update(task); return error("revision_conflict", "任务已被更新，请刷新后重试");
        }
        if (method === "PATCH" && !action) {
          const { expected_revision, ...fields } = body; assert.ok(expected_revision); assert.ok(!fields.status || ["backlog", "todo", "in_progress", "in_review"].includes(fields.status)); Object.assign(task, fields); update(task); event(task, "updated", user, { changed_fields: Object.keys(fields) }); return respond(envelope(task));
        }
        if (action === "comments") {
          assert.deepEqual(Object.keys(body).sort(), ["artifacts", "body"]);
          const comment = { id: crypto.randomUUID(), body: body.body, artifacts: body.artifacts.map((input, index) => ({ id: `comment-artifact-${index + 1}`, label: input.label || input.path.split("/").at(-1), filename: input.path.split("/").at(-1), media_type: "text/markdown", size_bytes: 92, sha256: "b".repeat(64), thread_id: input.thread_id, workspace_path: input.thread_id === otherTaskThreadId ? "/workspace/other" : "/workspace/runs/research", path: input.path, download_path: `/api/tasks/${id}/artifacts/comment-artifact-${index + 1}` })), author: user, created_at: new Date().toISOString() };
          const list = comments.get(id) ?? []; list.push(comment); comments.set(id, list); task.comment_count++; update(task); event(task, "commented", user, { comment_id: comment.id }); return respond({ ...envelope(task), comment }, 201);
        }
        if (action === "dispatch") {
          assert.deepEqual(Object.keys(body).sort(), ["expected_revision", "instructions", "target"]);
          assert.ok(["new", "existing"].includes(body.target.kind));
          const threadId = body.target.kind === "new" ? "d7e341bc-9172-4917-bf00-9569d4a88c46" : body.target.thread_id;
          if (body.target.kind === "new") conversations.push({ ...conversations[0], thread_id: threadId, title: `${task.code} ${task.title}` });
          const dispatch = { id: crypto.randomUUID(), thread_id: threadId, runtime: "codex", workspace_path: "/workspace/runs/research", state: "pending", run_id: null, error: null, created_at: now, updated_at: now };
          task.latest_dispatch = dispatch; task.assigned_thread_id = threadId; task.active_dispatch_id = dispatch.id; task.status = "in_progress"; update(task); event(task, "dispatched", user, { dispatch_id: dispatch.id }); return respond({ ...envelope(task), dispatch }, 202);
        }
        if (action === "complete") {
          assert.deepEqual(Object.keys(body).sort(), ["artifacts", "conclusion", "expected_revision"]);
          if (!body.conclusion.trim()) return error("completion_required", "请填写完成结论"); result(task, body.conclusion, user, body.artifacts); return respond(envelope(task));
        }
        if (action === "cancel") {
          assert.deepEqual(Object.keys(body).sort(), ["expected_revision", "reason"]);
          if (task.swarm?.role === "parent" && body.reason.trim()) task.swarm.status = "canceled";
          if (!body.reason.trim()) return error("cancellation_reason_required", "请填写取消原因"); task.status = "canceled"; task.cancellation_reason = body.reason; task.canceled_at = now; task.active_dispatch_id = null; update(task); event(task, "canceled", user, { reason: body.reason }); return respond(envelope(task));
        }
        if (action === "reopen") {
          assert.deepEqual(Object.keys(body), ["expected_revision"]); task.status = "todo"; task.result = null; task.cancellation_reason = null; task.active_dispatch_id = null; task.completed_at = null; task.canceled_at = null; if (task.latest_dispatch) task.latest_dispatch.state = "superseded"; update(task); event(task, "reopened"); return respond(envelope(task));
        }
        unexpected.push(`${method} ${path}`); return error("validation_error", "Unexpected task request", 400);
      }
      if (path === "/api/runtime-status") return json({ backendReady: true, canSend: true, agentRuntime: "codex", elapsedMs: 0, agent: { state: "ready" } });
      if (path === "/api/codex/branches") return json({ branches: [], messageBranches: [] });
      if (path === "/api/codex/threads/list") return json({ threads: conversations.map(thread => ({ id: thread.thread_id, title: thread.title, status: "idle", updatedAt: 1796783400 })) });
      if (path.startsWith("/api/codex/threads/")) return json({ messages: [], items: [], activeTurnId: null, turnStatuses: {}, pendingApprovals: [], events: [] });
      if (path === "/threads/search") return json([]);
      if (path === "/assistants/search") return json([]);
      if (path === "/api/models") return json({ models: [], default: null });
      if (path === "/api/settings/model") return json({ entries: [], default: null });
      return json({});
    }
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/jw-config") return json({ desktopManaged: false });
      if (url.pathname === "/api/model-config") return json({ ok: true, available: true, configured: false, schema: [] });
      if (url.pathname === "/api/workspace/bind") return json({ binding: { workspace: "/workspace/runs/research" } });
      if (url.pathname === "/api/workspace") {
        const threadId = url.searchParams.get("threadId");
        const entries = threadId === taskThreadId ? [
          { name: "analysis.md", path: "deliverables/analysis.md", type: "file", size: 2048, mtime: 1, ext: "md" },
          { name: "observations.txt", path: "notes/observations.txt", type: "file", size: 128, mtime: 1, ext: "txt" },
        ] : threadId === otherTaskThreadId ? [
          { name: "summary.csv", path: "exports/summary.csv", type: "file", size: 5120, mtime: 1, ext: "csv" },
        ] : [];
        return json({ entries, truncated: false });
      }
      return json({});
    }
    return route.continue();
  });
  return {
    tasks, requests, unexpected,
    failPolling(value) { failChanges = value; },
    conflict() { conflictNext = true; },
    remoteEdit(id, fields) { const task = tasks.find(item => item.id === id); Object.assign(task, fields); update(task); },
    agentComment(id, body = "已核对数据版本，正在整理分析报告。") {
      const task = tasks.find(item => item.id === id); const list = comments.get(id) ?? []; list.push({ id: crypto.randomUUID(), body, artifacts: [], author: agent, created_at: new Date().toISOString() }); comments.set(id, list); task.comment_count++; update(task); event(task, "commented", agent);
    },
    agentComplete(id) { const task = tasks.find(item => item.id === id); result(task, "误差集中在低样本区，已完成复核并交付分析报告。", agent, true); },
    setDispatch(id, state, message = null) { const task = tasks.find(item => item.id === id); task.latest_dispatch.state = state; task.latest_dispatch.error = message ? { code: "runtime_unavailable", message } : null; update(task); event(task, "dispatch_updated", { kind: "system", thread_id: null }, { state }); },
  };
}
