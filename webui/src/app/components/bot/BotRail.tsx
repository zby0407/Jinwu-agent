"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { SidebarBody } from "../MarkdownSidebar";
import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Fingerprint,
  FlaskConical,
  Inbox,
  ListTodo,
  Loader2,
  MessageSquare,
  Plus,
  Sparkles,
} from "@/components/kubai-icons";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import {
  isTaskClosed,
  type TaskClient,
  type TaskConversation,
  type TaskResponse,
  type TaskStatus,
  type WorkspaceTask,
} from "@/lib/tasks";
import {
  botOpenStatuses,
  type BotDeliverable,
  type BotInfo,
  type BotSwarmSummary,
} from "@/lib/bot";
import { TaskDetail } from "@/app/components/tasks/TaskDetail";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";
import type { TaskAction } from "@/app/components/tasks/TaskDialogs";
import { relativeTime, StatusMark } from "@/app/components/tasks/TaskElements";
import { BotMemorySidebar } from "./BotMemorySidebar";

const railId = "bot-rail-drawer";

export type BotRailTab = "tasks" | "deliveries" | "memory";

const railStatusLabels: Record<TaskStatus, string> = {
  backlog: "待规划",
  todo: "待办",
  in_progress: "进行中",
  in_review: "待审核",
  done: "已完成",
  canceled: "已取消",
};

const swarmStatusLabels: Record<BotSwarmSummary["status"], string> = {
  surveyed: "已调研",
  proposed: "待启动",
  running: "并行中",
  awaiting_synthesis: "待汇总",
  completed: "已汇总",
  canceled: "已取消",
};

