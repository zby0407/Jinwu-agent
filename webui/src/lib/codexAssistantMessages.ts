import type { ChatMessage as Message } from "@/lib/chatMessage";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { parseTaskDispatch, taskDispatchText } from "./taskDispatch.ts";

type CodexItem = Record<string, unknown>;
type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textFromUnknownContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!isObject(part)) return "";
      if (part.type === "text" && typeof part.text === "string") return part.text;
      return "";
    })
    .join("");
}

function messageText(message: Message | undefined): string {
  if (!message) return "";
  return textFromUnknownContent(message.content);
}

function jsonClone<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

function compactObject(value: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== "")
  );
}

function reasoningText(item: CodexItem): string {
  if (typeof item.text === "string" && item.text.trim()) return item.text;
  if (Array.isArray(item.summary)) {
    return item.summary.map((entry) => String(entry)).filter(Boolean).join("\n\n");
  }
  if (Array.isArray(item.content)) return textFromUnknownContent(item.content);
  return "";
}

function itemStatus(item: CodexItem): "running" | "completed" | "failed" {
  const status = typeof item.status === "string" ? item.status.toLowerCase() : "";
  if (status === "failed" || status === "error") return "failed";
  if (status === "completed" || typeof item.completedAtMs === "number") return "completed";
  return "running";
}

function toolIO(item: CodexItem): { args: JsonObject; result: JsonObject } {
  const type = String(item.type || "item");
  if (type === "commandExecution") {
    return {
      args: compactObject({ command: item.command, cwd: item.cwd }),
      result: compactObject({
        output: typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : undefined,
        exitCode: item.exitCode,
        status: item.status,
      }),
    };
  }
  if (type === "fileChange") {
    return {
      args: compactObject({
        files: Array.isArray(item.changes) ? item.changes.length : undefined,
      }),
      result: compactObject({ changes: item.changes, status: item.status }),
    };
  }
  if (type === "plan") {
    return {
      args: {},
      result: compactObject({ text: item.text, steps: item.steps, status: item.status }),
    };
  }
  if (type === "webSearch") {
    return {
      args: compactObject({ query: item.query }),
      result: compactObject({ results: item.results, response: item.response, status: item.status }),
    };
  }
  if (type === "jwSubagent") {
    return {
      args: compactObject({
        agent: item.agent,
        task: item.task,
        workspace: item.workspace,
        jobId: item.jobId,
      }),
      result: compactObject({
        state: item.state,
        result: item.result,
        error: item.error,
        progress: item.progress,
        status: item.status,
      }),
    };
  }
  if (type === "mcpToolCall" || type === "collabToolCall" || type === "customToolCall") {
    const input = item.arguments ?? item.input;
    return {
      args: isObject(input) ? jsonClone(input) : compactObject({ input }),
      result: compactObject({ output: item.output, result: item.result, error: item.error, progress: item.progress, status: item.status }),
    };
  }
  const args = compactObject({
    command: item.command,
    cwd: item.cwd,
    path: item.path,
    query: item.query,
    input: item.input,
  });
  const result = compactObject({
    output: item.output,
    aggregatedOutput: item.aggregatedOutput,
    result: item.result,
    error: item.error,
    progress: item.progress,
    status: item.status,
  });
  return { args: jsonClone(args), result: jsonClone(result) };
}

function hasStreamingResult(result: JsonObject): boolean {
  return Object.entries(result).some(([key, value]) => {
    if (key === "status") return false;
    if (typeof value === "string") return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return value !== undefined && value !== null && value !== "";
  });
}

function tracePart(item: CodexItem): NonNullable<Exclude<ThreadMessageLike["content"], string>[number]> | null {
  const id = String(item.id || "");
  if (!id) return null;
  const type = String(item.type || "item");
  if (type === "agentMessage") {
    const text = typeof item.text === "string" ? item.text : "";
    if (!text.trim()) return null;
    return {
      type: "text",
      id,
      text,
      parentId: typeof item.turnId === "string" ? item.turnId : undefined,
    };
  }
  if (type === "imageView") {
    const path = typeof item.path === "string" ? item.path : "";
    if (!path.trim()) return null;
    return {
      type: "data",
      id,
      name: "jw-image",
      data: {
        path,
        filename: path.split("/").filter(Boolean).at(-1),
      },
    };
  }
  if (type === "reasoning") {
    const text = reasoningText(item);
    return {
      type: "reasoning",
      id,
      text,
      unstable_redacted: !text.trim(),
      parentId: typeof item.turnId === "string" ? item.turnId : undefined,
    };
  }
  const status = itemStatus(item);
  const { args, result } = toolIO(item);
  return {
    type: "tool-call",
    toolCallId: id,
    toolName: type,
    args: jsonClone(args) as never,
    argsText: JSON.stringify(args),
    result: status === "running" && !hasStreamingResult(result) ? undefined : jsonClone(result),
    isError: status === "failed",
    isPreliminary: status === "running",
    artifact: jsonClone(item),
    parentId: typeof item.turnId === "string" ? item.turnId : undefined,
  };
}


