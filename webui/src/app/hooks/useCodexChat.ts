"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import type { ChatMessage as Message } from "@/lib/chatMessage";
import type { TodoItem } from "@/app/types/types";
import { bindThreadWorkspace } from "@/lib/workspaceBinding.js";
import { uploadWorkspaceInputs } from "./useComposerUploads";
import { formatMessageWithFiles, splitMessageFiles } from "@/lib/chatFeedback";
import { getActiveProjectId } from "@/lib/projectSelection";
import { getResearchMode, setResearchMode } from "@/lib/researchMode";
import { parseReasoningEffort, type ReasoningEffort } from "@/lib/reasoningEffort";
import { getConfig } from "@/lib/config";
import { isSubscription, codexFetch } from "@/lib/chatgpt";
import { notifyThreadListUpdated } from "@/lib/threadListEvents";
import type { ModelOverride } from "@/lib/modelCommand";
import type { SubAgentStep } from "@/lib/subAgentActivity";
import type { ActiveRunProgress } from "@/lib/runProgress.js";
import { toast } from "sonner";

const EMPTY_SUB_AGENT_ACTIVITY: Record<string, SubAgentStep[]> = {};
const EMPTY_RUN_PROGRESS: Record<string, ActiveRunProgress> = {};

interface OutgoingTurn {
  id: string;
  threadId: string | null;
  origin: string | null;
  content: string;
  pendingUpload?: File;
  priorUsers: Set<string>;
  turnId?: string;
  error?: string;
}

interface CodexBranchMessageMetadata {
  messageId: string;
  branch: string;
  branchOptions: string[];
}

interface CodexBranchSnapshot {
  branches: Array<{
    branchId: string;
    threadId: string;
    parentThreadId: string | null;
    messageId: string | null;
    kind: string;
    createdAt: string;
  }>;
  messageBranches: CodexBranchMessageMetadata[];
}

function apiBase() {
  return (getConfig()?.deploymentUrl || "/be").replace(/\/+$/, "");
}

async function saveEffort(id: string, reasoningEffort: ReasoningEffort | null) {
  const response = await fetch(`${apiBase()}/api/codex/threads/${encodeURIComponent(id)}/metadata`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reasoningEffort }),
  });
  if (!response.ok) throw new Error("思考强度保存失败，请重试。");
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((x) => x && typeof x === "object" && (x as any).type === "text" ? String((x as any).text || "") : "").join("");
}

function syntheticMessages(items: any[], messages: Message[]): Message[] {
  const out: Message[] = [];
  const byId = new Map(messages.map((message) => [message.id, message]));
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || uuidv4());
    if (item.type === "userMessage") {
      out.push({ type: "human", id, content: textOf(item.content) } as Message);
      continue;
    }
    if (item.type === "agentMessage") {
      const streamed = byId.get(id);
      out.push((streamed || { type: "ai", id, content: String(item.text || "") }) as Message);
      continue;
    }
    if (item.type === "contextCompaction") continue;
    const name = String(item.type || "item");
    let args: Record<string, unknown> = {};
    let output = "";
    if (item.type === "commandExecution") {
      args = { command: item.command || "", cwd: item.cwd || "" };
      output = String(item.aggregatedOutput || "");
    } else if (item.type === "fileChange") {
      args = { changes: Array.isArray(item.changes) ? item.changes.length : 0 };
      output = JSON.stringify(item.changes || [], null, 2);
    } else if (item.type === "plan" || item.type === "reasoning") {
      args = {};
      output = String(item.text || (Array.isArray(item.summary) ? item.summary.join("\n") : ""));
    } else {
      output = JSON.stringify(item, null, 2).slice(0, 4000);
    }
    if ((item.type === "plan" || item.type === "reasoning") && !output.trim()) continue;
    const callId = `${id}:call`;
    out.push({ type: "ai", id: `${id}:action`, content: "", tool_calls: [{ id: callId, name, args }] } as Message);
    out.push({ type: "tool", id: `${id}:result`, tool_call_id: callId, name, content: output || "(running)", status: item.status === "failed" ? "error" : "success" } as Message);
  }
  const included = new Set(out.map((message) => message.id));
  for (const message of messages) {
    if (included.has(message.id)) continue;
    included.add(message.id);
    out.push(message);
  }
  return out;
}

