"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { ChevronRight, FileText, Loader2, MessageSquare, Plus } from "@/components/kubai-icons";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import {
  isTaskClosed,
  type TaskClient,
  type TaskConversation,
  type TaskResponse,
  type TaskStatus,
  type WorkspaceTask,
} from "@/lib/tasks";
import { botOpenStatuses, type BotDeliverable, type BotSwarmSummary } from "@/lib/bot";
import { TaskDetail } from "@/app/components/tasks/TaskDetail";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";
import type { TaskAction } from "@/app/components/tasks/TaskDialogs";
import { relativeTime, StatusMark, statusNames } from "@/app/components/tasks/TaskElements";

const railId = "bot-rail-drawer";

function conversationTitle(conversations: TaskConversation[], task: WorkspaceTask) {
  if (!task.assigned_thread_id) return "未指派";
  return conversations.find(thread => thread.thread_id === task.assigned_thread_id)?.title ?? "研究会话";
}

function RailTaskRow({ task, conversations, onSelect }: { task: WorkspaceTask; conversations: TaskConversation[]; onSelect: () => void }) {
  return <button type="button" className="bot-rail-task" data-bot-task-open data-testid={`bot-task-${task.code}`} onClick={onSelect} aria-label={`${task.code} ${task.title}`}>
    <StatusMark status={task.status} />
    <span className="bot-rail-task-main">
      <span className="bot-rail-task-line"><span className="bot-rail-task-code">{task.code}</span><span className="bot-rail-task-title">{task.title}</span></span>
      <span className="bot-rail-task-meta">
        <span>{conversationTitle(conversations, task)}</span>
        <span aria-hidden="true">·</span>
        <span>{statusNames[task.status]}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={task.updated_at}>{relativeTime(task.updated_at)}</time>
        {task.comment_count > 0 && <><span aria-hidden="true">·</span><span className="bot-rail-task-comments"><MessageSquare size={11} />{task.comment_count}</span></>}
      </span>
    </span>
    <ChevronRight size={14} className="bot-rail-chevron" aria-hidden="true" />
  </button>;
}

function RailDelivery({ deliverable, onSelect }: { deliverable: BotDeliverable; onSelect: () => void }) {
  const artifacts = deliverable.result.artifacts;
  return <button type="button" className="bot-delivery" data-testid={`bot-delivery-${deliverable.code}`} onClick={onSelect} aria-label={`${deliverable.code} ${deliverable.title} 的交付`}>
    <span className="bot-delivery-head"><StatusMark status={deliverable.status} /><span className="bot-rail-task-code">{deliverable.code}</span><time dateTime={deliverable.completed_at}>{relativeTime(deliverable.completed_at)}</time></span>
    <span className="bot-delivery-title">{deliverable.title}</span>
    {deliverable.result.conclusion && <span className="bot-delivery-conclusion">{deliverable.result.conclusion}</span>}
    {artifacts.length > 0 && <span className="bot-delivery-files">
      {artifacts.slice(0, 3).map(artifact => <span key={artifact.id} className="bot-delivery-file"><FileText size={12} aria-hidden="true" />{artifact.label}</span>)}
      {artifacts.length > 3 && <span className="bot-delivery-more">+{artifacts.length - 3}</span>}
    </span>}
  </button>;
}

const swarmStatusLabels: Record<BotSwarmSummary["status"], string> = {
  surveyed: "已调研",
  proposed: "待启动",
  running: "并行中",
  awaiting_synthesis: "待汇总",
  completed: "已汇总",
  canceled: "已取消",
};