function mcpResultPayload(item: CodexItem): JsonObject | null {
  if (!isObject(item.result)) return null;
  const structured = item.result.structuredContent;
  if (isObject(structured) && typeof structured.result === "string") {
    try {
      const parsed: unknown = JSON.parse(structured.result);
      return isObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  const content = item.result.content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (!isObject(part) || typeof part.text !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(part.text);
        if (isObject(parsed)) return parsed;
      } catch {
        // Try the next MCP content part.
      }
    }
  }
  return null;
}


function receiverThreadIds(item: JsonObject): string[] {
  const ids = item.receiverThreadIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
}

function agentStateFor(item: JsonObject, receiverId: string): JsonObject | null {
  const states = item.agentsStates;
  if (!isObject(states)) return null;
  const direct = states[receiverId];
  if (isObject(direct)) return direct;
  // A wait for several agents can return just the first one to finish.
  return null;
}

function nativeChildItemsFor(item: JsonObject, receiverId: string): unknown {
  const byThread = item.childItemsByThreadId;
  if (isObject(byThread) && Array.isArray(byThread[receiverId])) return byThread[receiverId];
  return receiverThreadIds(item).length === 1 ? item.childItems : undefined;
}

const expertNames: Record<string, string> = {
  "planner-agent": "规划", "solar-planner": "规划",
  "research-agent": "文献", "research-influence": "文献", "solar-knowledge": "文献", "writing-agent": "文献",
  "data-analysis-agent": "数据", "scientific-data": "数据", "solar-data": "数据",
  "solar-hypothesis": "假设",
  "code-agent": "实验", "debug-agent": "实验", "solar-experiment": "实验",
  "critic-agent": "独审", "solar-evidence": "独审",
  "excalidraw-agent": "Excelidraw",
};
export function expertDisplayName(agent: string): string {
  return Object.hasOwn(expertNames, agent) ? expertNames[agent] : agent;
}

export function expertAssignment(run: CodexSubAgentRun) {
  const header = run.native ? /^(课题专家|金乌邀请) (@[^\s@]{1,24})\r?\n/.exec(run.task) : null;
  return {
    expert: header?.[2],
    automatic: header?.[1] === "金乌邀请",
    task: header ? run.task.slice(header[0].length) : run.task,
  };
}

function nativeSubagentName(prompt: string): string {
  const first = prompt.split("\n", 1)[0] || "";
  const match = /^JINWU_SPECIALIST:([^\s]+)/.exec(first.trim());
  return match ? match[1] : "Codex subagent";
}


function compactJson(value: unknown, limit = 700): string {
  if (typeof value === "string") return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
  try {
    const text = JSON.stringify(value, null, 0) || "";
    return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
  } catch {
    return "";
  }
}

function nativeChildProgress(items: unknown): JsonObject[] {
  if (!Array.isArray(items)) return [];
  const out: JsonObject[] = [];
  for (const raw of items) {
    if (!isObject(raw)) continue;
    const type = String(raw.type || "");
    if (type === "userMessage") continue;
    if (type === "agentMessage") {
      const phase = String(raw.phase || "");
      if (phase === "final_answer" || phase === "final") continue;
      out.push({ type: "child_message", name: "子 Agent 消息", output: compactJson(raw.text || "") });
      continue;
    }
    if (type === "reasoning") {
      out.push({ type: "child_reasoning", name: "思考", output: compactJson(reasoningText(raw)) });
      continue;
    }
    if (type === "commandExecution") {
      const done = String(raw.status || "") === "completed";
      out.push({
        type: done ? "tool_end" : "tool_start",
        name: "shell command",
        input: compactJson(raw.command || ""),
        output: compactJson(raw.aggregatedOutput || raw.error || ""),
      });
      continue;
    }
    if (type === "mcpToolCall") {
      const done = String(raw.status || "") === "completed";
      out.push({
        type: done ? "tool_end" : "tool_start",
        name: String(raw.tool || "MCP tool"),
        input: compactJson(raw.arguments || {}),
        output: compactJson(raw.error || raw.result || ""),
      });
      continue;
    }
    out.push({
      type: "child_item",
      name: type || "item",
      output: compactJson(raw.aggregatedOutput || raw.text || raw.error || raw.status || ""),
    });
  }
  return out.slice(-100);
}