const branchStateLabels: Record<string, string> = {
  pending: "等待中",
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

type BranchTone = "ok" | "running" | "warn" | "error" | "muted";

function branchStateTone(state: string): BranchTone {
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

function stripSwarmPrefix(title: string): string {
  const cleaned = title.replace(/^\[SWARM-\d+(?:[·•.\s][^\]\s]+)?\]\s*/i, "").trim();
  return cleaned || title;
}

function displayTaskTitle(task: WorkspaceTask): string {
  return task.swarm ? stripSwarmPrefix(task.title) : task.title;
}

function displaySessionLabel(conversations: TaskConversation[], task: WorkspaceTask): string {
  if (!task.assigned_thread_id) return "未指派";
  const found = conversations.find(thread => thread.thread_id === task.assigned_thread_id)?.title?.trim();
  if (!found) return "独立会话";
  if (found.toUpperCase().startsWith(task.code.toUpperCase())) return "独立会话";
  return found;
}

function taskCodeOrder(code: string): number {
  const match = code.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

function sortByCode(list: WorkspaceTask[]): WorkspaceTask[] {
  return [...list].sort((a, b) => {
    const diff = taskCodeOrder(a.code) - taskCodeOrder(b.code);
    return diff !== 0 ? diff : a.code.localeCompare(b.code);
  });
}

function RailTaskCard({
  task,
  conversations,
  nested = false,
  childCount = 0,
  childrenExpanded = false,
  onToggleChildren,
  onSelect,
}: {
  task: WorkspaceTask;
  conversations: TaskConversation[];
  nested?: boolean;
  childCount?: number;
  childrenExpanded?: boolean;
  onToggleChildren?: () => void;
  onSelect: () => void;
}) {
  const cleanTitle = displayTaskTitle(task);
  const session = displaySessionLabel(conversations, task);
  const hasBranch = task.swarm?.role === "branch" && Boolean(task.swarm.branch_key);

  return (
    <div
      className="bot-rail-task-wrap"
      data-nested={nested ? "true" : undefined}
    >
      <button
        type="button"
        className="bot-rail-task"
        data-bot-task-open
        data-testid={`bot-task-${task.code}`}
        onClick={onSelect}
        aria-label={`${task.code} ${task.title}`}
        title={task.title}
      >
        <span className="bot-rail-task-status">
          <StatusMark status={task.status} />
        </span>
        <span className="bot-rail-task-main">
          <span className="bot-rail-task-line">
            <span className="bot-rail-task-code">{task.code}</span>
            <span className="bot-rail-task-title">{cleanTitle}</span>
          </span>
          <span className="bot-rail-task-meta">
            <span className="bot-rail-status-pill" data-status={task.status}>
              {railStatusLabels[task.status]}
            </span>
            {hasBranch ? (
              <span className="bot-rail-meta-chip" title={task.swarm!.branch_key!}>
                {task.swarm!.branch_key}
              </span>
            ) : (
              <span className="bot-rail-meta-session" data-unassigned={!task.assigned_thread_id ? "true" : undefined}>
                {session}
              </span>
            )}
            <span className="bot-rail-meta-spacer" aria-hidden="true" />
            {task.comment_count > 0 && (
              <span className="bot-rail-task-comments" title={`${task.comment_count} 条评论`}>
                <MessageSquare size={10} aria-hidden="true" />
                {task.comment_count}
              </span>
            )}
            <time dateTime={task.updated_at} title={new Date(task.updated_at).toLocaleString("zh-CN")}>
              {relativeTime(task.updated_at)}
            </time>
          </span>
        </span>
        <ChevronRight size={14} className="bot-rail-chevron" aria-hidden="true" />
      </button>
      {childCount > 0 && onToggleChildren && (
        <button
          type="button"
          className="bot-rail-group-toggle"
          aria-expanded={childrenExpanded}
          aria-label={childrenExpanded ? `收起 ${childCount} 个子任务` : `展开 ${childCount} 个子任务`}
          title={childrenExpanded ? "收起子任务" : `展开 ${childCount} 个子任务`}
          onClick={event => {
            event.stopPropagation();
            onToggleChildren();
          }}
        >
          {childrenExpanded ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}

function RailTaskList({
  tasks,
  conversations,
  onSelectTask,
}: {
  tasks: WorkspaceTask[];
  conversations: TaskConversation[];
  onSelectTask: (id: string) => void;
}) {
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => new Set());
  const byId = useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const childrenByParent = useMemo(() => {
    const map = new Map<string, WorkspaceTask[]>();
    for (const task of tasks) {
      if (task.parent_task_id && byId.has(task.parent_task_id)) {
        const list = map.get(task.parent_task_id) ?? [];
        list.push(task);
        map.set(task.parent_task_id, list);
      }
    }
    for (const [key, list] of map.entries()) {
      map.set(key, sortByCode(list));
    }
    return map;
  }, [tasks, byId]);

  const roots = useMemo(
    () => tasks.filter(task => !(task.parent_task_id && byId.has(task.parent_task_id))),
    [tasks, byId]
  );

  function toggleParent(id: string) {
    setCollapsedParents(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="bot-rail-list">
      {roots.map(task => {
        const children = childrenByParent.get(task.id) ?? [];
        const expanded = !collapsedParents.has(task.id);
        return (
          <div key={task.id} className="bot-rail-task-group" data-has-children={children.length > 0 ? "true" : undefined}>
            <RailTaskCard
              task={task}
              conversations={conversations}
              childCount={children.length}
              childrenExpanded={expanded}
              onToggleChildren={children.length > 0 ? () => toggleParent(task.id) : undefined}
              onSelect={() => onSelectTask(task.id)}
            />
            {children.length > 0 && expanded && (
              <div className="bot-rail-children" role="group" aria-label={`${task.code} 子任务`}>
                {children.map(child => (
                  <RailTaskCard
                    key={child.id}
                    task={child}
                    conversations={conversations}
                    nested
                    onSelect={() => onSelectTask(child.id)}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RailDelivery({ deliverable, onSelect }: { deliverable: BotDeliverable; onSelect: () => void }) {
  const artifacts = deliverable.result.artifacts;
  return (
    <button
      type="button"
      className="bot-delivery"
      data-testid={`bot-delivery-${deliverable.code}`}
      onClick={onSelect}
      aria-label={`${deliverable.code} ${deliverable.title} 的交付`}
    >
      <span className="bot-delivery-head">
        <StatusMark status={deliverable.status} />
        <span className="bot-rail-task-code">{deliverable.code}</span>
        <time dateTime={deliverable.completed_at} title={new Date(deliverable.completed_at).toLocaleString("zh-CN")}>
          {relativeTime(deliverable.completed_at)}
        </time>
      </span>
      <span className="bot-delivery-title">{deliverable.title}</span>
      {deliverable.result.conclusion && (
        <span className="bot-delivery-conclusion">{deliverable.result.conclusion}</span>
      )}
      {artifacts.length > 0 && (
        <span className="bot-delivery-files">
          {artifacts.slice(0, 3).map(artifact => (
            <span key={artifact.id} className="bot-delivery-file" title={artifact.label}>
              <FileText size={11} aria-hidden="true" />
              <span>{artifact.label}</span>
            </span>
          ))}
          {artifacts.length > 3 && <span className="bot-delivery-more">+{artifacts.length - 3}</span>}
        </span>
      )}
    </button>
  );
}

function RailSwarmCard({
  swarm,
  onSelectTask,
}: {
  swarm: BotSwarmSummary;
  onSelectTask: (id: string) => void;
}) {
  const [branchesOpen, setBranchesOpen] = useState(true);
  const total = swarm.progress.total;
  const settled = swarm.progress.settled;
  const percent = total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0;
  const hasInterrupted = swarm.progress.interrupted > 0 || swarm.progress.failed > 0;
  const progressTone =
    swarm.status === "completed"
      ? "ok"
      : hasInterrupted
        ? "warn"
        : swarm.status === "canceled"
          ? "muted"
          : "running";
  const cleanTitle = stripSwarmPrefix(swarm.title);

  const headerInner = (
    <>
      <span className="bot-swarm-meta-row">
        <span className="bot-swarm-code">
          <FlaskConical size={11} aria-hidden="true" />
          {swarm.code}
        </span>
        <span className="bot-swarm-badge" data-status={swarm.status}>
          {swarmStatusLabels[swarm.status]}
        </span>
        <span className="bot-swarm-papers">文献 {swarm.paper_count}</span>
      </span>
      <span className="bot-swarm-title" title={swarm.title}>
        {cleanTitle}
      </span>
      {total > 0 && (
        <span className="bot-swarm-progress">
          <span className="bot-swarm-progress-track" aria-hidden="true">
            <span
              className="bot-swarm-progress-fill"
              data-tone={progressTone}
              style={{ width: `${percent}%` }}
            />
          </span>
          <span className="bot-swarm-progress-text">
            {settled}/{total} 收敛
            {swarm.progress.interrupted > 0 ? ` · ${swarm.progress.interrupted} 中断` : ""}
          </span>
        </span>
      )}
      {swarm.recommended_branch && swarm.recommended_branch !== "none" && (
        <span className="bot-swarm-rec">
          <Sparkles size={11} aria-hidden="true" />
          <span>推荐分支：{swarm.recommended_branch}</span>
        </span>
      )}
    </>
  );

  return (
    <article className="bot-swarm-card" data-testid={`bot-swarm-${swarm.code}`}>
      {swarm.parent_task_id ? (
        <button
          type="button"
          className="bot-swarm-head"
          onClick={() => onSelectTask(swarm.parent_task_id!)}
          title={`打开父任务：${swarm.title}`}
        >
          {headerInner}
        </button>
      ) : (
        <div className="bot-swarm-head">{headerInner}</div>
      )}
      {swarm.branches.length > 0 && (
        <div className="bot-swarm-branches">
          <button
            type="button"
            className="bot-swarm-branches-toggle"
            aria-expanded={branchesOpen}
            onClick={() => setBranchesOpen(value => !value)}
          >
            <span>分支实验 · {swarm.branches.length}</span>
            {branchesOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
          </button>
          {branchesOpen && (
            <div className="bot-swarm-branch-list">
              {swarm.branches.map(branch => {
                const tone = branchStateTone(branch.branch_state);
                const stateLabel = branchStateLabels[branch.branch_state] ?? branch.branch_state;
                const branchLabel = branch.title ? stripSwarmPrefix(branch.title) : branch.branch_key;
                const showKeySub = Boolean(branch.title) && branchLabel !== branch.branch_key;
                return (
                  <button
                    key={branch.branch_key}
                    type="button"
                    className="bot-swarm-branch-row"
                    disabled={!branch.task_id}
                    onClick={() => branch.task_id && onSelectTask(branch.task_id)}
                    title={branch.title || branch.branch_key}
                  >
                    <span className="bot-branch-dot" data-tone={tone} aria-hidden="true" />
                    <span className="bot-swarm-branch-text">
                      <span className="bot-swarm-branch-top">
                        {branch.task_code && (
                          <span className="bot-rail-task-code">{branch.task_code}</span>
                        )}
                        <span className="bot-swarm-branch-title">{branchLabel}</span>
                      </span>
                      {showKeySub && (
                        <span className="bot-swarm-branch-key">{branch.branch_key}</span>
                      )}
                    </span>
                    <span className="bot-branch-state" data-tone={tone}>
                      {stateLabel}
                    </span>
                    <ChevronRight size={12} className="bot-swarm-branch-chevron" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

const RAIL_TAB_ORDER: BotRailTab[] = ["tasks", "deliveries", "memory"];

export function BotRail({ open, size, tab, onTab, botInfo, tasks, deliveries, swarms = [], conversations, selectedId, detail, loading, error, client, claimFocus, onClose, onSelectTask, onBack, onCreateTask, onAction, onStatus, onSaved, onRefresh, onOpenThread, onOpenFullMemory }: {
  open: boolean;
  size?: SidebarSize;
  tab: BotRailTab;
  onTab: (tab: BotRailTab) => void;
  botInfo?: BotInfo | null;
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
  onOpenFullMemory?: () => void;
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

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const curIdx = RAIL_TAB_ORDER.indexOf(tab);
    const nextIdx =
      event.key === "ArrowRight"
        ? (curIdx + 1) % RAIL_TAB_ORDER.length
        : (curIdx - 1 + RAIL_TAB_ORDER.length) % RAIL_TAB_ORDER.length;
    onTab(RAIL_TAB_ORDER[nextIdx]);
  };

  return (
    <aside
      className="chat-workspace-dock task-detail-dock bot-rail-dock"
      data-open={shown}
      style={style}
      aria-label={selectedId ? "任务详情" : "交付与任务"}
      hidden={!keepContent}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented || !open || !event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        onClose();
      }}
    >
      {shown && size && (
        <SidebarResizeHandle
          side="right"
          label="调整交付与任务栏宽度"
          controls={railId}
          size={size}
          onDraggingChange={setDragging}
        />
      )}
      <div id={railId} className="chat-workspace-drawer task-detail-drawer bot-rail-drawer" inert={!open} aria-hidden={!open}>
        <SidebarBody>
        {selectedId ? (
          <>
            <div className="task-panel-bar bot-rail-bar">
              <button type="button" className="bot-text-button bot-rail-back" onClick={onBack}>
                ← 交付与任务
              </button>
              <div className="bot-rail-bar-title">
                <span>{selected?.code ?? detail?.task.code ?? "任务"}</span>
              </div>
              <button type="button" onClick={onClose} aria-label="收起交付与任务栏" title="收起" className="task-icon-button">
                <ChevronRight size={16} />
              </button>
            </div>
            {keepContent && (
              <TaskDetail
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
              />
            )}
          </>
        ) : (
          <>
            <div className="bot-rail-bar bot-rail-bar-muse">
              <div
                className="bot-rail-pill-tabs"
                role="tablist"
                aria-label="交付与任务"
                onKeyDown={handleTabKeyDown}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "tasks"}
                  aria-label={`任务 ${openTasks.length}`}
                  title={`任务 (${openTasks.length})`}
                  data-testid="bot-rail-tab-tasks"
                  onClick={() => onTab("tasks")}
                >
                  <ListTodo size={16} aria-hidden="true" />
                  {openTasks.length > 0 && (
                    <span className="bot-rail-pill-count">{openTasks.length}</span>
                  )}
                </button>
                <span
                  className="bot-rail-pill-sep"
                  data-hidden={tab === "tasks" || tab === "deliveries" ? "true" : undefined}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "deliveries"}
                  aria-label={`交付 ${deliveries.length}`}
                  title={`交付 (${deliveries.length})`}
                  data-testid="bot-rail-tab-deliveries"
                  onClick={() => onTab("deliveries")}
                >
                  <Inbox size={16} aria-hidden="true" />
                  {deliveries.length > 0 && (
                    <span className="bot-rail-pill-count">{deliveries.length}</span>
                  )}
                </button>
                <span
                  className="bot-rail-pill-sep"
                  data-hidden={tab === "deliveries" || tab === "memory" ? "true" : undefined}
                  aria-hidden="true"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "memory"}
                  aria-label="身份与记忆"
                  title="身份与记忆"
                  data-testid="bot-rail-tab-memory"
                  onClick={() => onTab("memory")}
                >
                  <Fingerprint size={17} aria-hidden="true" />
                </button>
              </div>
              <div className="bot-rail-bar-actions">
                {tab === "tasks" && (
                  <button
                    type="button"
                    className="bot-rail-create"
                    data-bot-create-task
                    onClick={onCreateTask}
                    title="新建任务"
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>新建</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="收起交付与任务栏"
                  title="收起"
                  className="task-icon-button"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
            <div className="bot-rail-body" role="tabpanel">
              {tab === "memory" ? (
                <BotMemorySidebar
                  botInfo={botInfo}
                  onOpenFullMemory={onOpenFullMemory}
                />
              ) : (
                <>
                  {loading && !tasks.length && (
                    <p className="bot-rail-loading" role="status">
                      <Loader2 size={14} className="bot-spin" />
                      正在读取任务…
                    </p>
                  )}
                  {error && (
                    <div className="bot-error bot-rail-error" role="alert">
                      {error}
                      <button type="button" onClick={onRefresh}>重新加载</button>
                    </div>
                  )}
                  {tab === "tasks" ? (
                    <>
                      {swarms.length > 0 && (
                        <section className="bot-rail-section" aria-label="并行实验集群">
                          <div className="bot-rail-section-head">
                            <h2>并行实验集群</h2>
                            <span className="bot-rail-section-count">{swarms.length}</span>
                          </div>
                          <div className="bot-rail-swarm-list">
                            {swarms.map(swarm => (
                              <RailSwarmCard key={swarm.id} swarm={swarm} onSelectTask={onSelectTask} />
                            ))}
                          </div>
                        </section>
                      )}
                      <section className="bot-rail-section" aria-label="进行中的任务">
                        <div className="bot-rail-section-head">
                          <h2>进行中</h2>
                          <span className="bot-rail-section-count">{openTasks.length}</span>
                        </div>
                        {openTasks.length === 0 ? (
                          <div className="bot-rail-empty-card">
                            <ClipboardList size={18} aria-hidden="true" />
                            <p>还没有进行中的任务。在对话里告诉 bot 要做什么，它会建好并派给会话。</p>
                          </div>
                        ) : (
                          <RailTaskList
                            tasks={openTasks}
                            conversations={conversations}
                            onSelectTask={onSelectTask}
                          />
                        )}
                      </section>
                      {closedTasks.length > 0 && (
                        <section className="bot-rail-section" aria-label="已结束的任务">
                          <div className="bot-rail-section-head">
                            <h2>已结束</h2>
                            <span className="bot-rail-section-count">{closedTasks.length}</span>
                          </div>
                          <RailTaskList
                            tasks={closedTasks}
                            conversations={conversations}
                            onSelectTask={onSelectTask}
                          />
                        </section>
                      )}
                    </>
                  ) : deliveries.length === 0 ? (
                    <div className="bot-rail-empty-card" data-testid="bot-deliveries-empty">
                      <FileText size={18} aria-hidden="true" />
                      <p>任务完成后，结论和文件交付会出现在这里。你也可以在对话里让 bot 整理已有交付。</p>
                    </div>
                  ) : (
                    <div className="bot-rail-list bot-delivery-list">
                      {deliveries.map(deliverable => (
                        <RailDelivery
                          key={deliverable.task_id}
                          deliverable={deliverable}
                          onSelect={() => onSelectTask(deliverable.task_id)}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
        </SidebarBody>
      </div>
    </aside>
  );
}
