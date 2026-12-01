const PROGRESS_EVENT_TYPE = "jw.run_progress";
const PROGRESS_SCHEMA_VERSION = 1;
const TERMINAL_STATUSES = new Set(["completed", "failed"]);
const ACTIVE_STATUSES = new Set(["started", "heartbeat"]);

export function parseRunProgressEvent(data) {
  if (!data || typeof data !== "object") return null;
  const value = data;
  if (value.type !== PROGRESS_EVENT_TYPE || value.schema !== PROGRESS_SCHEMA_VERSION) {
    return null;
  }
  if (value.phase !== "model" && value.phase !== "tool") return null;
  if (!ACTIVE_STATUSES.has(value.status) && !TERMINAL_STATUSES.has(value.status)) {
    return null;
  }
  if (typeof value.operation_id !== "string" || !value.operation_id) return null;
  if (!Number.isFinite(value.elapsed_ms) || value.elapsed_ms < 0) return null;
  if (!Number.isFinite(value.emitted_at_ms) || value.emitted_at_ms <= 0) return null;

  return {
    type: value.type,
    schema: value.schema,
    phase: value.phase,
    status: value.status,
    operationId: value.operation_id,
    elapsedMs: Math.floor(value.elapsed_ms),
    emittedAtMs: Math.floor(value.emitted_at_ms),
    modelName: typeof value.model_name === "string" ? value.model_name : undefined,
    toolName: typeof value.tool_name === "string" ? value.tool_name : undefined,
    toolCallId: typeof value.tool_call_id === "string" ? value.tool_call_id : undefined,
    subagentType: typeof value.subagent_type === "string" ? value.subagent_type : undefined,
  };
}

export function runProgressKey(event, namespace) {
  return `${namespace || "main"}:${event.phase}:${event.operationId}`;
}

export function applyRunProgressEvent(active, data, options = {}) {
  const event = parseRunProgressEvent(data);
  if (!event) return active;
  const namespace = typeof options.namespace === "string" ? options.namespace : "";
  const receivedAtMs = Number.isFinite(options.receivedAtMs)
    ? Math.floor(options.receivedAtMs)
    : Date.now();
  const key = runProgressKey(event, namespace);

  if (TERMINAL_STATUSES.has(event.status)) {
    if (!(key in active)) return active;
    const next = { ...active };
    delete next[key];
    return next;
  }

  const existing = active[key];
  if (existing && event.emittedAtMs < existing.emittedAtMs) return active;
  const nextOperation = {
    key,
    namespace,
    phase: event.phase,
    operationId: event.operationId,
    elapsedMs: event.elapsedMs,
    emittedAtMs: event.emittedAtMs,
    updatedAtMs: receivedAtMs,
    lastEventStatus: event.status,
    modelName: event.modelName ?? existing?.modelName,
    toolName: event.toolName ?? existing?.toolName,
    toolCallId: event.toolCallId ?? existing?.toolCallId,
    subagentType: event.subagentType ?? existing?.subagentType,
  };
  if (
    existing &&
    existing.elapsedMs === nextOperation.elapsedMs &&
    existing.emittedAtMs === nextOperation.emittedAtMs &&
    existing.updatedAtMs === nextOperation.updatedAtMs &&
    existing.lastEventStatus === nextOperation.lastEventStatus
  ) {
    return active;
  }
  return { ...active, [key]: nextOperation };
}

export function activeRunProgressList(active) {
  return Object.values(active).sort((a, b) => {
    const aScore = (a.namespace ? 2 : 0) + (a.phase === "tool" ? 1 : 0);
    const bScore = (b.namespace ? 2 : 0) + (b.phase === "tool" ? 1 : 0);
    if (aScore !== bScore) return bScore - aScore;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

export function choosePrimaryProgress(operations) {
  return operations.length > 0 ? operations[0] : null;
}

export function progressElapsedNow(operation, nowMs) {
  return Math.max(0, operation.elapsedMs + Math.max(0, nowMs - operation.updatedAtMs));
}

export function progressHeartbeatAgeMs(operation, nowMs) {
  return Math.max(0, nowMs - operation.updatedAtMs);
}

export function formatElapsedMs(elapsedMs) {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds}秒`;
  return `${minutes}分${String(seconds).padStart(2, "0")}秒`;
}

export function runProgressLabel(operation) {
  if (operation.phase === "model") {
    return operation.modelName
      ? `正在等待模型响应 · ${operation.modelName}`
      : "正在等待模型响应";
  }
  if (operation.toolName === "task") {
    return operation.subagentType
      ? `正在执行子智能体 · ${operation.subagentType}`
      : "正在执行子智能体";
  }
  return operation.toolName
    ? `正在执行工具 · ${operation.toolName}`
    : "正在执行工具";
}