function updateNativeRun(item: JsonObject, raw: JsonObject, receiverId: string) {
  const children = nativeChildItemsFor(raw, receiverId);
  const state = agentStateFor(raw, receiverId);
  if (Array.isArray(children) && children.length) {
    item.progress = [
      { type: "agent_start", agent: item.agent, threadId: receiverId },
      ...nativeChildProgress(children),
    ];
    // The final child message can be hydrated before a wait receipt arrives.
    const final = children.findLast(child => isObject(child) && child.type === "agentMessage"
      && (child.phase === "final_answer" || child.phase === "final"));
    if (final && typeof final.text === "string" && final.text.trim()) {
      item.result = { status: "ok", result: final.text };
      if (typeof final.completedAtMs === "number") {
        item.completedAtMs = final.completedAtMs;
        item.state = item.status = "completed";
      }
    }
  }
  const status = String(state?.status ?? "").toLowerCase();
  const message = typeof state?.message === "string" ? state.message.trim() : "";
  // Closing an already finished agent must not replace its answer with "shutdown".
  if (status === "completed") {
    item.status = item.state = "completed";
    if (message) item.result = { status: "ok", result: message };
    item.completedAtMs ??= raw.completedAtMs;
  } else if (item.status !== "completed" && ["failed", "error", "errored", "shutdown", "not_found", "interrupted"].includes(status)) {
    item.state = status;
    item.status = "failed";
    item.error = message || "专家任务已结束，未收到完整回复。";
    item.completedAtMs ??= raw.completedAtMs;
  }
}

function collapseSubagentToolItems(items: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  const jobs = new Map<string, JsonObject>();
  for (const raw of items) {
    if (isObject(raw) && raw.type === "collabAgentToolCall") {
      const tool = typeof raw.tool === "string" ? raw.tool : "";
      const receivers = receiverThreadIds(raw);
      if ((tool === "spawnAgent" || tool === "spawn_agent") && receivers.length > 0) {
        const prompt = typeof raw.prompt === "string" ? raw.prompt : "";
        for (const receiverId of receivers) {
          const state = agentStateFor(raw, receiverId);
          const agent = nativeSubagentName(prompt);
          const item: JsonObject = {
            type: "jwSubagent",
            id: `native-subagent-${receiverId}`,
            jobId: receiverId,
            agent,
            task: prompt.replace(/^JINWU_SPECIALIST:\S+\r?\n?/, ""),
            state: typeof state?.status === "string" ? state.status : "running",
            status: "inProgress",
            progress: [{ type: "agent_start", agent, threadId: receiverId }],
            calls: [jsonClone(raw)],
            native: true,
            startedAtMs: raw.startedAtMs,
            turnId: raw.turnId,
          };
          updateNativeRun(item, raw, receiverId);
          jobs.set(receiverId, item);
          out.push(item);
        }
        continue;
      }
      if (receivers.some((receiverId) => jobs.has(receiverId))) {
        for (const receiverId of receivers) {
          const item = jobs.get(receiverId);
          if (!item) continue;
          const calls = item.calls;
          if (Array.isArray(calls)) calls.push(jsonClone(raw));
          updateNativeRun(item, raw, receiverId);
        }
        continue;
      }
    }
    if (!isObject(raw) || raw.type !== "mcpToolCall" || raw.server !== "jw") {
      out.push(raw);
      continue;
    }
    const tool = typeof raw.tool === "string" ? raw.tool : "";
    const args = isObject(raw.arguments) ? raw.arguments : {};
    if (tool === "jw_subagent_start") {
      const payload = mcpResultPayload(raw);
      const jobId = payload && typeof payload.job_id === "string" ? payload.job_id : "";
      if (!jobId) {
        out.push(raw);
        continue;
      }
      const item: JsonObject = {
        type: "jwSubagent",
        id: `jw-subagent-${jobId}`,
        jobId,
        agent: typeof args.agent === "string" ? args.agent : payload && typeof payload.agent === "string" ? payload.agent : "subagent",
        task: typeof args.task === "string" ? args.task : "",
        workspace: typeof args.workspace === "string" ? args.workspace : "",
        state: "running",
        status: "inProgress",
        progress: [],
        calls: [jsonClone(raw)],
        startedAtMs: raw.startedAtMs,
        turnId: raw.turnId,
      };
      jobs.set(jobId, item);
      out.push(item);
      continue;
    }
    if ((tool === "jw_subagent_status" || tool === "jw_subagent_wait") && typeof args.job_id === "string") {
      const item = jobs.get(args.job_id);
      if (!item) {
        out.push(raw);
        continue;
      }
      const payload = mcpResultPayload(raw);
      const calls = item.calls;
      if (Array.isArray(calls)) calls.push(jsonClone(raw));
      if (payload) {
        if (typeof payload.agent === "string") item.agent = payload.agent;
        if (typeof payload.state === "string") item.state = payload.state;
        if (Array.isArray(payload.progress)) item.progress = payload.progress;
        if (payload.result !== undefined) item.result = payload.result;
        if (typeof payload.error === "string") item.error = payload.error;
        if (payload.state === "completed" || payload.state === "failed") {
          item.status = payload.state === "completed" ? "completed" : "failed";
          item.completedAtMs = raw.completedAtMs;
        }
      }
      continue;
    }
    out.push(raw);
  }
  return out;
}