function RailSwarmRow({ swarm, onSelectTask }: { swarm: BotSwarmSummary; onSelectTask: (id: string) => void }) {
  return <div className="bot-rail-task" data-testid={`bot-swarm-${swarm.code}`} style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: "6px", cursor: "default" }}>
    <span className="bot-rail-task-main">
      <span className="bot-rail-task-line">
        <span className="bot-rail-task-code">{swarm.code}</span>
        {swarm.parent_task_id
          ? <button type="button" className="bot-text-button bot-rail-task-title" style={{ textAlign: "left", padding: 0 }} onClick={() => onSelectTask(swarm.parent_task_id!)}>{swarm.title}</button>
          : <span className="bot-rail-task-title">{swarm.title}</span>}
      </span>
      <span className="bot-rail-task-meta">
        <span>{swarmStatusLabels[swarm.status]}</span>
        <span aria-hidden="true">·</span>
        <span>文献 {swarm.paper_count}</span>
        {swarm.progress.total > 0 && <>
          <span aria-hidden="true">·</span>
          <span>{swarm.progress.settled}/{swarm.progress.total} 收敛</span>
        </>}
        {swarm.recommended_branch && swarm.recommended_branch !== "none" && <>
          <span aria-hidden="true">·</span>
          <span>推荐 {swarm.recommended_branch}</span>
        </>}
      </span>
    </span>
    {swarm.branches.length > 0 && <span style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
      {swarm.branches.map(branch => (
        <button
          key={branch.branch_key}
          type="button"
          className="bot-text-button"
          style={{ fontSize: "11px", padding: "2px 6px" }}
          disabled={!branch.task_id}
          onClick={() => branch.task_id && onSelectTask(branch.task_id)}
          title={branch.title}
        >
          {branch.branch_key} ({branch.branch_state})
        </button>
      ))}
    </span>}
  </div>;
}

