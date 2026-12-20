export const taskStatuses = ["backlog", "todo", "in_progress", "in_review", "done", "canceled"] as const;
export type TaskStatus = typeof taskStatuses[number];
export type OpenTaskStatus = Exclude<TaskStatus, "done" | "canceled">;
export const taskPriorities = ["urgent", "high", "normal", "low"] as const;
export type TaskPriority = typeof taskPriorities[number];
export type TaskActor = { kind: "user" | "agent" | "bot" | "research" | "system"; thread_id: string | null; project_id?: string | null };
export type TaskArtifactInput = { thread_id: string; path: string; label?: string };
export type TaskArtifact = {
  id: string; label: string; filename: string; media_type: string; size_bytes: number;
  sha256: string; thread_id: string; workspace_path: string; path: string; download_path: string;
};
export type TaskResult = {
  id: string; conclusion: string; artifacts: TaskArtifact[]; author: TaskActor;
  dispatch_id: string | null; created_at: string;
};
export type DispatchModel = { model: string; model_provider: string };
export type TaskDispatch = {
  id: string; thread_id: string; runtime: "codex" | "langgraph"; workspace_path: string;
  state: "pending" | "starting" | "running" | "finished" | "interrupted" | "failed" | "unknown" | "superseded";
  run_id: string | null; error: { code: string; message: string } | null;
  model?: string; model_provider?: string;
  created_at: string; updated_at: string;
};
export const dispatchNames: Record<TaskDispatch["state"], string> = {
  pending: "等待派发", starting: "正在启动会话", running: "会话运行中", finished: "会话已结束",
  interrupted: "本轮已中断", failed: "派发失败", unknown: "启动状态未知", superseded: "派发已失效",
};
export type TaskSwarmPaper = {
  id: string;
  title: string;
  authors?: string[];
  year?: number;
  url?: string;
};
export type TaskSwarmBranch = {
  branch_key: string;
  title: string;
  task_id: string | null;
  task_code: string | null;
  task_status?: TaskStatus | null;
  branch_state: string;
  settled: boolean;
  literature_refs: string[];
};
export type TaskSwarmDeferredIdea = {
  title: string;
  reason: string;
  literature_refs?: string[];
  future_requirement?: string;
};
export type TaskSwarmComparisonRow = {
  branch_key: string;
  outcome: string;
  key_metrics: string;
  vs_baseline: string;
  statistical_note: string;
  verdict: string;
};
export type TaskSwarmSynthesis = {
  summary: string;
  comparison_table?: TaskSwarmComparisonRow[];
  recommended_branch?: string;
  negative_results?: string[];
  limitations?: string[];
  next_steps?: string[];
  report_path?: string;
  synthesized_at?: string;
};
export type TaskSwarmProgress = {
  total: number;
  settled: number;
  running: number;
  done: number;
  finished_open: number;
  failed: number;
  interrupted: number;
  canceled: number;
  superseded?: number;
  all_settled: boolean;
};
export type TaskSwarmInfo = {
  id: string;
  code: string;
  status: "surveyed" | "proposed" | "running" | "awaiting_synthesis" | "completed" | "canceled";
  role: "parent" | "branch";
  title: string;
  branch_key?: string | null;
  parent_task_id?: string | null;
  parent_task_code?: string | null;
  paper_count: number;
  proposal_count?: number;
  proposals?: { branch_key: string; title: string; hypothesis: string; control: string; success_criteria: string }[];
  papers?: TaskSwarmPaper[];
  deferred_ideas?: TaskSwarmDeferredIdea[];
  progress: TaskSwarmProgress;
  branches?: TaskSwarmBranch[];
  siblings?: TaskSwarmBranch[];
  synthesis?: TaskSwarmSynthesis | null;
  recommended_branch?: string | null;
};
export type WorkspaceTask = {
  id: string; code: string; title: string; description: string; status: TaskStatus;
  priority: TaskPriority; revision: number; created_by: TaskActor;
  assigned_thread_id: string | null; active_dispatch_id: string | null;
  latest_dispatch: TaskDispatch | null; result: TaskResult | null; cancellation_reason: string | null;
  comment_count: number; created_at: string; updated_at: string;
  completed_at: string | null; canceled_at: string | null;
  parent_task_id?: string | null;
  swarm_id?: string | null;
  swarm_role?: "parent" | "branch" | null;
  branch_key?: string | null;
  swarm?: TaskSwarmInfo | null;
};
export type TaskComment = { id: string; body: string; artifacts: TaskArtifact[]; author: TaskActor; created_at: string };
export type TaskActivity = { seq: number; type: string; actor: TaskActor; data: Record<string, unknown>; created_at: string };
export type TaskConversation = {
  thread_id: string; title: string; runtime: "codex" | "langgraph";
  status: "idle" | "busy" | "interrupted" | "error"; workspace_path: string; updated_at: string;
  dispatchable: boolean; unavailable_reason: "thread_busy" | null;
};
export type TaskResponse = { task: WorkspaceTask; workspace_revision: number };
export type TaskPage<T> = { items: T[]; next_cursor: string | null; total: number; workspace_revision: number };
export type TaskFilters = { status?: string; priority?: string; assignee_thread_id?: string; conversation_thread_id?: string; q?: string };
export type TaskDraft = { title: string; description: string; status: OpenTaskStatus; priority: TaskPriority };
export type TaskUpdate = { expected_revision: number; title?: string; description?: string; status?: OpenTaskStatus; priority?: TaskPriority };