function visibleUnphasedAgentMessageIds(items: readonly unknown[]): Set<string> {
  const visible = new Set<string>();
  let segment: CodexItem[] = [];

  const flushSegment = () => {
    for (let index = 0; index < segment.length; index += 1) {
      const item = segment[index];
      if (String(item.type || "") !== "agentMessage") continue;
      if (typeof item.phase === "string" && item.phase) continue;
      const id = String(item.id || "");
      if (!id) continue;
      let hasSuccessor = false;
      for (let next = index + 1; next < segment.length; next += 1) {
        if (String(segment[next].type || "") === "contextCompaction") continue;
        hasSuccessor = true;
        break;
      }
      if (!hasSuccessor) visible.add(id);
    }
    segment = [];
  };

  for (const raw of items) {
    if (!isObject(raw)) continue;
    if (String(raw.type || "") === "userMessage") {
      flushSegment();
      continue;
    }
    segment.push(raw);
  }
  flushSegment();
  return visible;
}

function agentMessageIsVisible(item: CodexItem, unphasedVisibleIds: Set<string>): boolean {
  const phase = typeof item.phase === "string" ? item.phase.toLowerCase() : "";
  if (phase) return phase === "final_answer" || phase === "final";
  return unphasedVisibleIds.has(String(item.id || ""));
}

export type BotTraceState = {
  turnStatuses: Readonly<Record<string, string>>;
  waiting: boolean;
};

/** Convert persisted Codex app-server items into assistant-ui thread messages.
 *
 * Consecutive execution items are grouped into one assistant message so
 * assistant-ui can render them as one coherent tool/reasoning trace, while user
 * messages and final answers remain separate turns in their original order.
 */
