"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown } from "@/components/kubai-icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TaskApiError, taskPriorities, taskStatuses, type DispatchModel, type TaskArtifactInput, type TaskClient, type TaskConversation, type TaskDraft, type TaskResponse, type WorkspaceTask } from "@/lib/tasks";
import { ModelPickerDialog } from "../ModelPickerDialog";
import { ArtifactFields, priorityNames, statusNames } from "./TaskElements";

function TaskModal({ title, description, busy, onClose, children }: { title: string; description: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const [returnFocus] = useState(() => document.activeElement as HTMLElement | null);
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="task-dialog sm:max-w-xl" onCloseAutoFocus={event => { event.preventDefault(); if (returnFocus?.isConnected) returnFocus.focus(); }}>
      <DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription>
      {children}
    </DialogContent>
  </Dialog>;
}

export function CreateTaskDialog({ client, onSaved, onClose }: { client: TaskClient; onSaved: (response: TaskResponse) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<TaskDraft>({ title: "", description: "", status: "todo", priority: "normal" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !draft.title.trim()) return;
    setBusy(true);
    setError("");
    try { onSaved(await client.create(draft)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "创建失败，请重试"); }
    finally { setBusy(false); }
  }
  return <TaskModal title="新建任务" description="记录研究目标，派发给会话后在任务中接收进度与交付结果。" busy={busy} onClose={onClose}>
    <form className="task-form" onSubmit={submit}>
      <label>标题<input autoFocus required maxLength={240} placeholder="需要完成什么？" value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <label>描述<textarea maxLength={100000} rows={5} placeholder="补充背景、验收要求… 支持 Markdown" value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
      <div className="task-form-columns">
        <label>状态<select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as TaskDraft["status"] })}>{taskStatuses.slice(0, 4).map(status => <option key={status} value={status}>{statusNames[status]}</option>)}</select></label>
        <label>优先级<select value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value as TaskDraft["priority"] })}>{taskPriorities.map(priority => <option key={priority} value={priority}>{priorityNames[priority]}</option>)}</select></label>
      </div>
      {error && <p role="alert" className="task-error">{error}</p>}
      <div className="task-dialog-actions"><button type="button" className="task-button" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="task-button task-button-primary" disabled={busy || !draft.title.trim()}>{busy ? "创建中…" : "创建任务"}</button></div>
    </form>
  </TaskModal>;
}

export type TaskAction = "complete" | "cancel" | "dispatch";

function DispatchModelPicker({ client, selected, onSelect, onClose }: {
  client: TaskClient; selected: DispatchModel | null; onSelect: (selection: DispatchModel | null) => void; onClose: () => void;
}) {
  const [models, setModels] = useState<DispatchModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    client.dispatchModels(controller.signal)
      .then(({ model_provider, models }) => setModels(models.map(model => ({ model, model_provider }))))
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "加载执行模型失败"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client]);

  return <ModelPickerDialog open dispatch models={models} activeModel={selected} defaultModel={null}
    canReset={Boolean(selected)} loading={loading} error={error}
    onOpenChange={open => { if (!open) onClose(); }}
    onSelect={async ({ model, model_provider }) => {
      if (!model_provider) return false;
      onSelect({ model, model_provider });
      return true;
    }}
    onReset={async () => { onSelect(null); return true; }} />;
}

const actionNames = { complete: "完成任务", cancel: "取消任务", dispatch: "派发任务" };
const actionDescriptions = {
  complete: "填写结论，交付结果会保存在任务卡片中。可附加已有会话中的文件。",
  cancel: "请说明取消原因，原因会保留在任务记录中。",
  dispatch: "向已有或新会话发送可见任务消息，并开始运行。",
};

