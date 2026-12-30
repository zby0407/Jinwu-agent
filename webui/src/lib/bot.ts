import type { TaskResult, TaskStatus, WorkspaceTask } from "@/lib/tasks";

export type BotStatus = "idle" | "busy" | "interrupted" | "error";

export type BotInfo = {
  thread_id: string;
  title: string;
  kind: "bot";
  status: BotStatus;
  updated_at: number | null;
  has_conversation: boolean;
  paused: boolean;
};

export type BotConversationSummary = {
  thread_id: string;
  title: string;
  preview: string;
  message_count: number;
  created_at: number | null;
  updated_at: number | null;
  archived_at: number | null;
  is_current: boolean;
  status: BotStatus;
};

export type BotConversationsResponse = {
  active_thread_id: string;
  conversations: BotConversationSummary[];
};

export type BotDeliverable = {
  task_id: string;
  code: string;
  title: string;
  status: TaskStatus;
  result: TaskResult;
  completed_at: string;
};

export type BotSwarmBranch = {
  branch_key: string;
  title: string;
  task_id: string | null;
  task_code: string | null;
  branch_state: string;
  settled: boolean;
  literature_refs: string[];
};

export type BotSwarmProgress = {
  total: number;
  settled: number;
  running: number;
  done: number;
  finished_open: number;
  failed: number;
  interrupted: number;
  canceled: number;
  all_settled: boolean;
};

export type BotSwarmSummary = {
  id: string;
  code: string;
  title: string;
  goal: string;
  status: "surveyed" | "proposed" | "running" | "awaiting_synthesis" | "completed" | "canceled";
  parent_task_id: string | null;
  parent_task_code: string | null;
  paper_count: number;
  proposal_count: number;
  deferred_count: number;
  progress: BotSwarmProgress;
  branches: BotSwarmBranch[];
  recommended_branch: string | null;
  created_at: string;
  updated_at: string;
};

export type BotOverview = {
  bot: BotInfo;
  workspace_revision: number;
  tasks: WorkspaceTask[];
  deliverables: BotDeliverable[];
  swarms: BotSwarmSummary[];
};

export type BotClient = ReturnType<typeof createBotClient>;

export class BotApiError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "BotApiError";
    this.code = code;
  }
}

export const botStatusLabels: Record<BotStatus, string> = {
  idle: "空闲",
  busy: "运行中",
  interrupted: "等待你的确认",
  error: "连接异常",
};

function normalizeInfo(value: unknown): BotInfo {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const info = record.bot && typeof record.bot === "object" ? record.bot as Record<string, unknown> : record;
  return {
    thread_id: typeof info.thread_id === "string" ? info.thread_id : "",
    title: typeof info.title === "string" ? info.title : "金乌 bot",
    kind: "bot",
    status: info.status === "busy" || info.status === "interrupted" || info.status === "error" ? info.status : "idle",
    updated_at: typeof info.updated_at === "number" ? info.updated_at : null,
    has_conversation: info.has_conversation === true,
    paused: info.paused === true,
  };
}

function normalizeSwarmSummary(value: unknown): BotSwarmSummary {
  const rec = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const prog = rec.progress && typeof rec.progress === "object" ? rec.progress as Record<string, unknown> : {};
  const statusRaw = rec.status;
  const status =
    statusRaw === "surveyed" || statusRaw === "proposed" || statusRaw === "running" ||
    statusRaw === "awaiting_synthesis" || statusRaw === "completed" || statusRaw === "canceled"
      ? statusRaw
      : "surveyed";
  const branches: BotSwarmBranch[] = Array.isArray(rec.branches)
    ? rec.branches.map(item => {
        const b = item && typeof item === "object" ? item as Record<string, unknown> : {};
        return {
          branch_key: typeof b.branch_key === "string" ? b.branch_key : "",
          title: typeof b.title === "string" ? b.title : "",
          task_id: typeof b.task_id === "string" ? b.task_id : null,
          task_code: typeof b.task_code === "string" ? b.task_code : null,
          branch_state: typeof b.branch_state === "string" ? b.branch_state : "pending",
          settled: b.settled === true,
          literature_refs: Array.isArray(b.literature_refs) ? b.literature_refs.filter((r): r is string => typeof r === "string") : [],
        };
      })
    : [];
  return {
    id: typeof rec.id === "string" ? rec.id : "",
    code: typeof rec.code === "string" ? rec.code : "",
    title: typeof rec.title === "string" ? rec.title : "",
    goal: typeof rec.goal === "string" ? rec.goal : "",
    status,
    parent_task_id: typeof rec.parent_task_id === "string" ? rec.parent_task_id : null,
    parent_task_code: typeof rec.parent_task_code === "string" ? rec.parent_task_code : null,
    paper_count: typeof rec.paper_count === "number" ? rec.paper_count : 0,
    proposal_count: typeof rec.proposal_count === "number" ? rec.proposal_count : 0,
    deferred_count: typeof rec.deferred_count === "number" ? rec.deferred_count : 0,
    progress: {
      total: typeof prog.total === "number" ? prog.total : branches.length,
      settled: typeof prog.settled === "number" ? prog.settled : 0,
      running: typeof prog.running === "number" ? prog.running : 0,
      done: typeof prog.done === "number" ? prog.done : 0,
      finished_open: typeof prog.finished_open === "number" ? prog.finished_open : 0,
      failed: typeof prog.failed === "number" ? prog.failed : 0,
      interrupted: typeof prog.interrupted === "number" ? prog.interrupted : 0,
      canceled: typeof prog.canceled === "number" ? prog.canceled : 0,
      all_settled: prog.all_settled === true,
    },
    branches,
    recommended_branch: typeof rec.recommended_branch === "string" ? rec.recommended_branch : null,
    created_at: typeof rec.created_at === "string" ? rec.created_at : "",
    updated_at: typeof rec.updated_at === "string" ? rec.updated_at : "",
  };
}