export function codexItemsToThreadMessages(
  items: readonly unknown[],
  backendMessages: readonly Message[] = [],
  activeRunId?: string | null,
  botTrace?: BotTraceState
): ThreadMessageLike[] {
  items = collapseSubagentToolItems(items);
  const unphasedVisibleIds = visibleUnphasedAgentMessageIds(items);
  const streamedText = new Map<string, string>();
  for (const message of backendMessages) {
    if (message.id) streamedText.set(String(message.id), messageText(message));
  }

  const out: ThreadMessageLike[] = [];
  let trace: CodexItem[] = [];
  // Match the entire user turn, including commentary before the first invitation.
  // Older snapshots don't always carry turnId on the user's message.
  const groupTurns = new Set<string>();
  let userId = "";
  if (!botTrace) {
    for (const item of items) {
      if (!isObject(item)) continue;
      if (item.type === "userMessage") userId = String(item.id);
      if (item.type === "jwSubagent") groupTurns.add(userId);
    }
  }
  let groupChat = groupTurns.has("");

  const flushTrace = (hasAnswer = false) => {
    if (trace.length === 0) return;
    const parts = trace.map(tracePart).filter((part) => part !== null);
    if (parts.length > 0) {
      const runId = typeof trace[0].turnId === "string" ? trace[0].turnId : undefined;
      const custom: Record<string, unknown> = {
        jwKind: groupChat && trace[0].type === "jwSubagent" ? "codex-experts" : "codex-trace",
        ...(groupChat && { groupChat: true }),
      };
      if (botTrace) {
        const active = !hasAnswer && activeRunId && runId === activeRunId;
        custom.botStatus = active
          ? botTrace.waiting ? "waiting" : "running"
          : (runId && botTrace.turnStatuses[runId]) || (hasAnswer ? "completed" : "ended");
        custom.stepTimes = Object.fromEntries(trace.map(item => [item.id, item.startedAtMs ?? item.completedAtMs]));
      }
      out.push({
        id: `codex-trace-${String(trace[0].id)}`,
        role: "assistant",
        content: parts,
        metadata: { runId, custom },
      });
    }
    trace = [];
  };

  for (const raw of items) {
    if (!isObject(raw)) continue;
    const type = String(raw.type || "");
    const id = String(raw.id || "");
    if (!id) continue;
    if (type === "userMessage") {
      flushTrace();
      groupChat = groupTurns.has(id);
      const text = textFromUnknownContent(raw.content);
      const dispatch = !botTrace && parseTaskDispatch(text);
      if (dispatch) {
        out.push({
          id,
          role: "assistant",
          content: [{ type: "text", id, text: taskDispatchText(dispatch) }],
          status: { type: "complete", reason: "stop" },
          metadata: {
            runId: typeof raw.turnId === "string" ? raw.turnId : undefined,
            custom: { jwKind: "task-dispatch", dispatch },
          },
        });
        continue;
      }
      out.push({
        id,
        role: "user",
        content: [{ type: "text", id, text }],
        ...(botTrace && typeof raw.turnId === "string" && { metadata: { runId: raw.turnId } }),
        ...(groupChat && { metadata: { custom: { groupChat: true } } }),
      });
      continue;
    }
    // Expert messages have their own position in the timeline. Group adjacent
    // invitations, but never bury them (or duplicate them) in a tool trace.
    if (groupChat && trace.length && (type === "jwSubagent") !== (trace[0].type === "jwSubagent")) {
      flushTrace();
    }
    if (type === "agentMessage") {
      const text = streamedText.get(id) || (typeof raw.text === "string" ? raw.text : "");
      if (!agentMessageIsVisible(raw, unphasedVisibleIds)) {
        if (!text.trim()) continue;
        // Mid-turn narrative update. While its turn is still active, surface it
        // as a standalone assistant message in the conversation flow (Codex-style
        // running commentary) instead of clamping it between tool rows inside the
        // trace. Once the turn settles — activeRunId clears or moves to another
        // turn — the update folds back into the execution trace in item order.
        const inActiveTurn =
          Boolean(activeRunId) &&
          typeof raw.turnId === "string" &&
          raw.turnId === activeRunId;
        // Bot projects the latest progress from the same ordered trace used
        // for its expandable history, both live and on reload.
        if (!botTrace && (inActiveTurn || (groupChat && raw.phase === "commentary"))) {
          flushTrace();
          out.push({
            id,
            role: "assistant",
            content: [{ type: "text", id, text }],
            metadata: {
              runId: typeof raw.turnId === "string" ? raw.turnId : undefined,
              custom: { jwKind: "codex-update", ...(groupChat && { groupChat: true }) },
            },
          });
          continue;
        }
        trace.push({ ...raw, text });
        continue;
      }
      flushTrace(Boolean(text.trim()));
      out.push({
        id,
        role: "assistant",
        content: [{ type: "text", id, text }],
        status: typeof raw.completedAtMs === "number"
          ? { type: "complete", reason: "stop" }
          : activeRunId && raw.turnId === activeRunId
            ? { type: "running" }
            : { type: "incomplete", reason: "other" },
        metadata: {
          runId: typeof raw.turnId === "string" ? raw.turnId : undefined,
          custom: botTrace ? { jwKind: "bot-answer" } : groupChat ? { groupChat: true } : undefined,
        },
      });
      continue;
    }
    trace.push(raw);
  }
  flushTrace();
  return out;
}

