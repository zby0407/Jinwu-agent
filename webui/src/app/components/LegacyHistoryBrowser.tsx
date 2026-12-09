"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { MarkdownContent } from "@/app/components/MarkdownContent";

interface LegacySession {
  thread_id: string;
  updated_at: string | null;
  workspace_dir: string;
}

interface LegacyCheckpoint {
  checkpoint_id: string;
  parent_checkpoint_id: string | null;
  created_at: string | null;
  metadata: Record<string, unknown>;
}

interface LegacyState {
  values: { messages?: unknown[] };
}

async function readHistory<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/be/api/legacy/${path}`, { cache: "no-store", signal });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error === "not_found"
      ? "历史会话不存在或不属于当前工作区。"
      : payload.error === "legacy_session_unavailable"
        ? "历史会话暂时无法读取。"
        : "无法读取历史会话。");
  }
  return payload as T;
}

function historyMessage(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const serialized = value as Record<string, unknown>;
  const message = (serialized.kwargs ?? serialized.data ?? serialized) as Record<string, unknown>;
  const serializedId = serialized.id;
  const type = String(message.type ?? (Array.isArray(serializedId) ? serializedId.at(-1) : "") ?? "");
  const role = /human|user/i.test(type) ? "用户" : /tool/i.test(type) ? "工具" : /system/i.test(type) ? "系统" : "金乌";
  const content = message.content;
  const text = typeof content === "string" ? content : Array.isArray(content)
    ? content.map((part) => typeof part === "string" ? part : part?.text ?? "").join("\n")
    : "";
  const calls = message.tool_calls ?? (message.additional_kwargs as Record<string, unknown> | undefined)?.tool_calls;
  return { role, text, calls };
}

export function LegacyHistoryBrowser() {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<LegacySession[]>([]);
  const [threadId, setThreadId] = useState("");
  const [checkpoints, setCheckpoints] = useState<LegacyCheckpoint[]>([]);
  const [checkpointId, setCheckpointId] = useState("");
  const [snapshot, setSnapshot] = useState<LegacyState | null>(null);
  const [listError, setListError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [stateError, setStateError] = useState("");
  const [listLoading, setListLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [stateLoading, setStateLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setListLoading(true);
    setListError("");
    void readHistory<{ sessions: LegacySession[] }>("sessions?limit=100", controller.signal)
      .then((payload) => { if (!controller.signal.aborted) setSessions(payload.sessions); })
      .catch((error) => { if (!controller.signal.aborted) setListError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setListLoading(false); });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    setCheckpoints([]);
    setCheckpointId("");
    setSnapshot(null);
    setHistoryLoading(false);
    setHistoryError("");
    if (!open || !threadId) return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError("");
    void readHistory<{ checkpoints: LegacyCheckpoint[] }>(`sessions/${encodeURIComponent(threadId)}/history`, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setCheckpoints(payload.checkpoints);
        setCheckpointId(payload.checkpoints.at(-1)?.checkpoint_id ?? "");
      })
      .catch((error) => { if (!controller.signal.aborted) setHistoryError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [open, threadId]);

  useEffect(() => {
    setSnapshot(null);
    setStateLoading(false);
    setStateError("");
    if (!open || !threadId || !checkpointId) return;
    const controller = new AbortController();
    setStateLoading(true);
    setStateError("");
    void readHistory<LegacyState>(`sessions/${encodeURIComponent(threadId)}/state?${new URLSearchParams({ checkpointId })}`, controller.signal)
      .then((payload) => { if (!controller.signal.aborted) setSnapshot(payload); })
      .catch((error) => { if (!controller.signal.aborted) setStateError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setStateLoading(false); });
    return () => controller.abort();
  }, [open, threadId, checkpointId]);

  const selected = checkpoints.find((checkpoint) => checkpoint.checkpoint_id === checkpointId);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="w-full px-2.5 py-2 text-left text-xs text-muted-foreground hover:bg-accent">旧版历史 · 只读</button>
      </DialogTrigger>
      <DialogContent className="flex h-[85vh] flex-col gap-3 overflow-hidden sm:max-w-5xl">
        <DialogTitle>旧版历史</DialogTitle>
        <DialogDescription>只读浏览当前工作区的 LangGraph 会话及 checkpoint 分支。</DialogDescription>
        <div className="grid min-h-0 flex-1 grid-rows-[auto_1fr] gap-4 sm:grid-cols-[minmax(150px,220px)_1fr] sm:grid-rows-1">
          <nav aria-label="旧版历史会话" className="max-h-32 overflow-y-auto border-b pb-3 sm:max-h-none sm:border-b-0 sm:border-r sm:pb-0 sm:pr-3">
            {listLoading && <p role="status">正在读取历史会话…</p>}
            {listError && <p role="alert">{listError}</p>}
            {!listLoading && !listError && sessions.length === 0 && <p className="text-sm text-muted-foreground">当前工作区没有旧版历史。</p>}
            {sessions.map((session) => (
              <button key={session.thread_id} type="button" aria-pressed={threadId === session.thread_id} onClick={() => setThreadId(session.thread_id)}
                className={`mb-1 w-full break-all px-2 py-2 text-left text-xs hover:bg-accent ${threadId === session.thread_id ? "bg-accent underline" : ""}`}>
                <span className="block">{session.thread_id}</span>
                <time className="text-muted-foreground">{session.updated_at ? new Date(session.updated_at).toLocaleString() : "时间未知"}</time>
              </button>
            ))}
          </nav>
          <section aria-label="历史分支内容" className="flex min-h-0 min-w-0 flex-col gap-3">
            {!threadId && <p className="text-sm text-muted-foreground">选择历史会话以浏览内容。</p>}
            {historyLoading && <p role="status">正在读取分支…</p>}
            {historyError && <p role="alert">{historyError}</p>}
            {checkpoints.length > 0 && (
              <label className="flex min-w-0 items-center gap-2 text-sm">Checkpoint
                <select aria-label="历史 checkpoint 分支" value={checkpointId} onChange={(event) => setCheckpointId(event.target.value)} className="min-w-0 flex-1 border bg-background p-1.5">
                  {checkpoints.map((checkpoint, index) => (
                    <option key={checkpoint.checkpoint_id} value={checkpoint.checkpoint_id}>
                      {index + 1} · {checkpoint.checkpoint_id} · {checkpoint.created_at ?? "时间未知"} · 父 {checkpoint.parent_checkpoint_id ?? "根"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected?.parent_checkpoint_id && <button type="button" onClick={() => setCheckpointId(selected.parent_checkpoint_id!)} disabled={!checkpoints.some((checkpoint) => checkpoint.checkpoint_id === selected.parent_checkpoint_id)} className="self-start text-xs underline disabled:opacity-50">查看父 checkpoint</button>}
            {threadId && !historyLoading && !historyError && checkpoints.length === 0 && <p className="text-sm text-muted-foreground">此会话没有可读取的 checkpoint。</p>}
            {stateLoading && <p role="status">正在读取快照…</p>}
            {stateError && <p role="alert">{stateError}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {(snapshot?.values.messages ?? []).map((value, index) => {
                const message = historyMessage(value);
                if (!message) return null;
                return <article key={index} className="border-b py-4">
                  <h3 className="mb-2 text-xs text-muted-foreground">{message.role}</h3>
                  <MarkdownContent content={message.text} />
                  {message.calls != null && <details className="mt-2 text-xs"><summary>工具调用</summary><pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(message.calls, null, 2)}</pre></details>}
                </article>;
              })}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