function normalizeConversation(value: unknown): BotConversationSummary {
  const rec = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    thread_id: typeof rec.thread_id === "string" ? rec.thread_id : "",
    title: typeof rec.title === "string" && rec.title.trim() ? rec.title : "金乌 bot",
    preview: typeof rec.preview === "string" ? rec.preview : "",
    message_count: typeof rec.message_count === "number" ? rec.message_count : 0,
    created_at: typeof rec.created_at === "number" ? rec.created_at : null,
    updated_at: typeof rec.updated_at === "number" ? rec.updated_at : null,
    archived_at: typeof rec.archived_at === "number" ? rec.archived_at : null,
    is_current: rec.is_current === true,
    status: rec.status === "busy" || rec.status === "interrupted" || rec.status === "error" ? rec.status : "idle",
  };
}

function normalizeConversations(value: unknown): BotConversationSummary[] {
  return Array.isArray(value) ? value.map(normalizeConversation) : [];
}

function normalizeOverview(value: unknown): BotOverview {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    bot: normalizeInfo(record),
    workspace_revision: typeof record.workspace_revision === "number" ? record.workspace_revision : 0,
    tasks: Array.isArray(record.tasks) ? record.tasks as WorkspaceTask[] : [],
    deliverables: Array.isArray(record.deliverables) ? record.deliverables as BotDeliverable[] : [],
    swarms: Array.isArray(record.swarms) ? record.swarms.map(normalizeSwarmSummary) : [],
  };
}

export function createBotClient(config: { deploymentUrl: string; langsmithApiKey?: string }, fetchImpl: typeof fetch = fetch) {
  const base = config.deploymentUrl.replace(/\/+$/, "");
  const headers = { "X-Api-Key": config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "" };

  async function request(path: string, signal?: AbortSignal, method = "GET") {
    const response = await fetchImpl(`${base}${path}`, { method, headers, cache: "no-store", signal });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new BotApiError(payload?.error?.message ?? `金乌 bot 请求失败 (${response.status})`, payload?.error?.code ?? "request_failed");
    }
    return payload;
  }

  return {
    async info(signal?: AbortSignal) {
      return normalizeInfo(await request("/api/bot", signal));
    },
    async overview(signal?: AbortSignal) {
      return normalizeOverview(await request("/api/bot/overview", signal));
    },
    async enable(signal?: AbortSignal) {
      return normalizeInfo(await request("/api/bot/enable", signal, "POST"));
    },
    async conversations(signal?: AbortSignal): Promise<BotConversationsResponse> {
      const payload = await request("/api/bot/conversations", signal);
      return {
        active_thread_id: typeof payload?.active_thread_id === "string" ? payload.active_thread_id : "",
        conversations: normalizeConversations(payload?.conversations),
      };
    },
    async newConversation(signal?: AbortSignal) {
      const payload = await request("/api/bot/conversations/new", signal, "POST");
      return {
        bot: normalizeInfo(payload),
        archived: payload?.archived ? normalizeConversation(payload.archived) : null,
        conversations: normalizeConversations(payload?.conversations),
      };
    },
    async activateConversation(threadId: string, signal?: AbortSignal) {
      const payload = await request(`/api/bot/conversations/${encodeURIComponent(threadId)}/activate`, signal, "POST");
      return {
        bot: normalizeInfo(payload),
        conversations: normalizeConversations(payload?.conversations),
      };
    },
    async deleteConversation(threadId: string, signal?: AbortSignal) {
      const payload = await request(`/api/bot/conversations/${encodeURIComponent(threadId)}`, signal, "DELETE");
      return {
        deleted: payload?.deleted === true,
        thread_id: typeof payload?.thread_id === "string" ? payload.thread_id : threadId,
        conversations: normalizeConversations(payload?.conversations),
      };
    },
    async swarms(signal?: AbortSignal) {
      const payload = await request("/api/bot/swarms", signal);
      return Array.isArray(payload?.items) ? payload.items.map(normalizeSwarmSummary) : [];
    },
    async swarm(swarmId: string, signal?: AbortSignal) {
      const payload = await request(`/api/bot/swarms/${encodeURIComponent(swarmId)}`, signal);
      return payload?.swarm ?? null;
    },
  };
}

export const botOpenStatuses: TaskStatus[] = ["backlog", "todo", "in_progress", "in_review"];

export function followingCount(tasks: WorkspaceTask[]) {
  return tasks.filter(task => botOpenStatuses.includes(task.status)).length;
}
