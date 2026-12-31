"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { SidebarBody } from "../MarkdownSidebar";
import { FileOriginContext } from "@/app/hooks/useMarkdownSidebar";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useReducedMotion } from "framer-motion";
import { ArrowUp, Check, ChevronRight, Ellipsis, ExternalLink, MessageSquare, Paperclip, Pencil, RotateCcw, Send, XCircle } from "@/components/kubai-icons";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import { dispatchNames, isTaskClosed, TaskApiError, taskPriorities, taskStatuses, type TaskArtifactInput, type TaskClient, type TaskConversation, type TaskResponse, type TaskStatus, type TaskUpdate, type WorkspaceTask } from "@/lib/tasks";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";
import { stripSwarmPrefix } from "@/lib/taskLink";
import { actorName, ArtifactFields, ArtifactList, CollapsibleTaskMarkdown, PriorityMark, priorityNames, relativeTime, ResultCard, StatusMark, statusNames, SwarmBranches, TaskMarkdown } from "./TaskElements";
import type { TaskAction } from "./TaskDialogs";

const activityNames: Record<string, string> = { created: "创建了任务", updated: "更新了任务", dispatched: "派发了任务", dispatch_updated: "更新了派发状态", completed: "提交了交付结果", canceled: "取消了任务", reopened: "重开了任务" };
const fieldNames: Record<string, string> = { title: "标题", description: "描述", priority: "优先级", status: "状态" };
const panelId = "task-detail-drawer";
type EditField = "title" | "description";
type TaskEditor = { title: string; description: string; revision: number; base: Record<EditField, string>; remote: Partial<Record<EditField, string>> };
const editFields: EditField[] = ["title", "description"];

function editorFor(task: WorkspaceTask): TaskEditor {
  return { title: task.title, description: task.description, revision: task.revision, base: { title: task.title, description: task.description }, remote: {} };
}

function TaskDescription({ task }: { task: WorkspaceTask }) {
  const { swarm, description } = task;
  // Keep the generated agent brief accessible without repeating its internal
  // heading and project instructions. Custom descriptions render unchanged.
  if (swarm?.role === "branch" && description.startsWith(`# 并行研究集群 ${swarm.code} — 分支 `)) {
    const focus = /^\*\*探索角度\*\*：(.+)$/m.exec(description)?.[1];
    return <>
      {focus && <CollapsibleTaskMarkdown content={focus} maxHeight={96} />}
      <details className="task-branch-brief">
        <summary>完整任务说明</summary>
        <TaskMarkdown content={description} />
      </details>
    </>;
  }
  return <CollapsibleTaskMarkdown content={description} maxHeight={220} />;
}

function rebaseEditor(editor: TaskEditor, fresh: WorkspaceTask): TaskEditor {
  const next: TaskEditor = { ...editor, revision: fresh.revision, base: { title: fresh.title, description: fresh.description }, remote: {} };
  for (const field of editFields) {
    if (fresh[field] === editor.base[field]) continue;
    if (editor[field] === editor.base[field]) next[field] = fresh[field];
    else if (editor[field] !== fresh[field]) next.remote[field] = fresh[field];
  }
  return next;
}
type TimelineFilter = "all" | "comments" | "agents";

export function TaskPanel({ open, label, code, status, size, onClose, children }: {
  open: boolean; label: string; code?: string; status?: TaskStatus; size?: SidebarSize; onClose: () => void; children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const slideDuration = reduceMotion ? 0 : 240;
  const [shown, setShown] = useState(false);
  const [keepContent, setKeepContent] = useState(open);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (open) {
      setKeepContent(true);
      const frame = window.requestAnimationFrame(() => setShown(true));
      return () => window.cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = window.setTimeout(() => setKeepContent(false), slideDuration);
    return () => window.clearTimeout(timer);
  }, [open, slideDuration]);

  const style = {
    "--workspace-drawer-width": size ? `${size.width}px` : undefined,
    transitionDuration: dragging ? "0ms" : `${slideDuration}ms`,
  } as CSSProperties;

  return <aside className="chat-workspace-dock task-detail-dock" data-open={shown} data-overlay={!size} style={style} aria-label={label} hidden={!keepContent}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || !open || !event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      onClose();
    }}>
    {shown && size && <SidebarResizeHandle side="right" label="调整任务详情宽度" controls={panelId} size={size} onDraggingChange={setDragging} />}
    <div id={panelId} className="chat-workspace-drawer task-detail-drawer" inert={!open} aria-hidden={!open}>
      <SidebarBody>
      <div className="task-panel-bar">
        <div className="task-panel-tab">{status && <StatusMark status={status} />}<span>{code ?? "任务"}</span></div>
        <button type="button" onClick={onClose} aria-label="收起任务详情" title="收起任务详情" className="task-icon-button"><ChevronRight size={16} /></button>
      </div>
      {keepContent && children}
      </SidebarBody>
    </div>
  </aside>;
}

