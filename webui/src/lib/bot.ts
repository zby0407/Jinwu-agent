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

export type BotDeliverable = {
  task_id: string;
  code: string;
  title: string;
  status: TaskStatus;
  result: TaskResult;
  completed_at: string;
};

export type BotOverview = {
  bot: BotInfo;
  workspace_revision: number;
  tasks: WorkspaceTask[];
  deliverables: BotDeliverable[];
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

function normalizeOverview(value: unknown): BotOverview {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    bot: normalizeInfo(record),
    workspace_revision: typeof record.workspace_revision === "number" ? record.workspace_revision : 0,
    tasks: Array.isArray(record.tasks) ? record.tasks as WorkspaceTask[] : [],
    deliverables: Array.isArray(record.deliverables) ? record.deliverables as BotDeliverable[] : [],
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
  };
}

export const botOpenStatuses: TaskStatus[] = ["backlog", "todo", "in_progress", "in_review"];

export function followingCount(tasks: WorkspaceTask[]) {
  return tasks.filter(task => botOpenStatuses.includes(task.status)).length;
}
