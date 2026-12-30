"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { SidebarBody } from "../MarkdownSidebar";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  ClipboardCheck,
  FileText,
  Layers,
  Folder,
  Lightbulb,
  Loader2,
  MessageSquare,
  Plus,
  X,
} from "@/components/kubai-icons";
import { BotMemorySidebar } from "./BotMemorySidebar";
import { BotFilesTab } from "./BotFilesTab";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import {
  isTaskClosed,
  type TaskClient,
  type TaskConversation,
  type TaskResponse,
  type TaskStatus,
  type TaskSwarmInfo,
  type WorkspaceTask,
} from "@/lib/tasks";
import type { BotDeliverable, BotInfo, BotSwarmSummary } from "@/lib/bot";
import { DISPATCH_STATE_LABELS, swarmBranchTone } from "@/lib/taskActivity";
import { TaskDetail } from "@/app/components/tasks/TaskDetail";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";
import type { TaskAction } from "@/app/components/tasks/TaskDialogs";
import { relativeTime, StatusMark } from "@/app/components/tasks/TaskElements";

const railId = "bot-rail-drawer";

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
  running: "运行中",
  awaiting_synthesis: "待汇总",
  completed: "已汇总",
  canceled: "已取消",
};

const branchStateLabels: Record<string, string> = { ...railStatusLabels, ...DISPATCH_STATE_LABELS, finished_open: "待交付" };

function stripSwarmPrefix(title: string): string {
  const cleaned = title.replace(/^\[SWARM-\d+(?:[·•.\s][^\]\s]+)?\]\s*/i, "").trim();
  return cleaned || title;
}

function ResearchTitle({ title }: { title: string }) {
  const split = title.indexOf("：") + 1;
  if (!split) return title;
  return <>{title.slice(0, split)}<span className="bot-swarm-subtitle">{title.slice(split)}</span></>;
}

function CommentCount({ task }: { task?: WorkspaceTask }) {
  if (!task?.comment_count) return null;
  return (
    <span className="bot-rail-task-comments" title={`${task.comment_count} 条评论`}>
      <MessageSquare size={10} aria-hidden="true" />{task.comment_count}
    </span>
  );
}

function displaySessionLabel(conversations: TaskConversation[], task: WorkspaceTask): string {
  if (!task.assigned_thread_id) return isTaskClosed(task.status) ? "" : "未指派";
  const found = conversations.find(thread => thread.thread_id === task.assigned_thread_id)?.title?.trim();
  if (!found) return "独立会话";
  if (found.toUpperCase().startsWith(task.code.toUpperCase())) return "独立会话";
  return found;
}

function taskCodeOrder(code: string): number {
  const match = code.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
}

type RailBranch = {
  key: string;
  title: string;
  id?: string | null;
  code?: string | null;
  state: string;
  task?: WorkspaceTask;
};

type RailExperiment = {
  swarm: BotSwarmSummary | TaskSwarmInfo;
  parent?: WorkspaceTask;
  branches: RailBranch[];
  updatedAt: string;
};

type RailEntry = (RailExperiment | { task: WorkspaceTask; children: WorkspaceTask[]; updatedAt: string }) & { closed: boolean };