export function TaskDetail({ data, loading, error, client, conversations, claimFocus, onAction, onStatus, onSaved, onRefresh, onOpenThread, onSelectTask }: {
  data: TaskDetailData | null; loading: boolean; error: string; client: TaskClient; conversations: TaskConversation[];
  claimFocus: () => boolean; onAction: (action: TaskAction, task: WorkspaceTask) => void;
  onStatus: (task: WorkspaceTask, status: TaskStatus) => void; onSaved: (response: TaskResponse) => void;
  onRefresh: () => void; onOpenThread: (id: string) => void; onSelectTask?: (id: string) => void;
}) {
  const [editor, setEditor] = useState<TaskEditor | null>(null);
  const [comment, setComment] = useState("");
  const [artifacts, setArtifacts] = useState<TaskArtifactInput[]>([]);
  const [busy, setBusy] = useState(false);
  const [mutationError, setMutationError] = useState("");
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const postedComment = useRef<string | null>(null);
  const focused = useRef(false);
  const task = data?.task;

  useEffect(() => {
    const title = titleRef.current;
    if (!task || !title || focused.current) return;
    let frame: number;
    function focusTitle() {
      if (!title || title.closest("[aria-hidden=true]")) return;
      if (window.getComputedStyle(title).visibility !== "visible" || !title.getClientRects().length) {
        frame = window.requestAnimationFrame(focusTitle);
        return;
      }
      if (!claimFocus()) return;
      title.focus({ preventScroll: true });
      focused.current = document.activeElement === title;
    }
    frame = window.requestAnimationFrame(focusTitle);
    return () => window.cancelAnimationFrame(frame);
  }, [task, claimFocus]);

  async function mutate<T extends TaskResponse>(operation: () => Promise<T>, after?: (response: T) => void) {
    if (busy) return;
    setBusy(true);
    setMutationError("");
    try { const response = await operation(); onSaved(response); after?.(response); }
    catch (cause) {
      if (cause instanceof TaskApiError && cause.code === "revision_conflict") {
        onRefresh();
        setMutationError("任务已被更新，已请求刷新。请检查最新内容后重新提交。");
        if (task && editor) {
          try {
            const fresh = await client.get(task.id);
            const rebased = rebaseEditor(editor, fresh.task);
            setEditor(rebased);
            setMutationError(Object.keys(rebased.remote).length ? "其他人同时修改了标题或描述，最新内容显示在输入框下方。请合并后再保存，保存将以你的版本为准。" : "任务已被更新，已合并最新内容。请检查后重新保存。");
          }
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
    if (!task || !editor?.title.trim()) return;
    const changes = Object.fromEntries(editFields.filter(field => editor[field] !== editor.base[field]).map(field => [field, editor[field]]));
    if (!Object.keys(changes).length) { setEditor(null); return; }
    void mutate(() => client.update(task.id, { expected_revision: editor.revision, ...changes }), () => setEditor(null));
  }

  function submitComment(event?: FormEvent) {
    event?.preventDefault();
    if (!task || (!comment.trim() && !artifacts.length)) return;
    void mutate(() => client.comment(task.id, { body: comment, artifacts }), response => {
      postedComment.current = response.comment.id;
      setComment("");
      setArtifacts([]);
    });
  }

  if (!task) return <div className="task-panel-body"><div className="task-panel-scroll"><div className="task-empty" role="status">{loading ? <><div className="task-loading-mark" />正在加载任务…</> : <>{error || "无法加载任务"}<button type="button" className="task-button" onClick={onRefresh}>重新加载</button></>}</div></div></div>;

  const conversation = conversations.find(item => item.thread_id === task.assigned_thread_id);
  const conversationTitle = stripSwarmPrefix(conversation?.title ?? "研究会话");
  const dispatch = task.latest_dispatch;
  const dispatchBlocked = dispatch && ["pending", "starting", "running", "unknown"].includes(dispatch.state);
  const closed = isTaskClosed(task.status);
  const finishedAssignment = closed && dispatch?.state === "finished" && !dispatch.error
    && dispatch.thread_id === task.assigned_thread_id;
  const activity = data.activity.filter(item => {
    if (item.type === "commented") return false;
    if (!finishedAssignment || item.type !== "dispatch_updated" || item.actor.kind !== "system") return true;
    // Keep earlier attempts and failures visible even after a successful retry.
    if (item.data.dispatch_id && item.data.dispatch_id !== dispatch.id) return true;
    return !["pending", "starting", "running", "finished"].includes(String(item.data.state));
  });
  const allItems = [
    ...data.comments.map(item => ({ id: item.id, date: item.created_at, author: item.author, comment: item, activity: null })),
    ...activity.map(item => ({ id: `activity-${item.seq}`, date: item.created_at, author: item.actor, comment: null, activity: item })),
  ].sort((left, right) => left.date.localeCompare(right.date));
  const timeline = allItems.filter(item => filter === "all" || (filter === "comments" ? item.comment : ["agent", "bot", "research"].includes(item.author.kind)));
  const history = data.results.filter(result => result.id !== task.result?.id);

  return <FileOriginContext.Provider value={{ threadId: task.assigned_thread_id, readOnly: true }}>
  <div className="task-panel-body">
    <div className="task-panel-scroll">
      {!editor && <h2 ref={titleRef} tabIndex={-1} className="task-detail-title">{stripSwarmPrefix(task.title)}</h2>}
      <div className="task-panel-toolbar">
        {!editor && <p><span>{task.code}</span><time dateTime={task.created_at} title={new Date(task.created_at).toLocaleString("zh-CN")}>{relativeTime(task.created_at)}</time></p>}
        {closed ? <button className="task-pill" disabled={busy} type="button" onClick={() => void mutate(() => client.reopen(task.id, { expected_revision: task.revision }))}><RotateCcw size={14} />重开任务</button> : <>
          <button className="task-pill" disabled={busy || Boolean(dispatchBlocked)} type="button" onClick={() => onAction("dispatch", task)}><Send size={14} />{dispatch?.state === "interrupted" ? "重新派发" : "派发给会话"}</button>
          <button className="task-pill task-pill-primary" disabled={busy} type="button" onClick={() => onAction("complete", task)}><Check size={14} />完成任务</button>
        </>}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild><button type="button" className="task-icon-button" aria-label="更多任务操作" disabled={busy}><Ellipsis size={16} /></button></DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} className="task-menu">
            <DropdownMenu.Item className="task-menu-item" onSelect={() => setEditor(editorFor(task))}><Pencil size={14} />编辑标题与描述</DropdownMenu.Item>
            {!closed && <DropdownMenu.Item className="task-menu-item" data-danger onSelect={() => onAction("cancel", task)}><XCircle size={14} />取消任务</DropdownMenu.Item>}
          </DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {editor && <form className="task-form task-inline-editor" onSubmit={saveEdit}>
        <label htmlFor="task-edit-title">标题</label><input id="task-edit-title" autoFocus required maxLength={240} value={editor.title} onChange={event => setEditor({ ...editor, title: event.target.value })} />
        {editor.remote.title !== undefined && <p className="task-hint task-remote-value">最新标题：{editor.remote.title}</p>}
        <label htmlFor="task-edit-description">描述</label><textarea id="task-edit-description" rows={6} maxLength={100000} value={editor.description} onChange={event => setEditor({ ...editor, description: event.target.value })} />
        {editor.remote.description !== undefined && <div className="task-hint task-remote-value"><p>最新描述：</p><pre>{editor.remote.description || "（空）"}</pre></div>}
        <div className="task-dialog-actions"><button type="button" className="task-button" disabled={busy} onClick={() => setEditor(null)}>放弃编辑</button><button type="submit" className="task-button task-button-primary" disabled={busy || !editor.title.trim()}>保存修改</button></div>
      </form>}

      {mutationError && <p role="alert" className="task-error task-panel-alert">{mutationError}</p>}

      <div className="task-pill-row">
        <label className="task-pill task-pill-select"><StatusMark status={task.status} /><span>{statusNames[task.status]}</span>
          <select aria-label="任务状态" value={task.status} disabled={busy || closed} onChange={event => onStatus(task, event.target.value as TaskStatus)}>{taskStatuses.map(status => <option key={status} value={status}>{statusNames[status]}</option>)}</select>
        </label>
        <label className="task-pill task-pill-select"><PriorityMark priority={task.priority} /><span>{priorityNames[task.priority]}</span>
          <select aria-label="任务优先级" value={task.priority} disabled={busy} onChange={event => updateProperty({ priority: event.target.value as WorkspaceTask["priority"] })}>{taskPriorities.map(priority => <option key={priority} value={priority}>{priorityNames[priority]}</option>)}</select>
        </label>
        {task.assigned_thread_id
          ? <button
              type="button"
              className="task-pill"
              aria-label={`指派会话 ${conversationTitle}`}
              title={finishedAssignment && dispatch.model ? `打开研究会话 · 指定模型：${dispatch.model}` : "打开研究会话"}
              onClick={() => onOpenThread(task.assigned_thread_id!)}
            ><MessageSquare size={14} /><span>{conversationTitle}</span><ExternalLink size={12} /></button>
          : <button type="button" className="task-pill task-pill-muted" disabled={closed || busy} onClick={() => onAction("dispatch", task)}><MessageSquare size={14} /><span>未指派</span></button>}
      </div>

      {!editor && <div className="task-description">{task.description ? <TaskDescription task={task} /> : <button type="button" className="task-text-button" onClick={() => setEditor(editorFor(task))}>添加描述…</button>}</div>}

      {task.swarm?.role === "parent" && <section className="task-swarm-section" aria-label="并行研究集群">
        <header>
          <h3>{task.swarm.code} · 并行研究集群</h3>
          <span>{task.swarm.progress.settled}/{task.swarm.progress.total} 收敛 · 文献 {task.swarm.paper_count}</span>
        </header>
        {task.swarm.synthesis?.recommended_branch && task.swarm.synthesis.recommended_branch !== "none" && <p>推荐分支：<strong>{task.swarm.synthesis.recommended_branch}</strong></p>}
        <SwarmBranches branches={task.swarm.branches} comparisons={task.swarm.synthesis?.comparison_table} onSelectTask={onSelectTask} />
        {task.swarm.papers && task.swarm.papers.length > 0 && <details><summary>检索文献依据 · {task.swarm.papers.length}</summary>
          <ul>{task.swarm.papers.map(paper => (
            <li key={paper.id}><strong>[{paper.id}]</strong> {paper.url ? <a href={paper.url} target="_blank" rel="noreferrer">{paper.title}</a> : paper.title} {paper.year ? `(${paper.year})` : ""}</li>
          ))}</ul>
        </details>}
        {task.swarm.deferred_ideas && task.swarm.deferred_ideas.length > 0 && <details><summary>暂缓方向（超边界） · {task.swarm.deferred_ideas.length}</summary>
          <ul>{task.swarm.deferred_ideas.map((idea, idx) => (
            <li key={idx}><strong>{idea.title}</strong>：{idea.reason}</li>
          ))}</ul>
        </details>}
      </section>}

      {task.swarm?.role === "branch" && <section className="task-swarm-section" aria-label="所属研究集群">
        <header>
          <h3>{task.swarm.code}</h3>
          {task.swarm.parent_task_id && onSelectTask && <button type="button" className="task-text-button" onClick={() => onSelectTask(task.swarm!.parent_task_id!)}>← 返回父任务 {task.swarm.parent_task_code ?? ""}</button>}
        </header>
        {task.swarm.siblings?.length ? <><p>同组分支</p><SwarmBranches branches={task.swarm.siblings} onSelectTask={onSelectTask} hideKeys /></> : null}
      </section>}

      {dispatch && !finishedAssignment && <section className="task-dispatch-state" data-state={dispatch.state} aria-label="派发状态"><div><span className="task-dispatch-dot" /><strong>{dispatchNames[dispatch.state]}</strong><button type="button" className="task-text-button" onClick={() => onOpenThread(dispatch.thread_id)}>查看会话<ExternalLink size={12} /></button></div>
        {dispatch.model && <p className="[overflow-wrap:anywhere]">指定模型：{dispatch.model}</p>}
        {dispatch.error && <p role="alert">{dispatch.error.message}</p>}
        {dispatch.state === "unknown" && <p>请先检查会话。确认后可取消并重开任务，再决定是否派发。</p>}
        {dispatch.state === "finished" && !closed && <p>会话运行已结束，任务等待提交交付结果。</p>}
        {dispatch.state === "interrupted" && !closed && <p>任务未取消。确认原会话已停止后，可重新派发到原会话或新会话。</p>}
        {closed && !task.active_dispatch_id && ["pending", "starting", "running"].includes(dispatch.state) && <p>任务已结束，本次派发不再写入任务；会话仍可继续运行。</p>}
      </section>}
      {task.cancellation_reason && <section className="task-cancellation"><h3>取消原因</h3><TaskMarkdown content={task.cancellation_reason} /></section>}

      <section className="task-timeline" aria-label="评论与活动">
        <div className="task-timeline-header"><h3>活动</h3>
          <div className="task-segmented" role="group" aria-label="筛选活动">{([["all", "全部"], ["comments", "评论"], ["agents", "Agent"]] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>)}</div>
        </div>
        {timeline.map(item => item.comment ? <article key={item.id} className="task-comment" ref={node => {
          if (node && postedComment.current === item.id) {
            postedComment.current = null;
            node.scrollIntoView({ block: "end" });
          }
        }}>
          <div className="task-timeline-heading"><span className="task-author-avatar" data-actor={item.author.kind}>{item.author.kind === "bot" ? <Image src="/jw-logo.jpg" alt="" width={20} height={20} /> : item.author.kind === "agent" ? "AI" : item.author.kind === "user" ? "你" : "·"}</span><strong>{actorName(item.author)}</strong><time dateTime={item.date} title={new Date(item.date).toLocaleString("zh-CN")}>{relativeTime(item.date)}</time></div>
          <div className="task-comment-body">{item.comment.body && <CollapsibleTaskMarkdown content={item.comment.body} maxHeight={280} />}<ArtifactList artifacts={item.comment.artifacts} client={client} /></div>
        </article> : <div key={item.id} className="task-activity">
          <span className="task-activity-dot" data-actor={item.author.kind} /><strong>{actorName(item.author)}</strong>
          <span>{activityNames[item.activity!.type] ?? item.activity!.type}{Array.isArray(item.activity!.data.changed_fields) ? ` · ${item.activity!.data.changed_fields.map(field => fieldNames[String(field)] ?? String(field)).join("、")}` : ""}{typeof item.activity!.data.state === "string" ? ` · ${dispatchNames[item.activity!.data.state as keyof typeof dispatchNames] ?? item.activity!.data.state}` : ""}</span>
          <time dateTime={item.date} title={new Date(item.date).toLocaleString("zh-CN")}>{relativeTime(item.date)}</time>
        </div>)}
        {!timeline.length && <p className="task-hint">暂无{filter === "comments" ? "评论" : filter === "agents" ? " Agent 活动" : "活动"}。</p>}
        {history.length > 0 && <details className="task-history"><summary>历史交付结果 · {history.length}</summary>{history.map(result => <ResultCard key={result.id} result={result} client={client} historical />)}</details>}
        {task.result && <ResultCard result={task.result} client={client} />}
      </section>
    </div>

    <form className="task-composer" onSubmit={submitComment}>
      <label className="sr-only" htmlFor="task-comment-body">添加评论</label>
      <textarea id="task-comment-body" rows={2} maxLength={100000} placeholder="添加评论… 支持 Markdown" value={comment} onChange={event => setComment(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submitComment(); } }} />
      {artifacts.length > 0 && <div className="task-composer-artifacts"><ArtifactFields value={artifacts} onChange={setArtifacts} conversations={conversations} defaultThread={task.assigned_thread_id} showAdd={false} /></div>}
      <div className="task-composer-actions">
        <button type="button" className="task-icon-button" aria-label="附加会话文件" title="附加会话文件" disabled={artifacts.length >= 50} onClick={() => setArtifacts([...artifacts, { thread_id: task.assigned_thread_id ?? "", path: "" }])}><Paperclip size={16} /></button>
        <button type="submit" className="task-send-button" aria-label="发表评论" title="发表评论 (⌘/Ctrl + Enter)" disabled={busy || (!comment.trim() && !artifacts.length)}><ArrowUp size={16} /></button>
      </div>
    </form>
  </div></FileOriginContext.Provider>;
}
