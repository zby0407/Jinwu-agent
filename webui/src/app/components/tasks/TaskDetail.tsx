"use client";

import { useState, type FormEvent } from "react";
import { Check, ExternalLink, MessageSquare, Pencil, RotateCcw, Send } from "@/components/kubai-icons";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isTaskClosed, TaskApiError, taskPriorities, taskStatuses, type TaskArtifactInput, type TaskClient, type TaskConversation, type TaskResponse, type TaskStatus, type TaskUpdate, type WorkspaceTask } from "@/lib/tasks";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";
import { actorName, ArtifactFields, ArtifactList, priorityNames, ResultCard, StatusMark, statusNames, TaskMarkdown, TaskTime } from "./TaskElements";
import type { TaskAction } from "./TaskDialogs";

const dispatchNames = { pending: "等待派发", starting: "正在启动会话", running: "会话运行中", finished: "会话已结束", failed: "派发失败", unknown: "启动状态未知", superseded: "派发已失效" };
const activityNames: Record<string, string> = { created: "创建了任务", updated: "更新了任务", dispatched: "派发了任务", dispatch_updated: "更新了派发状态", completed: "提交了交付结果", canceled: "取消了任务", reopened: "重开了任务" };
const fieldNames: Record<string, string> = { title: "标题", description: "描述", priority: "优先级", status: "状态" };