function groupRailTasks(tasks: WorkspaceTask[], swarms: BotSwarmSummary[]) {
  // The overview caps tasks and swarms separately. Either side can be missing.
  const bySwarm = new Map<string, BotSwarmSummary | TaskSwarmInfo>(swarms.map(s => [s.id, s]));
  for (const task of tasks) {
    if (task.swarm && !bySwarm.has(task.swarm.id)) bySwarm.set(task.swarm.id, task.swarm);
  }
  const remaining = new Map(tasks.map(task => [task.id, task]));
  const entries: RailEntry[] = [];
  for (const swarm of bySwarm.values()) {
    const members = tasks.filter(task => (task.swarm_id ?? task.swarm?.id) === swarm.id);
    const parent = swarm.parent_task_id ? remaining.get(swarm.parent_task_id)
      : members.find(task => (task.swarm_role ?? task.swarm?.role) === "parent");
    if (parent) remaining.delete(parent.id);
    const branches: RailBranch[] = (swarm.branches ?? []).map(branch => {
      const task = branch.task_id ? remaining.get(branch.task_id)
        : members.find(t => (t.branch_key ?? t.swarm?.branch_key) === branch.branch_key);
      if (task) remaining.delete(task.id);
      return {
        key: branch.branch_key, title: branch.title || task?.title || branch.branch_key,
        id: branch.task_id ?? task?.id, code: branch.task_code ?? task?.code, state: branch.branch_state, task,
      };
    });
    // A branch task can arrive before its entry in the swarm summary.
    for (const task of members) {
      if (!remaining.delete(task.id)) continue;
      branches.push({
        key: task.branch_key ?? task.swarm?.branch_key ?? task.id, title: task.title, id: task.id, code: task.code, task,
        state: isTaskClosed(task.status) ? task.status : task.latest_dispatch?.state ?? task.status,
      });
    }
    branches.sort((a, b) => taskCodeOrder(a.code ?? "") - taskCodeOrder(b.code ?? ""));
    const linked = [parent, ...branches.map(branch => branch.task)];
    const updatedAt = linked.reduce((latest, task) => task && task.updated_at > latest ? task.updated_at : latest,
      "updated_at" in swarm ? swarm.updated_at : "");
    const closed = (swarm.status === "completed" || swarm.status === "canceled") &&
      linked.every(task => !task || isTaskClosed(task.status)) &&
      !branches.some(branch => branch.state === "running" || branch.state === "starting");
    entries.push({ swarm, parent, branches, closed, updatedAt });
  }

  const children = new Map<string, WorkspaceTask[]>();
  for (const task of remaining.values()) {
    const parent = task.parent_task_id && remaining.get(task.parent_task_id);
    if (!parent || isTaskClosed(parent.status) !== isTaskClosed(task.status)) continue;
    const list = children.get(parent.id) ?? [];
    list.push(task);
    children.set(parent.id, list);
  }
  for (const task of remaining.values()) {
    if (task.parent_task_id && children.get(task.parent_task_id)?.includes(task)) continue;
    const list = children.get(task.id) ?? [];
    list.sort((a, b) => taskCodeOrder(a.code) - taskCodeOrder(b.code));
    entries.push({ task, children: list, closed: isTaskClosed(task.status), updatedAt: task.updated_at });
  }
  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { openTasks: entries.filter(entry => !entry.closed), closedTasks: entries.filter(entry => entry.closed) };
}