export function useCodexChat({
  enabled,
  threadId,
  setThreadId,
  modelOverride,
  onHistoryRevalidate,
}: {
  enabled: boolean;
  threadId: string | null;
  setThreadId: (value: string | null) => void;
  modelOverride: ModelOverride | null;
  onHistoryRevalidate?: () => void;
}) {
  const [backendMessages, setBackendMessages] = useState<Message[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [tokenUsage, setTokenUsage] = useState<any | null>(null);
  const [turnStatuses, setTurnStatuses] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<any[]>([]);
  const [goal, setGoal] = useState<any | null>(null);
  const [branchSnapshot, setBranchSnapshot] = useState<CodexBranchSnapshot>({
    branches: [],
    messageBranches: [],
  });
  const [threadLoading, setThreadLoading] = useState(false);
  const draftWorkspaceId = useRef<string | null>(null);
  const reserveWorkspaceThreadId = useCallback(
    () => threadId ?? (draftWorkspaceId.current ??= uuidv4()),
    [threadId]
  );
  useEffect(() => {
    draftWorkspaceId.current = null;
  }, [threadId]);
  const currentThreadIdRef = useRef(threadId);
  currentThreadIdRef.current = threadId;
  const mountedRef = useRef(true);
  const snapshotRequestSeqRef = useRef(0);
  const lastSeqRef = useRef(0);
  const initialSnapshot = useRef<Promise<void> | null>(null);
  const finishedTurns = useRef(new Set<string>());
  const [outgoing, setOutgoing] = useState<OutgoingTurn | null>(null);
  const sendingRef = useRef<OutgoingTurn | null>(null);
  const sourceRef = useRef<EventSource | null>(null);
  const threadLoadSeqRef = useRef(0);
  const historyRevalidateRef = useRef(onHistoryRevalidate);
  const selectedSnapshotRef = useRef<{ threadId: string; snapshot: any } | null>(null);
  const branchSelectionRef = useRef(false);
  const [savedEffort, setSavedEffort] = useState<ReasoningEffort | null>(null);
  const [effortDraft, setEffortDraft] = useState<ReasoningEffort | null | undefined>();
  const effortWrite = useRef<Promise<void> | null>(null);
  const reasoningEffort = effortDraft === undefined ? savedEffort : effortDraft;

  const setReasoningEffort = useCallback((next: ReasoningEffort | null) => {
    setEffortDraft(next);
    if (!threadId) return;
    // Serialize changes and skip intermediate detents while a save is pending.
    const write = (effortWrite.current ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (effortWrite.current !== write) return;
      await saveEffort(threadId, next);
      if (currentThreadIdRef.current === threadId) setSavedEffort(next);
    });
    effortWrite.current = write;
    void write.catch(() => {
      if (effortWrite.current !== write || currentThreadIdRef.current !== threadId) return;
      setEffortDraft(undefined);
      toast.error("思考强度保存失败，请重试。");
    }).finally(() => {
      if (effortWrite.current === write) effortWrite.current = null;
    });
  }, [threadId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    historyRevalidateRef.current = onHistoryRevalidate;
  }, [onHistoryRevalidate]);

  const applySnapshot = useCallback((snapshot: any) => {
    setBackendMessages((snapshot.messages || []) as Message[]);
    setSavedEffort(parseReasoningEffort(snapshot.thread?.reasoningEffort));
    setItems(snapshot.items || []);
    for (const id of Object.keys(snapshot.turnStatuses || {})) finishedTurns.current.add(id);
    setActiveTurnId(finishedTurns.current.has(snapshot.activeTurnId) ? null : snapshot.activeTurnId || null);
    setTokenUsage(snapshot.tokenUsage || null);
    setTurnStatuses(snapshot.turnStatuses || {});
    setApprovals(snapshot.pendingApprovals || []);
    setGoal(snapshot.goal || null);
    if (Array.isArray(snapshot.branches) && Array.isArray(snapshot.messageBranches)) {
      setBranchSnapshot({
        branches: snapshot.branches,
        messageBranches: snapshot.messageBranches,
      });
    }
    for (const event of snapshot.events || []) lastSeqRef.current = Math.max(lastSeqRef.current, Number(event.seq || 0));
  }, []);

  const refreshSnapshot = useCallback(async (id: string, showError = true) => {
    const requestSeq = ++snapshotRequestSeqRef.current;
    try {
      const response = await fetch(`${apiBase()}/api/codex/threads/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || `HTTP ${response.status}`);
      const snapshot = await response.json();
      if (
        currentThreadIdRef.current === id &&
        snapshotRequestSeqRef.current === requestSeq
      ) {
        const seq = snapshot.events?.at(-1)?.seq ?? 0;
        if (seq >= lastSeqRef.current) applySnapshot(snapshot);
      }
    } catch (error) {
      if (
        showError &&
        currentThreadIdRef.current === id &&
        snapshotRequestSeqRef.current === requestSeq
      ) {
        toast.error(error instanceof Error ? error.message : "无法加载 Codex 会话。");
      }
    }
  }, [applySnapshot]);

  const initialEffort = threadId ? null : reasoningEffort;
  const selectResponseThread = useCallback(async (
    payload: any,
    fallbackThreadId: string,
    originThreadId?: string | null,
    originLoadSeq?: number,
    onSelected?: (id: string) => void,
  ) => {
    const responseThreadId: string = typeof payload?.threadId === "string"
      ? payload.threadId
      : typeof payload?.thread?.threadId === "string"
        ? payload.thread.threadId
        : fallbackThreadId;
    const snapshot = payload?.snapshot && typeof payload.snapshot === "object"
      ? payload.snapshot
      : null;
    const stale = () => originThreadId !== undefined && (
      !mountedRef.current ||
      currentThreadIdRef.current !== originThreadId ||
      (originLoadSeq !== undefined && threadLoadSeqRef.current !== originLoadSeq)
    );
    if (stale()) return null;
    // A new conversation has no id until creation. Save its draft on the
    // canonical thread before loading its first snapshot or starting a turn.
    if (initialEffort) await saveEffort(responseThreadId, initialEffort);
    if (stale()) return null;
    onSelected?.(responseThreadId);
    snapshotRequestSeqRef.current += 1;
    if (snapshot && responseThreadId === currentThreadIdRef.current) {
      applySnapshot(snapshot);
    } else if (snapshot) {
      selectedSnapshotRef.current = { threadId: responseThreadId, snapshot };
    } else {
      selectedSnapshotRef.current = null;
    }
    if (responseThreadId !== currentThreadIdRef.current) {
      await setThreadId(responseThreadId);
    } else if (!snapshot) {
      await refreshSnapshot(responseThreadId, false);
    }
    return responseThreadId;
  }, [applySnapshot, initialEffort, refreshSnapshot, setThreadId]);

  useEffect(() => {
    threadLoadSeqRef.current += 1;
    const loadSeq = threadLoadSeqRef.current;
    initialSnapshot.current = null;
    finishedTurns.current.clear();
    if (sendingRef.current?.threadId !== threadId) {
      sendingRef.current = null;
      setOutgoing(null);
    }
    setSavedEffort(null);
    setEffortDraft(undefined);
    if (!enabled || !threadId) {
      lastSeqRef.current = 0;
      setBackendMessages([]);
      setItems([]);
      setBranchSnapshot({ branches: [], messageBranches: [] });
      setApprovals([]);
      setGoal(null);
      setActiveTurnId(null);
      setTokenUsage(null);
      setTurnStatuses({});
      setThreadLoading(false);
      return;
    }
    let cancelled = false;
    lastSeqRef.current = 0;
    const selectedSnapshot = selectedSnapshotRef.current;
    if (selectedSnapshot?.threadId === threadId) {
      selectedSnapshotRef.current = null;
      applySnapshot(selectedSnapshot.snapshot);
      setThreadLoading(false);
      return () => {
        cancelled = true;
      };
    }
    setBackendMessages([]);
    setItems([]);
    setBranchSnapshot({ branches: [], messageBranches: [] });
    setApprovals([]);
    setGoal(null);
    setActiveTurnId(null);
    setTokenUsage(null);
    setTurnStatuses({});
    const creating = Boolean(sendingRef.current);
    setThreadLoading(!creating);
    const load = refreshSnapshot(threadId).finally(() => {
      if (!cancelled && threadLoadSeqRef.current === loadSeq) setThreadLoading(false);
    });
    if (!creating) initialSnapshot.current = load;
    return () => { cancelled = true; };
  }, [applySnapshot, enabled, refreshSnapshot, threadId]);

  useEffect(() => {
    if (!enabled || !threadId) return;
    let cancelled = false;
    const params = new URLSearchParams({ threadId });
    void fetch(`${apiBase()}/api/codex/branches?${params}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error((await response.json().catch(() => null))?.error || `HTTP ${response.status}`);
        }
        return response.json() as Promise<CodexBranchSnapshot>;
      })
      .then((payload) => {
        if (!cancelled && currentThreadIdRef.current === threadId) {
          // Tolerate partial payloads (e.g. a proxy or degraded backend
          // answering `{}`): missing arrays must not crash the branch maps.
          setBranchSnapshot({
            branches: Array.isArray(payload?.branches) ? payload.branches : [],
            messageBranches: Array.isArray(payload?.messageBranches)
              ? payload.messageBranches
              : [],
          });
        }
      })
      .catch(() => {
        // The thread snapshot also carries branch metadata. Keep the chat
        // usable when the branch index endpoint is temporarily unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, threadId]);

  useEffect(() => {
    if (!enabled || !threadId) return;
    let closed = false;
    let openedOnce = false;
    let source: EventSource | null = null;
    const connect = () => {
      if (closed) return;
      source?.close();
      source = new EventSource(`${apiBase()}/api/codex/threads/${encodeURIComponent(threadId)}/events?after=${lastSeqRef.current}`);
      sourceRef.current = source;
      source.onopen = () => {
        if (closed || currentThreadIdRef.current !== threadId) return;
        if (openedOnce) void refreshSnapshot(threadId, false);
        openedOnce = true;
      };
      source.onmessage = (message) => {
        if (closed || currentThreadIdRef.current !== threadId) return;
        try {
          const event = JSON.parse(message.data);
          if (typeof event.seq === "number") {
            if (event.seq <= lastSeqRef.current) return;
            lastSeqRef.current = event.seq;
          }
          if (event.type === "message.delta") {
            setBackendMessages((current) => {
              const index = current.findIndex((m) => m.id === event.itemId);
              if (index >= 0) {
                const copy = [...current];
                copy[index] = { ...copy[index], content: String(copy[index].content || "") + event.delta } as Message;
                return copy;
              }
              return [...current, { type: "ai", id: event.itemId, content: event.delta } as Message];
            });
          } else if (event.type === "item.started" || event.type === "item.completed") {
            const item = event.item;
            setItems((current) => {
              const index = current.findIndex((x) => x.id === item.id);
              if (index >= 0) { const copy = [...current]; copy[index] = { ...copy[index], ...item }; return copy; }
              return [...current, item];
            });
            if (event.type === "item.completed" && (item.type === "userMessage" || item.type === "agentMessage")) {
              setBackendMessages((current) => {
                const next: Message = item.type === "userMessage"
                  ? { type: "human", id: item.id, content: textOf(item.content) } as Message
                  : { type: "ai", id: item.id, content: String(item.text || "") } as Message;
                const index = current.findIndex((m) => m.id === item.id);
                if (index >= 0) { const copy = [...current]; copy[index] = next; return copy; }
                return [...current, next];
              });
            }
          } else if (event.type === "item.outputDelta") {
            setItems((current) => current.map((item) => item.id === event.itemId
              ? { ...item, aggregatedOutput: String(item.aggregatedOutput || "") + String(event.delta || "") }
              : item));
          } else if (event.type === "item.reasoningDelta" || event.type === "item.reasoningPartAdded" || event.type === "item.planDelta") {
            setItems((current) => current.map((item) => {
              if (item.id !== event.itemId) return item;
              const next = { ...item };
              if (event.type === "item.planDelta") {
                next.text = String(next.text || "") + String(event.delta || "");
              } else {
                const field = event.field === "content" ? "content" : "summary";
                const values = Array.isArray(next[field]) ? [...next[field]] : [];
                const index = Number.isInteger(event.index) ? event.index : 0;
                while (values.length <= index) values.push("");
                values[index] = String(values[index] || "") + String(event.delta || "");
                next[field] = values;
              }
              return next;
            }));
          } else if (event.type === "item.patchUpdated") {
            setItems((current) => current.map((item) => item.id === event.itemId
              ? { ...item, changes: event.changes || [] }
              : item));
          } else if (event.type === "item.progress") {
            setItems((current) => current.map((item) => item.id === event.itemId
              ? { ...item, progress: [...(Array.isArray(item.progress) ? item.progress : []), event.message] }
              : item));
          } else if (event.type === "item.childUpdated") {
            setItems((current) => current.map((item) => {
              if (item.id !== event.itemId) return item;
              const childThreadId = String(event.childThreadId || "");
              const childItemsByThreadId = { ...(item.childItemsByThreadId || {}) };
              if (childThreadId) childItemsByThreadId[childThreadId] = event.childItems || [];
              return { ...item, childThreadId, childItemsByThreadId, childItems: event.childItems || [] };
            }));
          } else if (event.type === "message.withdrawn") {
            setItems((current) => current.map((item) => item.id === event.messageId && item.type === "userMessage" ? { ...item, withdrawn: true } : item));
            setBackendMessages((current) => current.map((message) => message.id === event.messageId && message.type === "human" ? { ...message, withdrawn: true } as Message : message));
          } else if (event.type === "goal.updated") {
            setGoal(event.goal || null);
          } else if (event.type === "goal.cleared") {
            setGoal(null);
          } else if (event.type === "thread.tokenUsage") {
            setTokenUsage(event.tokenUsage || null);
          } else if (event.type === "thread.reverted") {
            void refreshSnapshot(threadId, false);
          } else if (event.type === "turn.started") {
            if (!finishedTurns.current.has(event.turnId)) setActiveTurnId(event.turnId || null);
          } else if (event.type === "turn.completed") {
            finishedTurns.current.add(event.turnId);
            if (
              typeof event.turnId === "string" &&
              typeof event.status === "string"
            ) {
              setTurnStatuses((current) => ({
                ...current,
                [event.turnId]: event.status,
              }));
            }
            setActiveTurnId((active) => active === event.turnId ? null : active);
            if (event.error) toast.error(`Codex 轮次失败：${typeof event.error === "string" ? event.error : event.error?.message || "未知错误"}`);
            void refreshSnapshot(threadId, false);
            historyRevalidateRef.current?.();
          } else if (event.type === "approval.requested") {
            setApprovals((current) => [...current.filter((x) => x.approvalId !== event.approval.approvalId), event.approval]);
          } else if (event.type === "approval.resolved") {
            setApprovals((current) => current.filter((x) => x.approvalId !== event.approval.approvalId));
          } else if (event.type === "runtime.error") {
            if (event.payload?.willRetry === false) {
              toast.error(String(event.payload?.error?.message || event.payload?.message || "Codex 运行错误。"));
            }
          }
        } catch { /* malformed event */ }
      };
      source.onerror = () => {
        source?.close();
        if (!closed) setTimeout(connect, 1500);
      };
    };
    if (initialSnapshot.current) void initialSnapshot.current.then(connect);
    else connect();
    return () => { closed = true; source?.close(); sourceRef.current = null; };
  }, [enabled, refreshSnapshot, threadId]);

  const mutate = useCallback((url: string, init: RequestInit) =>
    codexFetch(url, init, isSubscription(modelOverride?.model_provider)), [modelOverride]);

  const startTurn = useCallback(async (attempt: OutgoingTurn) => {
    const originLoadSeq = threadLoadSeqRef.current;
    const current = () => mountedRef.current && sendingRef.current === attempt &&
      (currentThreadIdRef.current === attempt.threadId || currentThreadIdRef.current === attempt.origin);
    const researchMode = getResearchMode(threadId);
    let id = threadId || draftWorkspaceId.current || uuidv4();
    const binding = await bindThreadWorkspace(id, undefined, getActiveProjectId());
    if (!current()) return;
    const cwd = binding?.workspace;
    if (!cwd) throw new Error("无法确定任务工作区。");
    const model = modelOverride?.model;
    const provider = modelOverride?.model_provider;
    if (!threadId) {
      const threadResponse = await mutate(`${apiBase()}/api/codex/threads`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: id,
          cwd,
          model,
          provider,
          approvalMode: "auto",
        }),
      });
      const threadPayload = await threadResponse.json().catch(() => null);
      if (!threadResponse.ok) throw new Error(threadPayload?.error || `HTTP ${threadResponse.status}`);
      const selectedId = await selectResponseThread(threadPayload, id, threadId, originLoadSeq, (canonicalId) => {
        attempt.threadId = canonicalId;
        setOutgoing({ ...attempt });
      });
      if (!selectedId) return;
      id = selectedId;
    }
    await effortWrite.current;
    if (!current()) return;
    // Generated data belongs to the confirmed turn, not to an editable draft.
    // Reuse the actual server-assigned name on retry, including collision suffixes.
    if (attempt.pendingUpload) {
      const uploaded = await uploadWorkspaceInputs(id, [attempt.pendingUpload]);
      if (!current()) return;
      const { body, names } = splitMessageFiles(attempt.content);
      attempt.content = formatMessageWithFiles(body, [...names.map(name => ({ path: `/inputs/${name}` })), ...uploaded]);
      delete attempt.pendingUpload;
      setOutgoing({ ...attempt });
    }
    setResearchMode(id, researchMode);
    const response = await mutate(`${apiBase()}/api/codex/turns`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: id, text: attempt.content, cwd, model, provider, researchMode, approvalMode: "auto" }),
    });
    const payload = await response.json().catch(() => null);
    if (!current()) return;
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    if (!payload?.turnId) throw new Error("未收到轮次确认。");
    for (const warning of Array.isArray(payload?.mentionWarnings) ? payload.mentionWarnings : []) {
      toast.warning(String(warning));
    }
    setOutgoing({ ...attempt, turnId: payload.turnId });
    if (!finishedTurns.current.has(payload.turnId)) setActiveTurnId(payload.turnId);
  }, [mutate, modelOverride, selectResponseThread, threadId]);

  const sendMessage = useCallback(async (content: string, pendingUpload?: File) => {
    if (sendingRef.current) return;
    const attempt: OutgoingTurn = {
      id: uuidv4(),
      threadId,
      origin: threadId,
      content,
      pendingUpload,
      priorUsers: new Set(items.filter((item) => item.type === "userMessage").map((item) => item.id)),
    };
    sendingRef.current = attempt;
    setOutgoing({ ...attempt });
    try {
      await startTurn(attempt);
    } catch (error) {
      if (mountedRef.current && sendingRef.current === attempt) {
        setOutgoing({ ...attempt, error: error instanceof Error && error.message ? error.message : "发送失败。" });
      }
    }
  }, [items, startTurn, threadId]);

  const clearOutgoing = useCallback(() => {
    sendingRef.current = null;
    setOutgoing(null);
  }, []);
  const local = outgoing && (outgoing.threadId === threadId || outgoing.origin === threadId) ? outgoing : null;
  const echoed = local && items.some((item) =>
    item.type === "userMessage" && !local.priorUsers.has(item.id) &&
    (local.turnId && item.turnId ? item.turnId === local.turnId : textOf(item.content) === local.content)
  );
  useEffect(() => {
    if (!local) return;
    if (echoed && (local.turnId || local.error)) clearOutgoing();
    else if (local.turnId && !local.error && turnStatuses[local.turnId]) {
      setOutgoing({ ...local, error: "轮次已结束，尚未收到消息记录。" });
    }
  }, [clearOutgoing, echoed, local, turnStatuses]);

  const stopStream = useCallback(async () => {
    if (!threadId) return;
    const response = await mutate(`${apiBase()}/api/codex/interrupt`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ threadId, turnId: activeTurnId }),
    });
    if (currentThreadIdRef.current !== threadId) return;
    if (!response.ok) {
      toast.error("停止生成失败，请重试。");
      return;
    }
    if (activeTurnId) finishedTurns.current.add(activeTurnId);
    if (outgoing?.turnId === activeTurnId && sendingRef.current?.id === outgoing.id) clearOutgoing();
    setActiveTurnId((active) => active === activeTurnId ? null : active);
  }, [mutate, activeTurnId, clearOutgoing, outgoing, threadId]);

  const withdrawMessage = useCallback(async (messageId: string) => {
    if (!threadId) throw new Error("当前会话尚未创建。");
    const response = await mutate(`${apiBase()}/api/codex/messages/withdraw`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId, messageId }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    await refreshSnapshot(threadId, false);
    return payload;
  }, [mutate, refreshSnapshot, threadId]);

  const editUserMessage = useCallback(async (messageId: string, text: string) => {
    if (!threadId) throw new Error("当前会话尚未创建。");
    const originThreadId = threadId;
    const originLoadSeq = threadLoadSeqRef.current;
    const binding = await bindThreadWorkspace(threadId, undefined, getActiveProjectId());
    const cwd = binding?.workspace;
    if (!cwd) throw new Error("无法确定任务工作区。");
    await effortWrite.current;
    const response = await mutate(`${apiBase()}/api/codex/messages/edit`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        threadId,
        messageId,
        text,
        cwd,
        model: modelOverride?.model,
        provider: modelOverride?.model_provider,
        approvalMode: "auto",
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    for (const warning of Array.isArray(payload?.mentionWarnings) ? payload.mentionWarnings : []) {
      toast.warning(String(warning));
    }
    const selectedId = await selectResponseThread(
      payload,
      originThreadId,
      originThreadId,
      originLoadSeq,
    );
    if (!selectedId) return payload;
    setActiveTurnId(payload.turnId || null);
    return payload;
  }, [mutate, modelOverride, selectResponseThread, threadId]);

  const compactThread = useCallback(async () => {
    if (!threadId) throw new Error("当前会话尚未创建。");
    const response = await mutate(`${apiBase()}/api/codex/compact`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
  }, [mutate, threadId]);

  const readCodexInfo = useCallback(async (kind: "usage" | "mcp" | "skills" | "memory") => {
    const response = await mutate(`${apiBase()}/api/codex/info`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, threadId }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    return payload as { title?: string; text?: string };
  }, [mutate, threadId]);

  const goalCommand = useCallback(async (action: "get" | "set" | "pause" | "resume" | "clear", objective?: string) => {
    let id = threadId;
    if (!id && action === "set") {
      id = uuidv4();
      void setThreadId(id);
      const binding = await bindThreadWorkspace(id, undefined, getActiveProjectId());
      const cwd = binding?.workspace;
      if (!cwd) throw new Error("无法确定任务工作区。");
      const threadResponse = await mutate(`${apiBase()}/api/codex/threads`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: id,
          cwd,
          model: modelOverride?.model,
          provider: modelOverride?.model_provider,
          approvalMode: "auto",
        }),
      });
      const threadPayload = await threadResponse.json().catch(() => null);
      if (!threadResponse.ok) throw new Error(threadPayload?.error || `HTTP ${threadResponse.status}`);
      const selectedId = await selectResponseThread(threadPayload, id);
      if (!selectedId) return null;
      id = selectedId;
    }
    if (!id) throw new Error("当前会话还没有目标。");
    const response = await mutate(`${apiBase()}/api/codex/goal`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadId: id, action, objective }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    setGoal(payload.goal || null);
    await refreshSnapshot(id, false);
    return payload;
  }, [mutate, modelOverride, refreshSnapshot, selectResponseThread, setThreadId, threadId]);

  const resumeInterrupt = useCallback(async (payload: any) => {
    const explicitId = typeof payload?.approvalId === "string" ? payload.approvalId : null;
    const explicitDecision = typeof payload?.decision === "string" ? payload.decision : null;
    const batchDecision = payload?.decisions?.[0]?.type === "reject" ? "decline" : "accept";
    const decision = explicitDecision || (payload?.status === "cancelled" ? "cancel" : batchDecision);
    const answers = payload?.answers && typeof payload.answers === "object" ? payload.answers : undefined;
    for (const approval of approvals) {
      if (explicitId && approval.approvalId !== explicitId) continue;
      void mutate(`${apiBase()}/api/codex/approvals`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId: approval.approvalId, decision, answers }),
      });
    }
    setApprovals((current) => explicitId ? current.filter((approval) => approval.approvalId !== explicitId) : []);
    return true;
  }, [mutate, approvals]);

  const messages = useMemo(() => syntheticMessages(items, backendMessages), [backendMessages, items]);
  const interrupt = useMemo(() => approvals.length ? {
    value: {
      action_requests: approvals.map((approval) => ({
        id: approval.approvalId,
        name: approval.method,
        args: approval.params || {},
      })),
    },
  } : undefined, [approvals]);
  const messageBranchById = useMemo(
    () => new Map(branchSnapshot.messageBranches.map((entry) => [entry.messageId, entry])),
    [branchSnapshot.messageBranches]
  );
  const getMessageBranches = useCallback((id: string) => messageBranchById.get(id), [messageBranchById]);
  const stream = useMemo(() => ({
    messages,
    values: { messages, todos: [] as TodoItem[], files: {} },
    isLoading: Boolean(activeTurnId),
    isThreadLoading: threadLoading,
    getMessagesMetadata: (message: Message) => {
      const metadata = messageBranchById.get(String(message.id || ""));
      return metadata
        ? { branch: metadata.branch, branchOptions: metadata.branchOptions, streamMetadata: undefined }
        : undefined;
    },
    stop: stopStream,
  }), [activeTurnId, messageBranchById, messages, stopStream, threadLoading]);

  const selectBranch = useCallback(async (branchId: string) => {
    if (branchSelectionRef.current || activeTurnId || threadLoading) return undefined;
    const originThreadId = threadId;
    const originLoadSeq = threadLoadSeqRef.current;
    branchSelectionRef.current = true;
    try {
      if (!threadId) throw new Error("当前会话尚未创建。");
      const response = await mutate(`${apiBase()}/api/codex/branches/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, branchId }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
      if (typeof payload?.threadId !== "string" || !payload.snapshot) {
        throw new Error("分支切换响应无效。");
      }
      if (!mountedRef.current || currentThreadIdRef.current !== originThreadId || threadLoadSeqRef.current !== originLoadSeq) return undefined;
      snapshotRequestSeqRef.current += 1;
      if (payload.threadId === threadId) {
        applySnapshot(payload.snapshot);
      } else {
        selectedSnapshotRef.current = {
          threadId: payload.threadId,
          snapshot: payload.snapshot,
        };
        await setThreadId(payload.threadId);
      }
      return payload;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法切换会话分支。");
      return undefined;
    } finally {
      branchSelectionRef.current = false;
    }
  }, [mutate, activeTurnId, applySnapshot, setThreadId, threadId, threadLoading]);

  const editMessage = useCallback(
    (messageId: string, text: string) => {
      void editUserMessage(messageId, text).catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "无法编辑消息。");
      });
    },
    [editUserMessage]
  );
  const forkMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const sourceThreadId = threadId;
      if (!sourceThreadId) throw new Error("当前会话尚未就绪，无法分叉。");
      if (activeTurnId || threadLoading) {
        throw new Error("请等待当前回复完成后再分叉。");
      }
      await effortWrite.current;
      const response = await mutate(
        `/be/api/codex/threads/${encodeURIComponent(sourceThreadId)}/fork`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        threadId?: unknown;
        error?: unknown;
      } | null;
      if (!response.ok || typeof payload?.threadId !== "string") {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "分叉 Codex 会话失败。"
        );
      }
      if (
        !mountedRef.current ||
        currentThreadIdRef.current !== sourceThreadId
      ) {
        await mutate(
          `/be/api/codex/threads/${encodeURIComponent(payload.threadId)}/delete`,
          { method: "POST" }
        ).catch(() => undefined);
        notifyThreadListUpdated();
        historyRevalidateRef.current?.();
        throw new Error("会话已切换，已取消分叉。");
      }
      notifyThreadListUpdated();
      historyRevalidateRef.current?.();
      setResearchMode(payload.threadId, getResearchMode(sourceThreadId));
      await setThreadId(payload.threadId);
      return true;
    },
    [mutate, activeTurnId, setThreadId, threadId, threadLoading]
  );
  const regenerateCodexMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const sourceThreadId = threadId;
      if (!sourceThreadId) {
        throw new Error("当前会话尚未就绪，无法重新生成。");
      }
      const sourceItems = items;
      if (activeTurnId || threadLoading) {
        throw new Error("请等待当前回复完成后再重新生成。");
      }
      if (
        !sourceItems.some(
          (item) => item?.id === messageId && item?.type === "agentMessage"
        )
      ) {
        throw new Error("此回复已不在当前 Codex 会话中。");
      }
      await effortWrite.current;
      const response = await mutate("/be/api/codex/messages/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId: sourceThreadId, messageId }),
      });
      const payload = (await response.json().catch(() => null)) as {
        threadId?: unknown;
        turnId?: unknown;
        error?: unknown;
      } | null;
      if (!response.ok || typeof payload?.threadId !== "string") {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "重新生成 Codex 回复失败。"
        );
      }
      notifyThreadListUpdated();
      historyRevalidateRef.current?.();
      if (!mountedRef.current || currentThreadIdRef.current !== sourceThreadId) {
        let cleanupResponse: Response;
        try {
          cleanupResponse = await mutate(
            `/be/api/codex/threads/${encodeURIComponent(payload.threadId)}/regeneration-cleanup`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                typeof payload.turnId === "string"
                  ? { turnId: payload.turnId }
                  : {}
              ),
            }
          );
        } catch {
          notifyThreadListUpdated();
          historyRevalidateRef.current?.();
          throw new Error(
            "会话已切换，但清理请求未获确认；临时 Codex 会话可能仍在运行，请重新打开并手动停止。"
          );
        }
        const cleanup = (await cleanupResponse.json().catch(() => null)) as {
          cleanupConfirmed?: unknown;
          error?: unknown;
        } | null;
        notifyThreadListUpdated();
        historyRevalidateRef.current?.();
        if (!cleanupResponse.ok || cleanup?.cleanupConfirmed !== true) {
          const detail =
            typeof cleanup?.error === "string"
              ? cleanup.error
              : "服务器未确认停止并删除临时会话。";
          throw new Error(
            `会话已切换，但 Codex regeneration cleanup 未完成：${detail}。临时会话可能仍在运行，请重新打开并手动检查。`
          );
        }
        return false;
      }
      notifyThreadListUpdated();
      historyRevalidateRef.current?.();
      await setThreadId(payload.threadId);
      return true;
    },
    [mutate, activeTurnId, items, setThreadId, threadId, threadLoading]
  );
  const setFiles = useCallback(
    async (_files: Record<string, string>) => undefined,
    []
  );

  return {
    stream,
    getMessageBranches,
    todos: [] as TodoItem[],
    files: {},
    email: undefined,
    asyncTasks: {},
    summarizationEvent: null,
    ui: undefined,
    setFiles,
    messages,
    codexItems: items,
    outgoing: echoed ? null : local,
    sending: Boolean(local && (!local.error || echoed)),
    clearOutgoing,
    codexTurnStatuses: turnStatuses,
    isLoading: Boolean(activeTurnId),
    isStopping: false,
    isThreadLoading: threadLoading,
    interrupt,
    reserveWorkspaceThreadId,
    sendMessage,
    editMessage,
    editUserMessage,
    regenerateMessage: regenerateCodexMessage,
    forkMessage,
    selectBranch,
    stopStream,
    withdrawMessage,
    compactThread,
    goalCommand,
    readCodexInfo,
    codexGoal: goal,
    codexActiveTurnId: activeTurnId,
    codexTokenUsage: tokenUsage,
    resumeInterrupt,
    subAgentActivity: EMPTY_SUB_AGENT_ACTIVITY,
    runProgress: EMPTY_RUN_PROGRESS,
    modelOverride,
    reasoningEffort,
    setReasoningEffort,
    setModelOverride: () => undefined,
    canSend: true,
    runtime: { backendReady: true, canSend: true, elapsedMs: 0 },
    failure: null,
    recoverFailedRun: () => undefined,
  };
}