export function BotRail({ open, size, tab, onTab, tasks, deliveries, swarms = [], conversations, selectedId, detail, loading, error, client, claimFocus, onClose, onSelectTask, onBack, onCreateTask, onAction, onStatus, onSaved, onRefresh, onOpenThread }: {
  open: boolean;
  size?: SidebarSize;
  tab: "tasks" | "deliveries";
  onTab: (tab: "tasks" | "deliveries") => void;
  tasks: WorkspaceTask[];
  deliveries: BotDeliverable[];
  swarms?: BotSwarmSummary[];
  conversations: TaskConversation[];
  selectedId: string | null;
  detail: TaskDetailData | null;
  loading: boolean;
  error: string;
  client: TaskClient;
  claimFocus: () => boolean;
  onClose: () => void;
  onSelectTask: (id: string) => void;
  onBack: () => void;
  onCreateTask: () => void;
  onAction: (action: TaskAction, task: WorkspaceTask) => void;
  onStatus: (task: WorkspaceTask, status: TaskStatus) => void;
  onSaved: (response: TaskResponse) => void;
  onRefresh: () => void;
  onOpenThread: (id: string) => void;
}) {
  const [shown, setShown] = useState(open);
  const [keepContent, setKeepContent] = useState(open);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (open) {
      setKeepContent(true);
      const frame = window.requestAnimationFrame(() => setShown(true));
      return () => window.cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = window.setTimeout(() => setKeepContent(false), 240);
    return () => window.clearTimeout(timer);
  }, [open]);

  const style = {
    "--workspace-drawer-width": size ? `${size.width}px` : undefined,
    transitionDuration: dragging ? "0ms" : "240ms",
  } as CSSProperties;

  const openTasks = tasks.filter(task => (botOpenStatuses as string[]).includes(task.status));
  const closedTasks = tasks.filter(task => !(botOpenStatuses as string[]).includes(task.status) && isTaskClosed(task.status));
  const selected = selectedId ? tasks.find(task => task.id === selectedId) : null;

  return <aside className="chat-workspace-dock task-detail-dock bot-rail-dock" data-open={shown} style={style} aria-label={selectedId ? "任务详情" : "交付与任务"} hidden={!keepContent}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || !open || !event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      onClose();
    }}>
    {shown && size && <SidebarResizeHandle side="right" label="调整交付与任务栏宽度" controls={railId} size={size} onDraggingChange={setDragging} />}
    <div id={railId} className="chat-workspace-drawer task-detail-drawer bot-rail-drawer" inert={!open} aria-hidden={!open}>
      {selectedId ? <>
        <div className="task-panel-bar bot-rail-bar">
          <button type="button" className="bot-text-button bot-rail-back" onClick={onBack}>← 交付与任务</button>
          <div className="bot-rail-bar-title"><span>{selected?.code ?? detail?.task.code ?? "任务"}</span></div>
          <button type="button" onClick={onClose} aria-label="收起交付与任务栏" title="收起" className="task-icon-button"><ChevronRight size={16} /></button>
        </div>
        {keepContent && <TaskDetail
          key={selectedId}
          data={detail}
          loading={loading}
          error={error}
          client={client}
          conversations={conversations}
          claimFocus={claimFocus}
          onAction={onAction}
          onStatus={onStatus}
          onSaved={onSaved}
          onRefresh={onRefresh}
          onOpenThread={onOpenThread}
          onSelectTask={onSelectTask}
        />}
      </> : <>
        <div className="bot-rail-bar">
          <div className="bot-rail-tabs" role="tablist" aria-label="交付与任务">
            <button type="button" role="tab" aria-selected={tab === "tasks"} onClick={() => onTab("tasks")}>任务<span>{openTasks.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === "deliveries"} onClick={() => onTab("deliveries")}>交付<span>{deliveries.length}</span></button>
          </div>
          <button type="button" onClick={onClose} aria-label="收起交付与任务栏" title="收起" className="task-icon-button"><ChevronRight size={16} /></button>
        </div>
        <div className="bot-rail-body" role="tabpanel">
          {loading && !tasks.length && <p className="bot-rail-loading" role="status"><Loader2 size={14} className="bot-spin" />正在读取任务…</p>}
          {error && <div className="bot-error bot-rail-error" role="alert">{error}<button type="button" onClick={onRefresh}>重新加载</button></div>}
          {tab === "tasks" ? <>
            {swarms.length > 0 && <section className="bot-rail-section" aria-label="并行实验集群">
              <div className="bot-rail-section-head"><h2>并行实验集群</h2></div>
              <div className="bot-rail-list">{swarms.map(swarm => <RailSwarmRow key={swarm.id} swarm={swarm} onSelectTask={onSelectTask} />)}</div>
            </section>}
            <section className="bot-rail-section" aria-label="进行中的任务">
              <div className="bot-rail-section-head"><h2>进行中</h2><button type="button" className="bot-text-button" data-bot-create-task onClick={onCreateTask}><Plus size={13} />新建</button></div>
              {openTasks.length === 0 ? <p className="bot-rail-empty">还没有进行中的任务。在对话里告诉 bot 要做什么，它会建好并派给会话。</p>
                : <div className="bot-rail-list">{openTasks.map(task => <RailTaskRow key={task.id} task={task} conversations={conversations} onSelect={() => onSelectTask(task.id)} />)}</div>}
            </section>
            {closedTasks.length > 0 && <section className="bot-rail-section" aria-label="已结束的任务">
              <div className="bot-rail-section-head"><h2>已结束</h2></div>
              <div className="bot-rail-list">{closedTasks.map(task => <RailTaskRow key={task.id} task={task} conversations={conversations} onSelect={() => onSelectTask(task.id)} />)}</div>
            </section>}
          </> : <>
            {deliveries.length === 0 ? <p className="bot-rail-empty" data-testid="bot-deliveries-empty">任务完成后，结论和文件交付会出现在这里。你也可以在对话里让 bot 整理已有交付。</p>
              : <div className="bot-rail-list bot-delivery-list">{deliveries.map(deliverable => <RailDelivery key={deliverable.task_id} deliverable={deliverable} onSelect={() => onSelectTask(deliverable.task_id)} />)}</div>}
          </>}
        </div>
      </>}
    </div>
  </aside>;
}
