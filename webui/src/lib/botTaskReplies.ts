import type { ThreadMessageLike } from "@assistant-ui/react";
import { mcpResultPayload } from "./codexMcp.ts";
import { parseTaskActivity, TASK_ACTIVITY_PREFIX } from "./taskActivity.ts";
import { normalizeTaskCode, stripSwarmPrefix, type TaskReference } from "./taskLink.ts";

export type BotTaskReply = { quote?: TaskReference; branches: TaskReference[]; swarmCode?: string };

function swarmCode(value: unknown) {
  return typeof value === "string" && /^SWARM-\d+$/i.test(value) ? value.toUpperCase() : undefined;
}

function taskRef(code: unknown, id: unknown, title: unknown): TaskReference | undefined {
  const normalized = typeof code === "string" && normalizeTaskCode(code);
  if (!normalized) return;
  return {
    code: normalized,
    taskId: typeof id === "string" && id ? id : undefined,
    title: typeof title === "string" ? stripSwarmPrefix(title.trim()) : "",
  };
}

function launchedTasks(parts: Exclude<ThreadMessageLike["content"], string>): BotTaskReply | undefined {
  const tasks = new Map<string, TaskReference>();
  const groups = new Map<string | undefined, TaskReference | undefined>();
  for (const part of parts) {
    if (part.type !== "tool-call" || part.isError || part.isPreliminary) continue;
    const item = part.artifact as Record<string, unknown> | undefined;
    if (item?.server !== "jw" || item.tool !== "jw_bot_swarm_launch") continue;
    const result = mcpResultPayload(item) as { branches?: unknown[]; swarm?: Record<string, unknown>; error?: unknown } | undefined;
    if (result?.error || !Array.isArray(result?.branches)) continue;
    const swarm = result.swarm;
    const code = swarmCode(swarm?.code);
    const parent = taskRef(swarm?.parent_task_code, swarm?.parent_task_id, swarm?.title);
    for (const branch of result.branches) {
      if (!branch || typeof branch !== "object") continue;
      const b = branch as Record<string, unknown>;
      const ref = taskRef(b.task_code, b.task_id, b.title);
      if (ref) {
        tasks.set(ref.code, ref);
        groups.set(code, parent);
      }
    }
  }
  if (!tasks.size) return;
  const branches = Array.from(tasks.values());
  // A single parent quote would mislabel a turn launching several groups.
  const [[code, quote]] = groups;
  return groups.size === 1 && code && quote ? { branches, swarmCode: code, quote } : { branches };
}

function hiddenWake(message: ThreadMessageLike): ThreadMessageLike {
  return { ...message, metadata: { ...message.metadata, custom: { jwKind: "bot-wake" } } };
}

function wakeReply(text: string): BotTaskReply | undefined {
  if (!text.startsWith(TASK_ACTIVITY_PREFIX)) return;
  const activity = parseTaskActivity(text);
  if (activity.kind === "task_events") {
    const quote = taskRef(activity.code, activity.taskId, activity.title);
    if (quote) return { quote, branches: [] };
  }
  if (activity.kind === "swarm_settled") {
    const branches = activity.branches.flatMap(b => taskRef(b.taskCode, b.taskId, b.title) ?? []);
    // Older notifications only identified the individual branches.
    const quote = taskRef(activity.parentTaskCode, activity.parentTaskId, activity.title) ?? branches[0];
    if (quote) return { quote, branches, swarmCode: swarmCode(activity.code) };
  }
}

// Link the host wake or a successful dispatch to its own answer. Rebuild from
// persisted items on every snapshot, without consulting the latest open swarm.
export function linkBotTaskReplies(history: ThreadMessageLike[], activeRunId?: string | null) {
  let wakeIndex = -1;
  let reply: BotTaskReply | undefined;
  const out = history.slice();
  for (const [index, message] of history.entries()) {
    const parts = typeof message.content === "string" ? [] : message.content;
    if (message.role === "user") {
      const first = parts[0];
      reply = first?.type === "text" ? wakeReply(first.text.trim()) : undefined;
      wakeIndex = reply ? index : -1;
      if (reply && activeRunId && message.metadata?.runId === activeRunId) {
        out[index] = hiddenWake(message);
      }
      continue;
    }
    if (message.metadata?.custom?.jwKind === "codex-trace" && wakeIndex < 0) {
      reply = launchedTasks(parts) ?? reply;
    }
    if (!reply || message.metadata?.custom?.jwKind !== "bot-answer") continue;
    if (!parts.some(part => part.type === "text" && part.text.trim())) continue;
    // Leave an unanswered historical notice accessible if the turn failed.
    if (wakeIndex >= 0) out[wakeIndex] = hiddenWake(history[wakeIndex]);
    out[index] = {
      ...message,
      metadata: { ...message.metadata, custom: { ...message.metadata.custom, botTaskReply: reply } },
    };
    reply = undefined;
    wakeIndex = -1;
  }
  return out;
}