export class TaskApiError extends Error {
  code: string;
  requestId?: string;
  constructor(message: string, code: string, requestId?: string) {
    super(message);
    this.name = "TaskApiError";
    this.code = code;
    this.requestId = requestId;
  }
}

export const isTaskClosed = (status: TaskStatus) => status === "done" || status === "canceled";

export function createTaskClient(config: { deploymentUrl: string; langsmithApiKey?: string }, fetchImpl: typeof fetch = fetch) {
  const base = config.deploymentUrl.replace(/\/+$/, "");
  const headers = { "X-Api-Key": config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "" };
  const pendingKeys = new Map<string, string>();

  async function request<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const method = options.method ?? "GET";
    const requestHeaders: Record<string, string> = { ...headers };
    if (options.body !== undefined) requestHeaders["Content-Type"] = "application/json";
    const body = options.body === undefined ? undefined : JSON.stringify(options.body);
    const mutation = `${path}\n${body ?? ""}`;
    if (method === "POST") {
      const key = pendingKeys.get(mutation) ?? crypto.randomUUID();
      pendingKeys.set(mutation, key);
      requestHeaders["Idempotency-Key"] = key;
    }
    const init: RequestInit = {
      method, headers: requestHeaders, cache: "no-store", signal: options.signal,
      body,
    };
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, init);
    } catch (error) {
      if (method !== "POST" || options.signal?.aborted) throw error;
      response = await fetchImpl(`${base}${path}`, init);
    }
    if (!response.ok) {
      if (response.status < 500) pendingKeys.delete(mutation);
      const payload = await response.json().catch(() => null);
      throw new TaskApiError(payload?.error?.message ?? `请求失败 (${response.status})`, payload?.error?.code ?? "request_failed", payload?.error?.request_id);
    }
    const result = await response.json() as T;
    pendingKeys.delete(mutation);
    return result;
  }

  async function pages<T>(path: string, params: Record<string, string | undefined>, signal?: AbortSignal): Promise<{ items: T[]; revision: number }> {
    const query = new URLSearchParams({ limit: "100" });
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    let cursor: string | null = null;
    let revision = 0;
    const items: T[] = [];
    do {
      if (cursor) query.set("cursor", cursor);
      const page = await request<TaskPage<T>>(`${path}?${query}`, { signal });
      items.push(...page.items);
      revision = Math.max(revision, page.workspace_revision);
      cursor = page.next_cursor;
    } while (cursor);
    return { items, revision };
  }

  return {
    async list(filters: TaskFilters = {}, signal?: AbortSignal) {
      const page = await pages<WorkspaceTask>("/api/tasks", filters, signal);
      return { ...page, items: [...new Map(page.items.map(task => [task.id, task])).values()] };
    },
    get: (id: string, signal?: AbortSignal) => request<TaskResponse>(`/api/tasks/${encodeURIComponent(id)}`, { signal }),
    changes: (since: number, signal?: AbortSignal) => request<{ revision: number; changed: boolean }>(`/api/tasks/changes?since=${since}`, { signal }),
    conversations: (signal?: AbortSignal) => pages<TaskConversation>("/api/tasks/conversations", {}, signal),
    dispatchModels: (signal?: AbortSignal) => request<{ model_provider: string; models: string[] }>("/api/tasks/dispatch-models", { signal }),
    comments: (id: string, signal?: AbortSignal) => pages<TaskComment>(`/api/tasks/${encodeURIComponent(id)}/comments`, {}, signal),
    activity: (id: string, signal?: AbortSignal) => pages<TaskActivity>(`/api/tasks/${encodeURIComponent(id)}/activity`, {}, signal),
    results: (id: string, signal?: AbortSignal) => pages<TaskResult>(`/api/tasks/${encodeURIComponent(id)}/results`, {}, signal),
    create: (body: TaskDraft) => request<TaskResponse>("/api/tasks", { method: "POST", body }),
    update: (id: string, body: TaskUpdate) => request<TaskResponse>(`/api/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body }),
    comment: (id: string, body: { body: string; artifacts: TaskArtifactInput[] }) => request<TaskResponse & { comment: TaskComment }>(`/api/tasks/${encodeURIComponent(id)}/comments`, { method: "POST", body }),
    dispatch: (id: string, body: { expected_revision: number; target: { kind: "new" } | { kind: "existing"; thread_id: string }; instructions: string; model?: string; model_provider?: string }) => request<TaskResponse & { dispatch: TaskDispatch }>(`/api/tasks/${encodeURIComponent(id)}/dispatch`, { method: "POST", body }),
    complete: (id: string, body: { expected_revision: number; conclusion: string; artifacts: TaskArtifactInput[] }) => request<TaskResponse>(`/api/tasks/${encodeURIComponent(id)}/complete`, { method: "POST", body }),
    cancel: (id: string, body: { expected_revision: number; reason: string }) => request<TaskResponse>(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST", body }),
    reopen: (id: string, body: { expected_revision: number }) => request<TaskResponse>(`/api/tasks/${encodeURIComponent(id)}/reopen`, { method: "POST", body }),
    async artifact(artifact: TaskArtifact) {
      const response = await fetchImpl(`${base}${artifact.download_path}`, { headers, cache: "no-store" });
      if (!response.ok) throw new Error(`无法读取产物 (${response.status})`);
      return response.blob();
    },
  };
}

export type TaskClient = ReturnType<typeof createTaskClient>;
