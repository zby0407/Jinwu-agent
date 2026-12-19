"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryState } from "nuqs";
import { ArrowLeft, ChevronDown, ChevronRight, ClipboardList, Layers as Columns, ListTodo, MessageSquare, Plus, RefreshCw, Search } from "@/components/kubai-icons";
import type { DeploymentConfig } from "@/lib/config";
import { createTaskClient, dispatchNames, isTaskClosed, taskPriorities, taskStatuses, type TaskFilters, type TaskResponse, type TaskStatus, type WorkspaceTask } from "@/lib/tasks";
import { useWorkspaceTasks } from "@/app/hooks/useWorkspaceTasks";
import { ChatSurface } from "@/app/components/ChatDotBackground";
import type { SidebarSize } from "@/app/components/SidebarResizeHandle";
import { CreateTaskDialog, TaskActionDialog, type TaskAction } from "./TaskDialogs";
import { TaskDetail, TaskPanel } from "./TaskDetail";
import { PriorityMark, priorityNames, StatusMark, statusNames, TaskTime } from "./TaskElements";
import "./tasks.css";

export const taskPanelSlotId = "task-detail-slot";

export function TaskWorkspace({ config, panelSize, onOpenThread, onBack }: { config: DeploymentConfig; panelSize?: SidebarSize; onOpenThread: (id: string) => void; onBack: () => void }) {
  const client = useMemo(() => createTaskClient(config), [config]);
  const [selectedId, setSelectedId] = useQueryState("taskId");
  const [view, setView] = useState<"list" | "kanban">("list");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TaskFilters>({});
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<{ kind: TaskAction; task: WorkspaceTask } | null>(null);
  const [mutationError, setMutationError] = useState("");
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<TaskStatus | null>(null);
  const [collapsedSwarms, setCollapsedSwarms] = useState<Set<string>>(() => new Set());
  const workspace = useWorkspaceTasks(client, filters, selectedId);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const focusPanel = useRef(false);
  const claimPanelFocus = useCallback(() => { const claim = focusPanel.current; focusPanel.current = false; return claim; }, []);
  const openTask = (id: string) => { focusPanel.current = true; void setSelectedId(id); };
  useEffect(() => setPanelSlot(document.getElementById(taskPanelSlotId)), []);

  useEffect(() => {
    try { if (localStorage.getItem("jw-tasks-view") === "kanban") setView("kanban"); } catch { setView("list"); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters(current => ({ ...current, q: search.trim() })), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  function closeDetail() {
    const id = selectedId;
    focusPanel.current = false;
    void setSelectedId(null);
    window.requestAnimationFrame(() => (document.querySelector<HTMLElement>(`[data-task-open="${id}"]`) ?? document.querySelector<HTMLElement>("[data-create-task]"))?.focus());
  }

  function changeView(next: "list" | "kanban") {
    setView(next);
    try { localStorage.setItem("jw-tasks-view", next); } catch { return; }
  }

  function accept(response: TaskResponse) {
    workspace.accept(response);
    setMutationError("");
  }

  async function changeStatus(task: WorkspaceTask, status: TaskStatus) {
    if (busyTask || task.status === status) return;
    setMutationError("");
    if (isTaskClosed(task.status) && isTaskClosed(status)) {
      setMutationError("请先重开任务，再修改为其他终态。");
      return;
    }
    if (status === "done" || status === "canceled") {
      setAction({ kind: status === "done" ? "complete" : "cancel", task });
      return;
    }
    setBusyTask(task.id);
    try {
      let current = task;
      if (isTaskClosed(current.status)) {
        const response = await client.reopen(task.id, { expected_revision: task.revision });
        accept(response);
        current = response.task;
      }
      if (current.status !== status) accept(await client.update(task.id, { expected_revision: current.revision, status }));
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : "更新状态失败，请重试");
      workspace.refresh();
    } finally { setBusyTask(null); }
  }

  const conversationNames = new Map(workspace.conversations.map(thread => [thread.thread_id, thread.title]));
  const tasksById = new Map(workspace.tasks.map(task => [task.id, task]));
  const childrenByParent = new Map<string, WorkspaceTask[]>();
  for (const task of workspace.tasks) {
    if (task.parent_task_id && tasksById.has(task.parent_task_id)) {
      const list = childrenByParent.get(task.parent_task_id) ?? [];
      list.push(task);
      childrenByParent.set(task.parent_task_id, list);
    }
  }
  const taskCodeOrder = (code: string) => {
    const match = code.match(/(\d+)/);
    return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
  };
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => {
      const diff = taskCodeOrder(a.code) - taskCodeOrder(b.code);
      return diff !== 0 ? diff : a.code.localeCompare(b.code);
    });
  }
  const groups = taskStatuses.filter(status => !filters.status || filters.status.split(",").includes(status));
  const anyFilter = Object.values(filters).some(Boolean);
  const error = mutationError || workspace.error;

  function toggleSwarmCollapse(parentId: string) {
    setCollapsedSwarms(current => {
      const next = new Set(current);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }

  function taskRow(task: WorkspaceTask, nested = false) {
    const children = nested ? [] : (childrenByParent.get(task.id) ?? []);
    const collapsed = collapsedSwarms.has(task.id);
    const swarmMeta = task.swarm;
    return <div key={task.id}>
      <div
        className="task-list-row"
        data-testid={`task-row-${task.code}`}
        data-nested={nested ? "true" : undefined}
        data-has-children={children.length > 0 ? "true" : undefined}
      >
        {children.length > 0 ? (
          <button
            type="button"
            className="task-swarm-chevron"
            aria-expanded={!collapsed}
            aria-label={collapsed ? `展开 ${children.length} 个子任务` : `收起 ${children.length} 个子任务`}
            title={collapsed ? `展开 ${children.length} 个分支` : "收起分支"}
            onClick={() => toggleSwarmCollapse(task.id)}
          >
            {collapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
        ) : !nested ? (
          <span className="task-swarm-chevron-spacer" aria-hidden="true" />
        ) : null}
        <button type="button" className="task-row-open" data-task-open={task.id} aria-current={selectedId === task.id ? "true" : undefined} onClick={() => openTask(task.id)} aria-label={`${task.code} ${task.title}`}>
          <PriorityMark priority={task.priority} /><span className="task-code">{task.code}</span><StatusMark status={task.status} /><span className="task-row-title">{task.title}</span>
          {swarmMeta?.role === "branch" && swarmMeta.branch_key && <span className="task-branch-tag" title={swarmMeta.branch_key}>{swarmMeta.branch_key}</span>}
          <span className="task-row-assignee">{task.assigned_thread_id && <><MessageSquare size={13} /><span>{conversationNames.get(task.assigned_thread_id) ?? "研究会话"}</span></>}</span>
          {task.comment_count > 0 && <span className="task-row-comments"><MessageSquare size={12} />{task.comment_count}</span>}<TaskTime value={task.updated_at} />
        </button>
        {children.length > 0 && (
          <button
            type="button"
            className="task-swarm-pill"
            aria-expanded={!collapsed}
            onClick={() => toggleSwarmCollapse(task.id)}
            title={collapsed ? `展开 ${children.length} 个子任务` : "收起子任务"}
          >
            <span>{swarmMeta?.code ?? "SWARM"}</span>
            <span aria-hidden="true">·</span>
            <span>{swarmMeta && swarmMeta.progress.total > 0 ? `${swarmMeta.progress.settled}/${swarmMeta.progress.total}` : children.length}</span>
            {collapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          </button>
        )}
      </div>
      {!collapsed && children.length > 0 && (
        <div className="task-children-group" role="group" aria-label={`${task.code} 子任务`}>
          {children.map(child => taskRow(child, true))}
        </div>
      )}
    </div>;
  }

  return <ChatSurface visible><main className="task-workspace" aria-label="任务管理">
    <header className="task-page-header">
      <div><button type="button" className="task-text-button task-back" onClick={onBack}><ArrowLeft size={14} />返回会话</button><div className="task-page-heading"><h1>任务</h1><span>{workspace.tasks.length}</span></div></div>
      <div className="task-header-actions"><div className="task-view-switch" role="group" aria-label="任务视图"><button type="button" aria-pressed={view === "list"} onClick={() => changeView("list")}><ListTodo size={15} /><span>列表</span></button><button type="button" aria-pressed={view === "kanban"} onClick={() => changeView("kanban")}><Columns size={15} /><span>看板</span></button></div><button type="button" data-create-task className="task-button task-button-primary" onClick={() => setCreating(true)}><Plus size={16} /><span>新建任务</span></button></div>
    </header>
    <div className="task-filterbar">
      <label className="task-search"><Search size={15} /><input type="search" aria-label="搜索任务" placeholder="搜索任务…" maxLength={240} value={search} onChange={event => setSearch(event.target.value)} /></label>
      <select aria-label="筛选状态" value={filters.status ?? ""} onChange={event => setFilters({ ...filters, status: event.target.value })}><option value="">全部状态</option>{taskStatuses.map(status => <option key={status} value={status}>{statusNames[status]}</option>)}</select>
      <select aria-label="筛选优先级" value={filters.priority ?? ""} onChange={event => setFilters({ ...filters, priority: event.target.value })}><option value="">全部优先级</option>{taskPriorities.map(priority => <option key={priority} value={priority}>{priorityNames[priority]}</option>)}</select>
      <select aria-label="筛选指派会话" value={filters.assignee_thread_id ?? ""} onChange={event => setFilters({ ...filters, assignee_thread_id: event.target.value })}><option value="">全部会话</option><option value="none">未指派</option>{workspace.conversations.map(thread => <option key={thread.thread_id} value={thread.thread_id}>{thread.title}</option>)}</select>
      {anyFilter && <button className="task-text-button" type="button" onClick={() => { setFilters({}); setSearch(""); }}>清除筛选</button>}
      <button type="button" className="task-icon-button task-refresh" aria-label="刷新任务" onClick={workspace.refresh}><RefreshCw size={15} /></button>
    </div>
    {error && <div role="alert" className="task-error task-page-error">{error}<button type="button" onClick={workspace.refresh}>重新加载</button></div>}
    <div className="task-content" aria-busy={workspace.loading}>
      {workspace.loading && !workspace.tasks.length ? <div className="task-empty" role="status"><div className="task-loading-mark" />正在加载任务…</div> : !workspace.tasks.length && view === "list" ? <div className="task-empty"><ClipboardList size={30} /><h2>{anyFilter ? "没有符合条件的任务" : "把下一步研究放进任务"}</h2><p>{anyFilter ? "调整筛选条件，查看其他任务。" : "从一个明确的目标开始，持续跟进进度和交付结果。"}</p><button className="task-button" type="button" onClick={() => anyFilter ? (setFilters({}), setSearch("")) : setCreating(true)}>{anyFilter ? "清除筛选" : "新建任务"}</button></div> : view === "list" ? <div className="task-list" aria-label="任务列表">
        {groups.map(status => {
          const tasks = workspace.tasks.filter(task => task.status === status && !(task.parent_task_id && tasksById.has(task.parent_task_id)));
          if (!tasks.length) return null;
          return <section key={status} className="task-list-group" aria-label={statusNames[status]}><h2><StatusMark status={status} />{statusNames[status]}<span>{tasks.length}</span></h2>{tasks.map(task => taskRow(task, false))}</section>;
        })}
      </div> : <div className="task-board" aria-label="任务看板">
        {taskStatuses.map(status => {
          const tasks = workspace.tasks.filter(task => task.status === status);
          return <section key={status} className="task-board-column" data-testid={`task-column-${status}`} data-drag-over={dropTarget === status} aria-label={`${statusNames[status]}列`} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropTarget(status); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropTarget(null); }} onDrop={event => {
            event.preventDefault(); setDropTarget(null);
            const task = workspace.tasks.find(item => item.id === event.dataTransfer.getData("text/plain"));
            if (task) void changeStatus(task, status);
          }}>
            <h2><StatusMark status={status} />{statusNames[status]}<span>{tasks.length}</span></h2>
            <div className="task-board-stack">{tasks.map(task => <article key={task.id} className="task-board-card" draggable={!busyTask} data-testid={`task-card-${task.code}`} onDragStart={event => { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDropTarget(null)}>
              <button type="button" className="task-card-open" data-task-open={task.id} aria-current={selectedId === task.id ? "true" : undefined} onClick={() => openTask(task.id)} aria-label={`${task.code} ${task.title}`}><span className="task-code">{task.code}{task.swarm ? ` · ${task.swarm.code}${task.swarm.role === "parent" && task.swarm.progress.total > 0 ? ` (${task.swarm.progress.settled}/${task.swarm.progress.total})` : task.swarm.branch_key ? ` · ${task.swarm.branch_key}` : ""}` : ""}</span><h3>{task.title}</h3>{task.result && <p className="task-card-result">{task.result.conclusion || `${task.result.artifacts.length} 个交付产物`}</p>}{task.latest_dispatch && !isTaskClosed(task.status) && <span className="task-card-dispatch" data-state={task.latest_dispatch.state}>{task.latest_dispatch.state === "finished" ? "等待提交结果" : dispatchNames[task.latest_dispatch.state]}</span>}</button>
              <div className="task-card-footer"><PriorityMark priority={task.priority} /><span className="task-card-assignee" title={task.assigned_thread_id ? conversationNames.get(task.assigned_thread_id) ?? task.assigned_thread_id : "未指派"}>{task.assigned_thread_id ? <><MessageSquare size={12} />{conversationNames.get(task.assigned_thread_id) ?? "研究会话"}</> : "未指派"}</span><select aria-label={`移动 ${task.code}`} value={task.status} disabled={Boolean(busyTask)} onChange={event => void changeStatus(task, event.target.value as TaskStatus)}>{taskStatuses.map(next => <option key={next} value={next}>{statusNames[next]}</option>)}</select></div>
            </article>)}{!tasks.length && <div className="task-column-empty">暂无任务</div>}</div>
          </section>;
        })}
      </div>}
    </div>
    {panelSlot && createPortal(<TaskPanel open={Boolean(selectedId)} label="任务详情" code={workspace.detail?.task.code} status={workspace.detail?.task.status} size={panelSize} onClose={closeDetail}>
      {selectedId && <TaskDetail key={selectedId} data={workspace.detail} loading={workspace.loading} error={error} client={client} conversations={workspace.conversations} claimFocus={claimPanelFocus} onAction={(kind, task) => setAction({ kind, task })} onStatus={(task, status) => void changeStatus(task, status)} onSaved={accept} onRefresh={workspace.refresh} onOpenThread={onOpenThread} onSelectTask={openTask} />}
    </TaskPanel>, panelSlot)}
    {creating && <CreateTaskDialog client={client} onClose={() => setCreating(false)} onSaved={response => { accept(response); setCreating(false); openTask(response.task.id); }} />}
    {action && <TaskActionDialog key={`${action.kind}-${action.task.id}`} action={action.kind} task={action.task} client={client} conversations={workspace.conversations} onSaved={accept} onRefresh={workspace.refresh} onClose={() => setAction(null)} />}
  </main></ChatSurface>;
}

export function ConversationTaskChip({ config, threadId, visible, onOpenTask }: { config: DeploymentConfig; threadId: string | null; visible: boolean; onOpenTask: (id: string) => void }) {
  const client = useMemo(() => createTaskClient(config), [config]);
  const workspace = useWorkspaceTasks(client, { assignee_thread_id: threadId ?? "none", status: "backlog,todo,in_progress,in_review" }, null, visible && Boolean(threadId));
  const assigned = workspace.tasks.filter(task => task.assigned_thread_id === threadId && !isTaskClosed(task.status));
  if (!visible || !threadId || !assigned.length) return null;
  return <div className="task-conversation-chips" aria-label="关联任务">{assigned.map(task => <button key={task.id} type="button" onClick={() => onOpenTask(task.id)}><StatusMark status={task.status} /><span className="task-chip-code">{task.code}</span><span className="task-chip-title">{task.title}</span></button>)}</div>;
}