function RailTaskCard({
  task,
  conversations,
  childCount = 0,
  childrenExpanded = false,
  onToggleChildren,
  onSelect,
}: {
  task: WorkspaceTask;
  conversations: TaskConversation[];
  childCount?: number;
  childrenExpanded?: boolean;
  onToggleChildren?: () => void;
  onSelect: () => void;
}) {
  const session = displaySessionLabel(conversations, task);

  return (
    <div className="bot-rail-task-wrap">
      <button
        type="button"
        className="bot-rail-task"
        data-bot-task-open
        data-testid={`bot-task-${task.code}`}
        onClick={onSelect}
        aria-label={`${task.code} ${task.title}`}
        title={`${task.code} · ${task.title}`}
      >
        <span className="bot-rail-task-status">
          <StatusMark status={task.status} />
        </span>
        <span className="bot-rail-task-main">
          <span className="bot-rail-task-title">{task.swarm_id ? stripSwarmPrefix(task.title) : task.title}</span>
          <span className="bot-rail-task-meta">
            <span>{railStatusLabels[task.status]}</span>
            {session && <span className="bot-rail-meta-session" title={session}>· {session}</span>}
            <span className="bot-rail-meta-spacer" aria-hidden="true" />
            <CommentCount task={task} />
            <time dateTime={task.updated_at} title={new Date(task.updated_at).toLocaleString("zh-CN")}>
              {relativeTime(task.updated_at)}
            </time>
          </span>
        </span>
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
  toggled,
  onToggle,
}: {
  tasks: RailEntry[];
  conversations: TaskConversation[];
  onSelectTask: (id: string) => void;
  toggled: Set<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <div className="bot-rail-list">
      {tasks.map(entry => {
        if ("swarm" in entry) {
          return <RailSwarmRow key={entry.swarm.id} entry={entry} expanded={toggled.has(entry.swarm.id)}
            onToggle={() => onToggle(entry.swarm.id)} onSelectTask={onSelectTask} />;
        }
        const { task, children } = entry;
        const expanded = !toggled.has(task.id);
        return (
          <div key={task.id} className="bot-rail-task-group" data-has-children={children.length > 0 ? "true" : undefined}>
            <RailTaskCard
              task={task}
              conversations={conversations}
              childCount={children.length}
              childrenExpanded={expanded}
              onToggleChildren={children.length > 0 ? () => onToggle(task.id) : undefined}
              onSelect={() => onSelectTask(task.id)}
            />
            {children.length > 0 && expanded && (
              <div className="bot-rail-children" role="group" aria-label={`${task.code} 子任务`}>
                {children.map(child => (
                  <RailTaskCard
                    key={child.id}
                    task={child}
                    conversations={conversations}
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
  const title = stripSwarmPrefix(deliverable.title);
  return (
    <button
      type="button"
      className="bot-delivery"
      data-testid={`bot-delivery-${deliverable.code}`}
      onClick={onSelect}
      aria-label={`${deliverable.code} ${title} 的交付`}
    >
      <span className="bot-delivery-head">
        <StatusMark status={deliverable.status} />
        <span className="bot-rail-task-code">{deliverable.code}</span>
        <time dateTime={deliverable.completed_at} title={new Date(deliverable.completed_at).toLocaleString("zh-CN")}>
          {relativeTime(deliverable.completed_at)}
        </time>
      </span>
      <span className="bot-delivery-title" title={deliverable.title}><ResearchTitle title={title} /></span>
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

function RailSwarmRow({
  entry,
  expanded,
  onToggle,
  onSelectTask,
}: {
  entry: RailExperiment;
  expanded: boolean;
  onToggle: () => void;
  onSelectTask: (id: string) => void;
}) {
  const { swarm, parent, branches, updatedAt } = entry;
  const title = stripSwarmPrefix(swarm.title || parent?.title || swarm.code);
  const parentId = swarm.parent_task_id ?? parent?.id;
  const parentCode = swarm.parent_task_code ?? parent?.code;
  const summary = parent?.swarm?.synthesis?.summary || parent?.result?.conclusion.replace(/^SWARM-\d+ 综合结论（推荐：.*?）：\s*/, "");
  const goal = !branches.length && "goal" in swarm && swarm.goal;
  const recommended = swarm.recommended_branch;
  const { progress } = swarm;
  // Settled includes failed, canceled and interrupted dispatches, too.
  const total = Math.max(progress.total, branches.length);
  const done = progress.done || branches.filter(branch => branch.state === "done").length;
  const progressText = [
    total ? `分支完成 ${done}/${total}` : swarm.proposal_count ? `${swarm.proposal_count} 个方案` : "",
    swarmStatusLabels[swarm.status],
    progress.interrupted > 0 && `${progress.interrupted} 个中断`,
    progress.failed > 0 && `${progress.failed} 个失败`,
  ].filter(Boolean).join(" · ");

  return (
    <article data-testid={`bot-swarm-${swarm.code}`}>
      <button type="button" className="bot-rail-task bot-swarm-head" data-bot-task-open
        aria-expanded={expanded} onClick={onToggle} title={`${swarm.code} · ${title}`}>
        <Layers className="bot-swarm-icon" size={19} aria-hidden="true" />
        <span className="bot-rail-task-main">
          <span className="bot-rail-task-title"><ResearchTitle title={title} /></span>
          <span className="bot-rail-task-meta">
            <span className="bot-swarm-progress">{progressText}</span>
            {updatedAt && <time dateTime={updatedAt}>{relativeTime(updatedAt)}</time>}
          </span>
        </span>
        {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
      </button>
      {expanded && (
        <div className="bot-swarm-details" role="group" aria-label={`${title} 的实验详情`}>
          {parentId && (
            <button type="button" className="bot-swarm-summary" onClick={() => onSelectTask(parentId)}
              data-testid={parentCode && `bot-task-${parentCode}`} title={parentCode ?? undefined}>
              <span className="bot-swarm-summary-link">
                <FileText size={15} aria-hidden="true" />
                {swarm.status === "completed" ? "研究汇总" : "主任务详情"}
                <span className="bot-rail-meta-spacer" aria-hidden="true" />
                <CommentCount task={parent} />
                <ChevronRight size={14} aria-hidden="true" />
              </span>
              {summary && <span className="bot-swarm-excerpt">{summary}</span>}
            </button>
          )}
          {goal && <><h3>研究目标</h3><p className="bot-swarm-note">{goal}</p></>}
          {swarm.paper_count > 0 && <p className="bot-swarm-note">参考文献 {swarm.paper_count} 篇</p>}
          {branches.length > 0 ? (
            <>
              <h3 id={`bot-branches-${swarm.id}`}>实验分支</h3>
              <ol aria-labelledby={`bot-branches-${swarm.id}`}>
                {branches.map(({ key, title, id, code, state, task }, index) => {
                  const status = branchStateLabels[state] ?? "未知";
                  return (
                    <li key={key}>
                      <button type="button" className="bot-swarm-branch" disabled={!id}
                        data-testid={code && `bot-task-${code}`} onClick={() => id && onSelectTask(id)}
                        title={[code, key, status].filter(Boolean).join(" · ")}>
                        <span className="bot-swarm-index" aria-hidden="true">{index + 1}</span>
                        <span className="bot-swarm-name"><ResearchTitle title={stripSwarmPrefix(title)} /></span>
                        {key === recommended && <span className="bot-swarm-recommended">推荐</span>}
                        <CommentCount task={task} />
                        <span className="bot-branch-state" data-tone={swarmBranchTone(state)}>
                          {state === "done" ? <><Check size={14} aria-hidden="true" /><span className="sr-only">{status}</span></> : status}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : !goal && <p className="bot-swarm-note">暂无分支</p>}
          {recommended && recommended !== "none" && !branches.some(branch => branch.key === recommended) && (
            <p className="bot-swarm-note">推荐分支：{recommended}</p>
          )}
        </div>
      )}
    </article>
  );
}

const RAIL_TAB_ORDER = ["tasks", "memory", "files"] as const;
export type BotRailTab = (typeof RAIL_TAB_ORDER)[number];

function isSameLocalDay(iso: string | null | undefined, refDate: Date): boolean {
  if (!iso) return false;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  return (
    parsed.getFullYear() === refDate.getFullYear() &&
    parsed.getMonth() === refDate.getMonth() &&
    parsed.getDate() === refDate.getDate()
  );
}

export function BotRail({
  open,
  size,
  tab,
  onTab,
  botInfo,
  onOpenFullMemory,
  worklogOpen,
  onOpenWorklog,
  onCloseWorklog,
  tasks,
  deliveries,
  swarms = [],
  conversations,
  selectedId,
  detail,
  loading,
  error,
  client,
  claimFocus,
  onClose,
  onSelectTask,
  onBack,
  onCreateTask,
  onAction,
  onStatus,
  onSaved,
  onRefresh,
  onOpenThread,
}: {
  open: boolean;
  size?: SidebarSize;
  tab: BotRailTab;
  onTab: (tab: BotRailTab) => void;
  botInfo?: BotInfo | null;
  onOpenFullMemory?: () => void;
  worklogOpen: boolean;
  onOpenWorklog: () => void;
  onCloseWorklog: () => void;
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
  const [worklogFilter, setWorklogFilter] = useState<"all" | "deliveries" | "closed">("all");
  const [toggled, setToggled] = useState<Set<string>>(() => new Set());

  function toggleGroup(id: string) {
    setToggled(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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

  const { openTasks, closedTasks } = useMemo(() => groupRailTasks(tasks, swarms), [tasks, swarms]);
  const selected = selectedId ? tasks.find(task => task.id === selectedId) : null;

  const todayCount = useMemo(() => {
    const today = new Date();
    return tasks.filter(
      task =>
        isSameLocalDay(task.completed_at, today) ||
        isSameLocalDay(task.updated_at, today) ||
        isSameLocalDay(task.created_at, today)
    ).length;
  }, [tasks]);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = (RAIL_TAB_ORDER.indexOf(tab) + delta + RAIL_TAB_ORDER.length) % RAIL_TAB_ORDER.length;
    onTab(RAIL_TAB_ORDER[next]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  const backLabel = worklogOpen ? "← 工作记录" : "← 任务";
  const footerSummary = openTasks.length === 0
    ? `今天 ${todayCount} · 没有在做的`
    : `今天 ${todayCount} · ${openTasks.length} 个进行中`;

  return (
    <aside
      className="chat-workspace-dock task-detail-dock bot-rail-dock"
      data-open={shown}
      style={style}
      aria-label={selectedId ? "任务详情" : worklogOpen ? "工作记录" : "交付与任务"}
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
          label="调整右侧栏宽度"
          controls={railId}
          size={size}
          onDraggingChange={setDragging}
        />
      )}
      <div id={railId} className="chat-workspace-drawer task-detail-drawer bot-rail-drawer" inert={!open} aria-hidden={!open}>
        <SidebarBody>
        {selectedId ? (
          <>
            <div className="task-panel-bar bot-rail-bar bot-rail-subbar">
              <button type="button" className="bot-text-button bot-rail-back" onClick={onBack}>
                {backLabel}
              </button>
              <div className="bot-rail-bar-title">
                <span>{selected?.code ?? detail?.task.code ?? "任务"}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="收起右侧栏"
                title="收起"
                className="task-icon-button bot-rail-mobile-close"
              >
                <X size={16} />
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
        ) : worklogOpen ? (
          <>
            <div className="task-panel-bar bot-rail-bar bot-rail-subbar">
              <button type="button" className="bot-text-button bot-rail-back" onClick={onCloseWorklog}>
                ← 返回
              </button>
              <div className="bot-rail-bar-title">
                <span>工作记录</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="收起右侧栏"
                title="收起"
                className="task-icon-button bot-rail-mobile-close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="bot-rail-body" data-testid="bot-worklog-view">
              <div className="bot-worklog-filters" role="tablist" aria-label="工作记录筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={worklogFilter === "all"}
                  onClick={() => setWorklogFilter("all")}
                >
                  全部
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={worklogFilter === "deliveries"}
                  onClick={() => setWorklogFilter("deliveries")}
                >
                  交付
                  <span className="bot-rail-tab-count">{deliveries.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={worklogFilter === "closed"}
                  onClick={() => setWorklogFilter("closed")}
                >
                  已结束
                  <span className="bot-rail-tab-count">{closedTasks.length}</span>
                </button>
              </div>

              {deliveries.length === 0 && closedTasks.length === 0 ? (
                <div className="bot-rail-calm-empty" data-testid="bot-worklog-empty">
                  <span className="bot-rail-calm-icon" data-tone="muted">
                    <FileText size={20} aria-hidden="true" />
                  </span>
                  <h3>还没有工作记录</h3>
                  <p>任务完成后，交付结论和已结束的记录会归档在这里。</p>
                </div>
              ) : (
                <>
                  {(worklogFilter === "all" || worklogFilter === "deliveries") && (
                    <section className="bot-rail-section" aria-label="交付记录">
                      <div className="bot-rail-section-head">
                        <h2>交付</h2>
                        <span className="bot-rail-section-count">{deliveries.length}</span>
                      </div>
                      {deliveries.length === 0 ? (
                        <div className="bot-rail-empty-card" data-testid="bot-deliveries-empty">
                          <FileText size={18} aria-hidden="true" />
                          <p>任务完成后，结论和文件交付会出现在这里。</p>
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
                    </section>
                  )}

                  {(worklogFilter === "all" || worklogFilter === "closed") && (
                    <section className="bot-rail-section" aria-label="已结束的任务">
                      <div className="bot-rail-section-head">
                        <h2>已结束</h2>
                        <span className="bot-rail-section-count">{closedTasks.length}</span>
                      </div>
                      {closedTasks.length === 0 ? (
                        <div className="bot-rail-empty-card">
                          <p>还没有已结束的任务。</p>
                        </div>
                      ) : (
                        <RailTaskList
                          tasks={closedTasks}
                          toggled={toggled}
                          onToggle={toggleGroup}
                          conversations={conversations}
                          onSelectTask={onSelectTask}
                        />
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="bot-rail-bar bot-rail-bar-muse">
              <div className="bot-rail-pill-tabs" role="tablist" aria-label="金乌右侧栏" onKeyDown={handleTabKeyDown}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "tasks"}
                  data-testid="bot-rail-tab-tasks"
                  onClick={() => onTab("tasks")}
                >
                  <ClipboardCheck size={15} aria-hidden="true" />
                  <span>任务</span>
                  <span className="bot-rail-tab-count" title="进行中的任务，每组实验计一次">{openTasks.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "memory"}
                  data-testid="bot-rail-tab-memory"
                  onClick={() => onTab("memory")}
                >
                  <Lightbulb size={15} aria-hidden="true" />
                  <span>记忆</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "files"}
                  data-testid="bot-rail-tab-files"
                  onClick={() => onTab("files")}
                >
                  <Folder size={15} aria-hidden="true" />
                  <span>文件</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="收起右侧栏"
                title="收起"
                className="task-icon-button bot-rail-mobile-close"
              >
                <X size={16} />
              </button>
            </div>
            <div className={`bot-rail-body${tab === "files" ? " bot-rail-body-files" : ""}`} role="tabpanel">
              {tab === "tasks" && (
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
                  {openTasks.length === 0 ? (
                    <div className="bot-rail-empty-wrap">
                      <div className="bot-rail-calm-empty" data-testid="bot-tasks-empty">
                        <span className="bot-rail-calm-icon" data-tone="ok">
                          <CircleCheck size={22} aria-hidden="true" />
                        </span>
                        <h3>没有等你的事，也没有在做的活</h3>
                        <p>在对话里给 金乌 派活，或由定时任务自动触发。</p>
                      </div>
                      <button
                        type="button"
                        className="bot-rail-empty-create"
                        data-bot-create-task
                        onClick={onCreateTask}
                      >
                        <Plus size={13} aria-hidden="true" />
                        <span>新建任务</span>
                      </button>
                    </div>
                  ) : (
                    <section className="bot-rail-section" aria-label="进行中的任务">
                      <div className="bot-rail-section-head">
                        <h2>进行中</h2>
                        <span className="bot-rail-section-count">{openTasks.length}</span>
                        <button
                          type="button"
                          className="bot-rail-inline-create"
                          data-bot-create-task
                          onClick={onCreateTask}
                          title="新建任务"
                        >
                          <Plus size={12} aria-hidden="true" />
                          <span>新建</span>
                        </button>
                      </div>
                      <RailTaskList
                        tasks={openTasks}
                        conversations={conversations}
                        onSelectTask={onSelectTask}
                        toggled={toggled}
                        onToggle={toggleGroup}
                      />
                    </section>
                  )}
                </>
              )}
              {tab === "memory" && <BotMemorySidebar botInfo={botInfo} onOpenFullMemory={onOpenFullMemory} />}
              {tab === "files" && (
                <BotFilesTab deliveries={deliveries} onSelectTask={onSelectTask} />
              )}
            </div>
            <footer className="bot-rail-footer">
              <span className="bot-rail-footer-summary" data-testid="bot-rail-footer-summary">
                {footerSummary}
              </span>
              <button
                type="button"
                className="bot-rail-worklog-btn"
                data-testid="bot-rail-worklog-btn"
                onClick={onOpenWorklog}
              >
                <span>工作记录</span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </footer>
          </>
        )}
        </SidebarBody>
      </div>
    </aside>
  );
}