export function TaskDetail({ data, loading, error, client, conversations, onClose, onAction, onStatus, onSaved, onRefresh, onOpenThread }: {
  data: TaskDetailData | null; loading: boolean; error: string; client: TaskClient; conversations: TaskConversation[];
  onClose: () => void; onAction: (action: TaskAction, task: WorkspaceTask) => void;
  onStatus: (task: WorkspaceTask, status: TaskStatus) => void; onSaved: (response: TaskResponse) => void;
  onRefresh: () => void; onOpenThread: (id: string) => void;
}) {
  const [returnFocus] = useState(() => document.activeElement as HTMLElement | null);
  const [editor, setEditor] = useState<{ title: string; description: string; revision: number } | null>(null);
  const [comment, setComment] = useState("");
  const [artifacts, setArtifacts] = useState<TaskArtifactInput[]>([]);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState("");
  const task = data?.task;

  async function mutate(operation: () => Promise<TaskResponse>, after?: () => void) {
    if (busy) return;
    setBusy(true);
    setMutationError("");
    try { onSaved(await operation()); after?.(); }
    catch (cause) {
      if (cause instanceof TaskApiError && cause.code === "revision_conflict") {
        onRefresh();
        setMutationError("任务已被更新，已请求刷新。请检查最新内容后重新提交。");
        if (task && editor) {
          try { const fresh = await client.get(task.id); setEditor({ ...editor, revision: fresh.task.revision }); }
          catch { setMutationError("任务已更新，但无法刷新最新内容。请重新打开任务后重试。"); }
        }
      } else setMutationError(cause instanceof Error ? cause.message : "操作失败，请重试");
    } finally { setBusy(false); }
  }

  function updateProperty(update: Omit<TaskUpdate, "expected_revision">) {
    if (task) void mutate(() => client.update(task.id, { expected_revision: task.revision, ...update }));
  }

  function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (task && editor?.title.trim()) void mutate(() => client.update(task.id, { expected_revision: editor.revision, title: editor.title, description: editor.description }), () => setEditor(null));
  }

  function submitComment(event: FormEvent) {
    event.preventDefault();
    if (task && (comment.trim() || artifacts.length)) void mutate(() => client.comment(task.id, { body: comment, artifacts }), () => { setComment(""); setArtifacts([]); });
  }

  const timeline = data ? [
    ...data.comments.map(item => ({ id: item.id, date: item.created_at, author: item.author, comment: item, activity: null })),
    ...data.activity.filter(item => item.type !== "commented").map(item => ({ id: `activity-${item.seq}`, date: item.created_at, author: item.actor, comment: null, activity: item })),
  ].sort((left, right) => left.date.localeCompare(right.date)) : [];
  const conversation = conversations.find(item => item.thread_id === task?.assigned_thread_id);
  const dispatch = task?.latest_dispatch;
  const dispatchBlocked = dispatch && ["pending", "starting", "running", "unknown"].includes(dispatch.state);

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="task-detail-dialog" aria-describedby="task-detail-description" onCloseAutoFocus={event => {
      event.preventDefault();
      if (returnFocus?.isConnected) returnFocus.focus();
      else document.querySelector<HTMLButtonElement>("[data-create-task]")?.focus();
    }}>
      <DialogDescription id="task-detail-description" className="sr-only">任务属性、派发进度、评论与交付结果</DialogDescription>
      {!task ? <><DialogTitle>任务详情</DialogTitle><p role="status">{loading ? "正在加载任务…" : error || "无法加载任务"}</p><button type="button" className="task-button" onClick={onRefresh}>重新加载</button></> : <>
        <header className="task-detail-header"><span className="task-code">{task.code}</span><StatusMark status={task.status} /><span>{statusNames[task.status]}</span></header>
        {editor ? <form className="task-form task-inline-editor" onSubmit={saveEdit}>
          <DialogTitle className="sr-only">{task.title}</DialogTitle>
          <label htmlFor="task-edit-title">标题</label><input id="task-edit-title" autoFocus required maxLength={240} value={editor.title} onChange={event => setEditor({ ...editor, title: event.target.value })} />
          <label htmlFor="task-edit-description">描述</label><textarea id="task-edit-description" rows={6} maxLength={100000} value={editor.description} onChange={event => setEditor({ ...editor, description: event.target.value })} />
          <div className="task-dialog-actions"><button type="button" className="task-button" disabled={busy} onClick={() => setEditor(null)}>放弃编辑</button><button type="submit" className="task-button task-button-primary" disabled={busy || !editor.title.trim()}>保存修改</button></div>
        </form> : <div className="task-detail-title-row"><DialogTitle className="task-detail-title">{task.title}</DialogTitle><button type="button" className="task-icon-button" aria-label="编辑标题与描述" disabled={busy} onClick={() => setEditor({ title: task.title, description: task.description, revision: task.revision })}><Pencil size={16} /></button></div>}
        <div className="task-properties">
          <label>状态<select aria-label="任务状态" value={task.status} disabled={busy || isTaskClosed(task.status)} onChange={event => onStatus(task, event.target.value as TaskStatus)}>{taskStatuses.map(status => <option key={status} value={status}>{statusNames[status]}</option>)}</select></label>
          <label>优先级<select aria-label="任务优先级" value={task.priority} disabled={busy} onChange={event => updateProperty({ priority: event.target.value as WorkspaceTask["priority"] })}>{taskPriorities.map(priority => <option key={priority} value={priority}>{priorityNames[priority]}</option>)}</select></label>
          <div className="task-assignment"><span>指派会话</span>{task.assigned_thread_id ? <button type="button" onClick={() => onOpenThread(task.assigned_thread_id!)} title={task.assigned_thread_id}><MessageSquare size={14} /><span>{conversation?.title ?? "打开研究会话"}</span><ExternalLink size={12} /></button> : <span className="task-unassigned">未指派</span>}</div>
        </div>
        {!editor && <div className="task-description">{task.description ? <TaskMarkdown content={task.description} /> : <button type="button" className="task-text-button" onClick={() => setEditor({ title: task.title, description: "", revision: task.revision })}>添加描述…</button>}</div>}
        {dispatch && <section className="task-dispatch-state" data-state={dispatch.state} aria-label="派发状态"><div><span className="task-dispatch-dot" /><strong>{dispatchNames[dispatch.state]}</strong><button type="button" className="task-text-button" onClick={() => onOpenThread(dispatch.thread_id)}>查看会话<ExternalLink size={12} /></button></div>
          {dispatch.error && <p role="alert">{dispatch.error.message}</p>}
          {dispatch.state === "unknown" && <p>请先检查会话。确认后可取消并重开任务，再决定是否派发。</p>}
          {dispatch.state === "finished" && !isTaskClosed(task.status) && <p>会话运行已结束，任务等待提交交付结果。</p>}
          {isTaskClosed(task.status) && !task.active_dispatch_id && ["pending", "starting", "running"].includes(dispatch.state) && <p>任务已结束，本次派发不再写入任务；会话仍可继续运行。</p>}
        </section>}
        {task.result && <ResultCard result={task.result} client={client} />}
        {task.cancellation_reason && <section className="task-cancellation"><h3>取消原因</h3><TaskMarkdown content={task.cancellation_reason} /></section>}
        <div className="task-detail-actions">{isTaskClosed(task.status) ? <button className="task-button" disabled={busy} type="button" onClick={() => void mutate(() => client.reopen(task.id, { expected_revision: task.revision }))}><RotateCcw size={14} />重开任务</button> : <>
          <button className="task-button task-button-primary" disabled={busy || Boolean(dispatchBlocked)} type="button" onClick={() => onAction("dispatch", task)}><Send size={14} />派发给会话</button>
          <button className="task-button" disabled={busy} type="button" onClick={() => onAction("complete", task)}><Check size={14} />完成任务</button>
          <button className="task-text-button" disabled={busy} type="button" onClick={() => onAction("cancel", task)}>取消任务</button>
        </>}</div>
        {mutationError && <p role="alert" className="task-error">{mutationError}</p>}
        {data.results.some(result => result.id !== task.result?.id) && <details className="task-history"><summary>历史交付结果 · {data.results.filter(result => result.id !== task.result?.id).length}</summary>{data.results.filter(result => result.id !== task.result?.id).map(result => <ResultCard key={result.id} result={result} client={client} historical />)}</details>}
        <section className="task-timeline" aria-label="评论与活动"><h3>活动与评论 <span>{task.comment_count}</span></h3>
          {timeline.map(item => <article key={item.id} className={item.comment ? "task-comment" : "task-activity"}>
            <span className="task-author-avatar" data-actor={item.author.kind}>{item.author.kind === "agent" ? "AI" : item.author.kind === "user" ? "你" : "·"}</span>
            <div className="min-w-0 flex-1"><div className="task-timeline-heading"><strong>{actorName(item.author)}</strong>{item.activity && <span>{activityNames[item.activity.type] ?? item.activity.type}{Array.isArray(item.activity.data.changed_fields) ? ` · ${item.activity.data.changed_fields.map(field => fieldNames[String(field)] ?? String(field)).join("、")}` : ""}{typeof item.activity.data.state === "string" ? ` · ${dispatchNames[item.activity.data.state as keyof typeof dispatchNames] ?? item.activity.data.state}` : ""}</span>}<TaskTime value={item.date} /></div>
              {item.comment && <div className="task-comment-body">{item.comment.body && <TaskMarkdown content={item.comment.body} />}<ArtifactList artifacts={item.comment.artifacts} client={client} /></div>}
            </div>
          </article>)}
          <form className="task-form task-comment-form" onSubmit={submitComment}>
            <label className="sr-only" htmlFor="task-comment-body">添加评论</label><textarea id="task-comment-body" rows={3} maxLength={100000} placeholder="添加评论… 支持 Markdown" value={comment} onChange={event => setComment(event.target.value)} />
            <ArtifactFields value={artifacts} onChange={setArtifacts} conversations={conversations} defaultThread={task.assigned_thread_id} />
            <div className="task-dialog-actions"><button className="task-button" type="submit" disabled={busy || (!comment.trim() && !artifacts.length)}>{busy ? "提交中…" : "发表评论"}</button></div>
          </form>
        </section>
      </>}
    </DialogContent>
  </Dialog>;
}
