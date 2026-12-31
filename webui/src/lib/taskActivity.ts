// Parse `[金乌任务动态]` system wake messages into structured display models.
// Pure TypeScript (no React or path aliases) so Node `--experimental-strip-types`
// unit tests can import this module directly.

export const TASK_ACTIVITY_PREFIX = "[金乌任务动态]";

export type TaskActivityTone = "ok" | "running" | "warn" | "error" | "muted";

export interface SwarmActivityProgress {
  total: number;
  settled: number;
  running: number;
  done: number;
  finishedOpen: number;
  failed: number;
  interrupted: number;
  canceled: number;
  superseded: number;
  allSettled: boolean;
}

export interface SwarmActivityBranch {
  branchKey: string;
  title: string;
  taskId: string | null;
  taskCode: string | null;
  taskStatus: string | null;
  branchState: string;
  literatureRefs: string[];
  conclusion: string;
  artifactCount: number;
}

export interface SwarmSettledActivity {
  kind: "swarm_settled";
  swarmId: string | null;
  parentTaskId: string | null;
  parentTaskCode: string | null;
  code: string;
  title: string;
  goal: string;
  progress: SwarmActivityProgress;
  branches: SwarmActivityBranch[];
}

export interface TaskActivityEventItem {
  seq?: number;
  type: string;
  label: string;
  state?: string;
  stateLabel?: string;
  actorLabel?: string;
  changedFields?: string[];
}

export interface TaskEventsActivity {
  kind: "task_events";
  taskId: string | null;
  code: string;
  title: string;
  revision?: number;
  events: TaskActivityEventItem[];
}

export interface FallbackTaskActivity {
  kind: "fallback";
  code: string | null;
  title: string | null;
  raw: string;
  prettyJson: string | null;
}

export type ParsedTaskActivity =
  | SwarmSettledActivity
  | TaskEventsActivity
  | FallbackTaskActivity;

export const TASK_EVENT_LABELS: Record<string, string> = {
  created: "创建了任务",
  updated: "更新了任务",
  commented: "有了新评论",
  dispatched: "派发了任务",
  dispatch_updated: "运行状态更新",
  completed: "提交了交付",
  canceled: "取消了任务",
  reopened: "重开了任务",
};

export const DISPATCH_STATE_LABELS: Record<string, string> = {
  pending: "等待派发",
  starting: "启动中",
  running: "运行中",
  finished: "待汇总",
  done: "已完成",
  interrupted: "已中断",
  failed: "失败",
  canceled: "已取消",
  superseded: "已替代",
  unknown: "未知",
};

export const ACTOR_LABELS: Record<string, string> = {
  user: "用户",
  agent: "Agent",
  bot: "金乌 bot",
  system: "系统",
};