export interface CodexSubAgentProgressEvent {
  type: string;
  name: string;
  input?: string;
  output?: string;
  threadId?: string;
}

export interface CodexSubAgentRun {
  id: string;
  jobId: string;
  agent: string;
  task: string;
  workspace?: string;
  status: "running" | "completed" | "failed";
  state: string;
  native: boolean;
  turnId?: string;
  startedAtMs?: number;
  completedAtMs?: number;
  progress: CodexSubAgentProgressEvent[];
  resultText: string;
  error: string;
  toolCount: number;
}

function normalizeProgressEvents(raw: unknown): CodexSubAgentProgressEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: CodexSubAgentProgressEvent[] = [];
  for (const entry of raw) {
    if (!isObject(entry)) continue;
    out.push({
      type: typeof entry.type === "string" ? entry.type : "child_item",
      name: typeof entry.name === "string" ? entry.name : "tool",
      input: typeof entry.input === "string" ? entry.input : undefined,
      output: typeof entry.output === "string" ? entry.output : undefined,
      threadId: typeof entry.threadId === "string" ? entry.threadId : undefined,
    });
  }
  return out;
}

function extractSubAgentResultText(rawResult: unknown): string {
  if (!isObject(rawResult)) {
    return typeof rawResult === "string" ? rawResult : "";
  }
  if (typeof rawResult.result === "string") return rawResult.result;
  if (rawResult.status || Object.keys(rawResult).length > 0) {
    try {
      return JSON.stringify(rawResult, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

/** Extract all collapsed sub-agent runs from Codex thread items (live & persisted). */
export function extractCodexSubAgentRuns(items: readonly unknown[]): CodexSubAgentRun[] {
  const collapsed = collapseSubagentToolItems(items);
  const runs: CodexSubAgentRun[] = [];
  for (const raw of collapsed) {
    if (!isObject(raw) || raw.type !== "jwSubagent") continue;
    const id = typeof raw.id === "string" ? raw.id : "";
    if (!id) continue;
    const progress = normalizeProgressEvents(raw.progress);
    const ends = progress.filter((entry) => entry.type === "tool_end").length;
    const starts = progress.filter((entry) => entry.type === "tool_start").length;
    const status = itemStatus(raw);
    runs.push({
      id,
      jobId: typeof raw.jobId === "string" ? raw.jobId : id,
      agent: typeof raw.agent === "string" && raw.agent.trim() ? raw.agent : "subagent",
      task: typeof raw.task === "string" ? raw.task : "",
      workspace: typeof raw.workspace === "string" && raw.workspace ? raw.workspace : undefined,
      status,
      state: typeof raw.state === "string" ? raw.state : status,
      native: raw.native === true,
      turnId: typeof raw.turnId === "string" ? raw.turnId : undefined,
      startedAtMs: typeof raw.startedAtMs === "number" ? raw.startedAtMs : undefined,
      completedAtMs: typeof raw.completedAtMs === "number" ? raw.completedAtMs : undefined,
      progress,
      resultText: extractSubAgentResultText(raw.result),
      error: typeof raw.error === "string" ? raw.error : "",
      toolCount: ends || starts,
    });
  }
  return runs;
}

export function formatSubAgentProgressLabel(
  event: CodexSubAgentProgressEvent
): string {
  if (event.type === "agent_start") return "启动子 Agent";
  if (event.type === "child_reasoning") return event.name || "思考";
  if (event.type === "child_message") return event.name || "子 Agent 消息";
  if (event.type === "child_item") return event.name || "执行步骤";
  if (event.type === "tool_end") return `完成 ${event.name}`;
  if (event.type === "tool_start") return `调用 ${event.name}`;
  return event.name || event.type;
}

export function formatSubAgentProgressDetail(
  event: CodexSubAgentProgressEvent
): string {
  if (event.type === "agent_start") return event.threadId || "";
  if (
    event.type === "tool_end" ||
    event.type === "child_reasoning" ||
    event.type === "child_message" ||
    event.type === "child_item"
  ) {
    return event.output || "";
  }
  return event.input || event.output || "";
}