export function TaskActionDialog({ action, task, client, conversations, onSaved, onRefresh, onClose }: {
  action: TaskAction; task: WorkspaceTask; client: TaskClient; conversations: TaskConversation[];
  onSaved: (response: TaskResponse) => void; onRefresh: () => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [target, setTarget] = useState(() => {
    const previous = task.latest_dispatch;
    return previous?.state === "interrupted" && conversations.some(thread => thread.thread_id === previous.thread_id && thread.dispatchable)
      ? previous.thread_id : "new";
  });
  const [model, setModel] = useState<DispatchModel | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [artifacts, setArtifacts] = useState<TaskArtifactInput[]>([]);
  const [revision, setRevision] = useState(task.revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (action !== "dispatch" && !text.trim())) return;
    setBusy(true);
    setError("");
    try {
      let response: TaskResponse;
      if (action === "complete") response = await client.complete(task.id, { expected_revision: revision, conclusion: text, artifacts });
      else if (action === "cancel") response = await client.cancel(task.id, { expected_revision: revision, reason: text });
      else response = await client.dispatch(task.id, { expected_revision: revision, target: target === "new" ? { kind: "new" } : { kind: "existing", thread_id: target }, instructions: text, ...model });
      onSaved(response);
      onClose();
    } catch (cause) {
      if (cause instanceof TaskApiError && cause.code === "revision_conflict") {
        onRefresh();
        try {
          const fresh = await client.get(task.id);
          setRevision(fresh.task.revision);
          setError("任务已被更新，已刷新最新内容。请检查后重新提交。");
        } catch { setError("任务已被更新，请关闭对话框并刷新后重试。"); }
      } else setError(cause instanceof Error ? cause.message : "操作失败，请重试");
    } finally { setBusy(false); }
  }

  if (pickingModel) return <TaskModal title="选择执行模型" description="仅用于本次派发，不更改会话设置。" busy={false} onClose={() => setPickingModel(false)}>
    <DispatchModelPicker client={client} selected={model} onSelect={selection => { setModel(selection); setError(""); }} onClose={() => setPickingModel(false)} />
  </TaskModal>;
  const description = action === "cancel" && task.swarm?.role === "parent"
    ? "同时取消尚未关闭的分支任务。正在运行的会话可能继续执行。请说明取消原因。"
    : actionDescriptions[action];
  return <TaskModal title={actionNames[action]} description={`${task.code} · ${description}`} busy={busy} onClose={onClose}>
    <form className="task-form" onSubmit={submit}>
      {action === "dispatch" && <label>目标会话<select value={target} onChange={event => setTarget(event.target.value)}>
        <option value="new">新建研究会话</option>
        {conversations.map(thread => <option key={thread.thread_id} value={thread.thread_id} disabled={!thread.dispatchable}>{thread.title}{thread.dispatchable ? "" : " · 运行中"}</option>)}
      </select></label>}
      {action === "dispatch" && <div className="flex min-w-0 flex-col gap-1 text-xs text-[var(--text-secondary)]">
        <span>执行模型 · 仅本次派发</span>
        <button type="button" disabled={busy} aria-label="选择执行模型" className="flex min-w-0 items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-accent/60" onClick={() => setPickingModel(true)}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{model?.model ?? (target === "new" ? "使用默认模型" : "沿用会话模型")}</span>
          <ChevronDown size={15} className="shrink-0" />
        </button>
      </div>}
      <label>{action === "complete" ? "结论（必填）" : action === "cancel" ? "取消原因（必填）" : "补充指令"}
        <textarea autoFocus rows={5} required={action !== "dispatch"} maxLength={action === "dispatch" ? 10000 : 100000} value={text} onChange={event => setText(event.target.value)} placeholder={action === "complete" ? "完成了什么，有什么结论？" : action === "cancel" ? "为什么取消这个任务？" : "补充本次会话需要关注的内容…"} />
      </label>
      {action === "complete" && <ArtifactFields value={artifacts} onChange={setArtifacts} conversations={conversations} defaultThread={task.assigned_thread_id} />}
      {error && <p role="alert" className="task-error">{error}</p>}
      <div className="task-dialog-actions"><button type="button" className="task-button" disabled={busy} onClick={onClose}>返回</button><button type="submit" className="task-button task-button-primary" disabled={busy || (action !== "dispatch" && !text.trim())}>{busy ? "提交中…" : actionNames[action]}</button></div>
    </form>
  </TaskModal>;
}