export const FIELD_LABELS: Record<string, string> = {
  title: "标题",
  description: "描述",
  status: "状态",
  priority: "优先级",
  assigned_thread_id: "指派会话",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function taskCodeOrder(code: string | null): number {
  if (!code) return Number.MAX_SAFE_INTEGER;
  const match = code.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

export function swarmBranchTone(state: string): TaskActivityTone {
  switch (state) {
    case "done":
    case "finished":
      return "ok";
    case "running":
    case "starting":
      return "running";
    case "interrupted":
    case "pending":
      return "warn";
    case "failed":
      return "error";
    default:
      return "muted";
  }
}

export function swarmHeadline(progress: SwarmActivityProgress): {
  label: string;
  tone: TaskActivityTone;
} {
  if (
    progress.interrupted > 0 &&
    progress.done === 0 &&
    progress.finishedOpen === 0 &&
    progress.failed === 0
  ) {
    return { label: `${progress.interrupted} 个分支已中断`, tone: "warn" };
  }
  if (
    progress.failed > 0 &&
    progress.done === 0 &&
    progress.finishedOpen === 0
  ) {
    return { label: `${progress.failed} 个分支失败`, tone: "error" };
  }
  if (
    progress.total > 0 &&
    progress.done + progress.finishedOpen === progress.total
  ) {
    return {
      label: `全部完成 · ${progress.total}/${progress.total}`,
      tone: "ok",
    };
  }
  if (progress.allSettled) {
    const tone: TaskActivityTone =
      progress.interrupted > 0
        ? "warn"
        : progress.failed > 0
          ? "error"
          : "ok";
    return { label: `已收敛 · ${progress.settled}/${progress.total}`, tone };
  }
  return {
    label: `进行中 · ${progress.settled}/${progress.total}`,
    tone: "running",
  };
}

export function parseTaskActivity(text: string): ParsedTaskActivity {
  const raw = text.startsWith(TASK_ACTIVITY_PREFIX)
    ? text.slice(TASK_ACTIVITY_PREFIX.length).trim()
    : text.trim();

  let parsed: unknown = null;
  let validJson = false;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
      validJson = true;
    } catch {
      parsed = null;
    }
  }

  if (isObject(parsed)) {
    const isSwarm =
      parsed.kind === "swarm_settled" ||
      (Array.isArray(parsed.branches) && isObject(parsed.progress));
    if (isSwarm) {
      const rawProgress = isObject(parsed.progress) ? parsed.progress : {};
      const rawBranches = Array.isArray(parsed.branches) ? parsed.branches : [];
      const branches: SwarmActivityBranch[] = rawBranches
        .filter((entry): entry is Record<string, unknown> => isObject(entry))
        .map((entry) => ({
          branchKey: asString(entry.branch_key),
          title: asString(entry.title),
          taskId: typeof entry.task_id === "string" ? entry.task_id : null,
          taskCode:
            typeof entry.task_code === "string" ? entry.task_code : null,
          taskStatus:
            typeof entry.task_status === "string" ? entry.task_status : null,
          branchState: asString(entry.branch_state) || "unknown",
          literatureRefs: Array.isArray(entry.literature_refs)
            ? entry.literature_refs.filter(
                (ref): ref is string => typeof ref === "string" && ref.length > 0
              )
            : [],
          conclusion: asString(entry.conclusion),
          artifactCount: asNumber(entry.artifact_count, 0),
        }))
        .sort((a, b) => {
          const diff = taskCodeOrder(a.taskCode) - taskCodeOrder(b.taskCode);
          if (diff !== 0) return diff;
          return a.branchKey.localeCompare(b.branchKey);
        });

      const progress: SwarmActivityProgress = {
        total: asNumber(rawProgress.total, branches.length),
        settled: asNumber(rawProgress.settled, 0),
        running: asNumber(rawProgress.running, 0),
        done: asNumber(rawProgress.done, 0),
        finishedOpen: asNumber(rawProgress.finished_open, 0),
        failed: asNumber(rawProgress.failed, 0),
        interrupted: asNumber(rawProgress.interrupted, 0),
        canceled: asNumber(rawProgress.canceled, 0),
        superseded: asNumber(rawProgress.superseded, 0),
        allSettled: Boolean(rawProgress.all_settled),
      };

      return {
        kind: "swarm_settled",
        swarmId: typeof parsed.swarm_id === "string" ? parsed.swarm_id : null,
        parentTaskId: asString(parsed.parent_task_id) || null,
        parentTaskCode: asString(parsed.parent_task_code) || null,
        code: asString(parsed.code) || "SWARM",
        title: asString(parsed.title),
        goal: asString(parsed.goal),
        progress,
        branches,
      };
    }

    if (Array.isArray(parsed.events) && parsed.events.length > 0) {
      const events: TaskActivityEventItem[] = parsed.events
        .filter((entry): entry is Record<string, unknown> => isObject(entry))
        .map((entry) => {
          const type = asString(entry.type) || "updated";
          const data = isObject(entry.data) ? entry.data : null;
          const state =
            data && typeof data.state === "string" ? data.state : undefined;
          const actor = isObject(entry.actor) ? entry.actor : null;
          const actorKind =
            actor && typeof actor.kind === "string" ? actor.kind : undefined;
          const changedFields =
            data && Array.isArray(data.changed_fields)
              ? data.changed_fields.map((field) => {
                  const key = String(field);
                  return FIELD_LABELS[key] ?? key;
                })
              : undefined;
          return {
            seq: typeof entry.seq === "number" ? entry.seq : undefined,
            type,
            label: TASK_EVENT_LABELS[type] ?? type,
            state,
            stateLabel: state ? (DISPATCH_STATE_LABELS[state] ?? state) : undefined,
            actorLabel: actorKind
              ? (ACTOR_LABELS[actorKind] ?? actorKind)
              : undefined,
            changedFields:
              changedFields && changedFields.length > 0
                ? changedFields
                : undefined,
          };
        });

      return {
        kind: "task_events",
        taskId: typeof parsed.task_id === "string" ? parsed.task_id : null,
        code: asString(parsed.code),
        title: asString(parsed.title),
        revision:
          typeof parsed.revision === "number" ? parsed.revision : undefined,
        events,
      };
    }

    return {
      kind: "fallback",
      code: typeof parsed.code === "string" ? parsed.code : null,
      title: typeof parsed.title === "string" ? parsed.title : null,
      raw,
      prettyJson: validJson ? JSON.stringify(parsed, null, 2) : null,
    };
  }

  return {
    kind: "fallback",
    code: null,
    title: null,
    raw,
    prettyJson: null,
  };
}
