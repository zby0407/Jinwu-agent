"use client";

import { stripSwarmPrefix } from "@/lib/taskLink";
import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Ellipsis,
  Folder,
  FolderOpen,
  FolderPlus,
  LoaderCircle as Loader2,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Telescope,
  Trash as Trash2,
  X,
} from "@/components/kubai-icons";
import { useQueryState } from "nuqs";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatFullTime } from "@/lib/time";
import type { ThreadItem } from "@/app/hooks/useThreads";
import type { BotInfo } from "@/lib/bot";
import {
  useThreads,
  deleteThread,
  renameThread,
  pinThread,
  regenerateThreadTitle,
} from "@/app/hooks/useThreads";
import {
  useActiveProjectId,
  useProjects,
  type ProjectItem,
} from "@/app/hooks/useProjects";
import {
  EmptyThreadTitleContextError,
  supportsThreadTitleCoordination,
  ThreadTitleCoordinationUnavailableError,
} from "@/lib/threadTitleOperations";
import { getThreadAutoApprove } from "@/lib/autoApprove";
import {
  DEFAULT_PROJECT_ID,
  projectIdFromWorkspacePath,
  setActiveProjectId,
} from "@/lib/projectSelection";
import {
  DeleteProjectDialog,
  ProjectEditorDialog,
} from "@/app/components/ProjectDialogs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { useRuntimeStatus } from "@/providers/ClientProvider";

type StatusFilter = "all" | "idle" | "busy" | "interrupted" | "error";

type SortOrder = "time" | "workspace" | "status";

const PROJECT_PREVIEW_SIZE = 7;
const SORT_STORAGE_KEY = "jw-thread-sort";
const COLLAPSED_PROJECTS_STORAGE_KEY = "jw-collapsed-projects";

/** Read the persisted sidebar sort; SSR renders with the "workspace" default. */
function readStoredSortOrder(): SortOrder | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SORT_STORAGE_KEY);
    return raw === "time" || raw === "workspace" || raw === "status" ? raw : null;
  } catch {
    return null;
  }
}

function readStoredCollapsedProjects(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(COLLAPSED_PROJECTS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === "string"));
    }
  } catch {
    // Corrupt/unavailable storage → fall back to all expanded.
  }
  return new Set();
}

function writeStoredCollapsedProjects(collapsed: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    if (collapsed.size === 0) {
      localStorage.removeItem(COLLAPSED_PROJECTS_STORAGE_KEY);
    } else {
      localStorage.setItem(
        COLLAPSED_PROJECTS_STORAGE_KEY,
        JSON.stringify(Array.from(collapsed))
      );
    }
  } catch {
    // Non-fatal storage error.
  }
}

/** Threads whose workspace path predates the project layout. */
const UNASSIGNED_PROJECT_KEY = "__none__";

const GROUP_LABELS = {
  interrupted: "需要处理",
  today: "今天",
  yesterday: "昨天",
  week: "本周",
  older: "更早",
} as const;

const STATUS_COLORS: Record<ThreadItem["status"], string> = {
  idle: "bg-green-500",
  busy: "bg-blue-500",
  interrupted: "bg-orange-500",
  error: "bg-red-600",
};

const STATUS_LABELS: Record<ThreadItem["status"], string> = {
  idle: "空闲",
  busy: "运行中",
  interrupted: "已中断",
  error: "错误",
};

function getThreadColor(status: ThreadItem["status"]): string {
  return STATUS_COLORS[status] ?? "bg-gray-400";
}

function StatusFilterItem({
  status,
  label,
  badge,
}: {
  status: ThreadItem["status"];
  label: string;
  badge?: number;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={cn(
          "inline-block size-2 rounded-full",
          getThreadColor(status)
        )}
      />
      {label}
      {badge !== undefined && badge > 0 && (
        <span className="ml-1 inline-flex items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-bold leading-none text-white">
          {badge}
        </span>
      )}
    </span>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center p-8 text-center">
      <p className="text-sm text-red-600">加载研究会话失败</p>
      <p className="mt-1 text-xs text-muted-foreground">{message}</p>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: 5 }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-16 w-full"
        />
      ))}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center p-8 text-center">
      <MessageSquare className="mb-2 h-12 w-12 text-gray-300" />
      <p className="text-sm text-muted-foreground">暂无研究会话</p>
    </div>
  );
}

const rowActionClass =
  "grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-hover)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const menuItemClass =
  "flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 outline-none data-[highlighted]:bg-[var(--surface-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

function ThreadRow({
  thread,
  selected,
  pinBusy,
  menuContainer,
  projectLabel,
  showProjectBadge = true,
  onSelect,
  onPin,
  onRename,
  onRegenerateTitle,
  onDelete,
  titleBusy,
}: {
  thread: ThreadItem;
  selected: boolean;
  pinBusy: boolean;
  menuContainer: HTMLDivElement | null;
  projectLabel?: string | null;
  showProjectBadge?: boolean;
  onSelect: () => void;
  onPin: () => void;
  onRename: (trigger: HTMLButtonElement | null) => void;
  onRegenerateTitle: () => void;
  onDelete: (trigger: HTMLButtonElement | null) => void;
  titleBusy: boolean;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const displayTitle = stripSwarmPrefix(thread.title);
  const pinLabel = thread.pinned ? "取消置顶" : "置顶";
  const PinMenuIcon = thread.pinned ? PinOff : Pin;
  const titleGenerating =
    titleBusy || thread.titleGenerationStatus === "pending";
  const cannotRegenerateTitle =
    thread.status === "busy" ||
    titleBusy ||
    !supportsThreadTitleCoordination();

  function openDialog(onOpen: typeof onRename) {
    openingDialog.current = true;
    onOpen(moreRef.current);
  }

  return (
    <div className="thread-list-row group relative min-w-0">
      <button
        type="button"
        onClick={onSelect}
        title={`${displayTitle} · ${formatFullTime(thread.updatedAt)}`}
        aria-current={selected}
        className={cn(
          "thread-list-open flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pl-2.5 text-left text-[13px] leading-snug transition-colors duration-150",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          selected
            ? "bg-[var(--surface-active)] font-medium text-foreground"
            : "text-foreground/85 group-hover:bg-[var(--surface-hover)] group-hover:text-foreground"
        )}
      >
        <span className="thread-list-title min-w-0 flex-1 overflow-hidden whitespace-nowrap">
          {displayTitle}
        </span>
        {showProjectBadge && projectLabel && (
          <span
            title={`项目工作区：${projectLabel}`}
            className="hidden max-w-24 shrink-0 truncate rounded-full border border-border/60 bg-muted/50 px-1.5 py-px text-[10px] leading-4 text-muted-foreground group-hover:inline sm:inline"
          >
            {projectLabel}
          </span>
        )}
        {thread.status !== "idle" && (
          <span
            role="img"
            aria-label={`状态：${STATUS_LABELS[thread.status]}`}
            title={`状态：${STATUS_LABELS[thread.status]}`}
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              getThreadColor(thread.status)
            )}
          />
        )}
      </button>
      <div className="thread-list-actions absolute inset-y-0 right-1 flex items-center gap-0.5 transition-opacity duration-150">
        <button
          type="button"
          aria-label={`${pinLabel}“${displayTitle}”`}
          aria-pressed={thread.pinned}
          title={pinLabel}
          onClick={onPin}
          disabled={pinBusy}
          className={cn(rowActionClass, thread.pinned && "text-[var(--brand)]")}
        >
          <Pin
            className={cn("size-3.5", thread.pinned && "fill-current")}
            aria-hidden="true"
          />
        </button>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger
            ref={moreRef}
            aria-label={`更多会话操作“${displayTitle}”`}
            title="更多"
            className={cn(
              rowActionClass,
              "focus-visible:[--tw-ring-color:#2563eb]",
              "data-[state=open]:bg-[var(--surface-active)] data-[state=open]:text-foreground"
            )}
          >
            <Ellipsis className="size-4" aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={menuContainer}>
            <DropdownMenu.Content
              align="end"
              sideOffset={5}
              collisionPadding={8}
              hideWhenDetached
              onCloseAutoFocus={(event) => {
                if (openingDialog.current) event.preventDefault();
                openingDialog.current = false;
              }}
              className="z-[60] min-w-32 rounded-xl border border-[var(--canvas-border)] bg-[var(--canvas-bg)] p-1 text-[13px] text-foreground shadow-lg"
            >
              <DropdownMenu.Item
                className={menuItemClass}
                onSelect={onPin}
                disabled={pinBusy}
              >
                <PinMenuIcon className="size-3.5" aria-hidden="true" />
                {pinLabel}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItemClass}
                onSelect={onRegenerateTitle}
                disabled={pinBusy || cannotRegenerateTitle}
                title={
                  thread.status === "busy"
                    ? "会话运行中，暂时无法重新生成标题。"
                    : !supportsThreadTitleCoordination()
                      ? "当前浏览器不支持安全的跨标签页标题操作。"
                    : thread.titleGenerationStatus === "pending" && !titleBusy
                      ? "标题正在生成；仍可手动重新生成。"
                    : undefined
                }
              >
                {titleGenerating ? (
                  <Loader2
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                )}
                重新生成标题
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItemClass}
                onSelect={() => openDialog(onRename)}
                disabled={pinBusy}
              >
                <Pencil className="size-3.5" aria-hidden="true" />
                重命名
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={cn(
                  menuItemClass,
                  "text-red-600 data-[highlighted]:bg-red-500/10 dark:text-red-400"
                )}
                onSelect={() => openDialog(onDelete)}
                disabled={pinBusy}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                删除
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {titleGenerating ? "正在生成标题。" : ""}
      </span>
    </div>
  );
}

function ProjectThreadRows({
  projectName,
  threads,
  renderThread,
}: {
  projectName: string;
  threads: ThreadItem[];
  renderThread: (thread: ThreadItem) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const remaining = threads.length - PROJECT_PREVIEW_SIZE;
  const visibleThreads = expanded
    ? threads
    : threads.slice(0, PROJECT_PREVIEW_SIZE);

  return (
    <>
      {visibleThreads.map(renderThread)}
      {remaining > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`${expanded ? "收起" : "展开"}“${projectName}”的更多会话`}
          onClick={() => setExpanded((value) => !value)}
          className="flex h-7 w-full items-center gap-1.5 rounded-md px-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-[var(--surface-hover)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0 transition-transform",
              expanded && "rotate-180"
            )}
          />
          {expanded ? "收起" : `展开其余 ${remaining} 个会话`}
        </button>
      )}
    </>
  );
}

function ProjectFolderRow({
  project,
  threadCount,
  isActive,
  isViewingHome,
  collapsed,
  menuContainer,
  onToggleCollapse,
  onOpenProjectHome,
  onNewChatInProject,
  onSetDefaultProject,
  onManageProjects,
  onDeleteProject,
  children,
}: {
  project: ProjectItem;
  threadCount: number;
  isActive: boolean;
  isViewingHome?: boolean;
  collapsed: boolean;
  menuContainer: HTMLDivElement | null;
  onToggleCollapse: () => void;
  onOpenProjectHome?: () => void;
  onNewChatInProject: () => void;
  onSetDefaultProject: () => void;
  onManageProjects?: () => void;
  onDeleteProject: (trigger: HTMLButtonElement | null) => void;
  children: React.ReactNode;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);

  return (
    <div className="mb-1.5">
      <div
        className={cn(
          "thread-list-row group relative flex min-w-0 items-center rounded-lg transition-colors duration-150",
          isViewingHome
            ? "bg-[var(--surface-active)]"
            : "hover:bg-[var(--surface-hover)]"
        )}
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? "展开" : "折叠"}项目“${project.name}”会话列表`}
          title={collapsed ? "展开会话列表" : "折叠会话列表"}
          onClick={onToggleCollapse}
          className="ml-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground/75 transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-white/[0.06]"
        >
          <ChevronRight
            className={cn(
              "size-3.5 transition-transform duration-150",
              !collapsed && "rotate-90"
            )}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          aria-current={isViewingHome ? "page" : undefined}
          onClick={onOpenProjectHome ?? onToggleCollapse}
          title={
            onOpenProjectHome
              ? `打开课题主页：${project.name}${project.description ? ` · ${project.description}` : ""}`
              : project.description || project.name
          }
          className={cn(
            "thread-list-open flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg pl-1 text-left text-[12px] font-medium transition-colors duration-150",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            isViewingHome || isActive
              ? "text-foreground"
              : "text-muted-foreground group-hover:text-foreground"
          )}
        >
          {collapsed ? (
            <Folder
              className={cn(
                "size-3.5 shrink-0",
                isActive || isViewingHome ? "text-[var(--brand)]" : "text-muted-foreground"
              )}
              aria-hidden="true"
            />
          ) : (
            <FolderOpen
              className={cn(
                "size-3.5 shrink-0",
                isActive || isViewingHome ? "text-[var(--brand)]" : "text-muted-foreground"
              )}
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
          {project.isDefault && (
            <span className="shrink-0 rounded border border-border/70 bg-muted/50 px-1 py-px text-[10px] font-normal leading-3.5 text-muted-foreground">
              默认
            </span>
          )}
          {isActive && (
            <span
              role="img"
              aria-label="当前新会话默认项目"
              title="当前新会话默认项目"
              className="size-1.5 shrink-0 rounded-full bg-[var(--brand)]"
            />
          )}
          <span className="project-folder-count shrink-0 pr-0.5 text-[11px] font-normal tabular-nums text-muted-foreground/75">
            {threadCount}
          </span>
        </button>
        <div className="thread-list-actions absolute inset-y-0 right-1 flex items-center gap-0.5 transition-opacity duration-150">
          <button
            type="button"
            aria-label={`在项目“${project.name}”中新建会话`}
            title="在此项目新建会话"
            onClick={onNewChatInProject}
            className={rowActionClass}
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </button>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger
              ref={moreRef}
              aria-label={`更多项目操作“${project.name}”`}
              title="更多项目操作"
              className={cn(
                rowActionClass,
                "data-[state=open]:bg-[var(--surface-active)] data-[state=open]:text-foreground"
              )}
            >
              <Ellipsis className="size-4" aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal container={menuContainer}>
              <DropdownMenu.Content
                align="end"
                sideOffset={5}
                collisionPadding={8}
                hideWhenDetached
                onCloseAutoFocus={(event) => {
                  if (openingDialog.current) event.preventDefault();
                  openingDialog.current = false;
                }}
                className="z-[60] min-w-36 rounded-xl border border-[var(--canvas-border)] bg-[var(--canvas-bg)] p-1 text-[13px] text-foreground shadow-lg"
              >
                {onOpenProjectHome && (
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={onOpenProjectHome}
                  >
                    <FolderOpen className="size-3.5" aria-hidden="true" />
                    打开课题主页
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  className={menuItemClass}
                  onSelect={onNewChatInProject}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  在此项目新建会话
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={menuItemClass}
                  disabled={isActive}
                  onSelect={onSetDefaultProject}
                >
                  <Check className="size-3.5" aria-hidden="true" />
                  {isActive ? "当前默认项目" : "设为当前默认项目"}
                </DropdownMenu.Item>
                {onManageProjects && (
                  <DropdownMenu.Item
                    className={menuItemClass}
                    onSelect={onManageProjects}
                  >
                    <Settings className="size-3.5" aria-hidden="true" />
                    管理项目
                  </DropdownMenu.Item>
                )}
                {!project.isDefault && (
                  <>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item
                      className={cn(
                        menuItemClass,
                        "text-red-600 data-[highlighted]:bg-red-500/10 dark:text-red-400"
                      )}
                      onSelect={() => {
                        openingDialog.current = true;
                        onDeleteProject(moreRef.current);
                      }}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      删除项目
                    </DropdownMenu.Item>
                  </>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {!collapsed && children}
    </div>
  );
}

interface ThreadListProps {
  onThreadSelect: (id: string) => void;
  onClose?: () => void;
  onNewChat?: () => void;
  onNewChatInProject?: (projectId: string) => void;
  onOpenProjectHome?: (projectId: string) => void;
  onManageProjects?: () => void;
  onMutateReady?: (mutate: (() => void) | null) => void;
  onInterruptCountChange?: (count: number) => void;
  botInfo?: BotInfo | null;
  onOpenBot?: () => void;
}

export function ThreadList({
  onThreadSelect,
  onClose,
  onNewChat,
  onNewChatInProject,
  onOpenProjectHome,
  onManageProjects,
  onMutateReady,
  onInterruptCountChange,
  botInfo,
  onOpenBot,
}: ThreadListProps) {
  const [currentThreadId, setThreadId] = useQueryState("threadId");
  const [view, setView] = useQueryState("view");
  const [currentProjectId] = useQueryState("projectId");
  const { backendReady, elapsedMs, agentRuntime } = useRuntimeStatus();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("workspace");
  const [search, setSearch] = useState("");
  const [renameTarget, setRenameTarget] = useState<ThreadItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ThreadItem | null>(null);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [deleteProjectTarget, setDeleteProjectTarget] =
    useState<ProjectItem | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(
    () => new Set()
  );
  const [actionBusy, setActionBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [pinBusyIds, setPinBusyIds] = useState<Set<string>>(() => new Set());
  const [titleBusyIds, setTitleBusyIds] = useState<Set<string>>(() => new Set());
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);

  const { projects, isValidating: projectsValidating } = useProjects(backendReady);
  const [activeProjectId] = useActiveProjectId();
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  // Reconcile a stale localStorage project selection once projects are settled.
  useEffect(() => {
    if (
      !projectsValidating &&
      projects.length > 0 &&
      activeProjectId !== DEFAULT_PROJECT_ID &&
      !projectById.has(activeProjectId)
    ) {
      setActiveProjectId(DEFAULT_PROJECT_ID);
    }
  }, [activeProjectId, projectById, projects.length, projectsValidating]);

  const projectDisplayName = useCallback(
    (projectId: string | null) => {
      if (!projectId) return null;
      return projectById.get(projectId)?.name ?? projectId;
    },
    [projectById]
  );

  const threads = useThreads({
    enabled: backendReady,
    status: statusFilter === "all" ? undefined : statusFilter,
    loadAll: sortOrder === "workspace",
    watchTitles: true,
    runtime: agentRuntime,
  });

  // Dedupe by id, keeping the first occurrence — page 0 wins, so the freshest
  // `updated_at` survives. Without this, a thread whose `updated_at` advances
  // mid-run (every agent step persists) appears in page 0 with the new value
  // AND in a stale page 1+ with the old value, getting bucketed into both
  // "Today" and "This Week" simultaneously. `revalidateFirstPage: true` in
  // useThreads.ts keeps page 0 fresh but leaves later pages cached.
  const flattened = useMemo(() => {
    const seen = new Set<string>();
    const out: ThreadItem[] = [];
    for (const t of threads.data?.flat() ?? []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      out.push(t);
    }
    return out;
  }, [threads.data]);

  // The bot conversation has its own fixed entry above; keep it out of the
  // regular session list even when the runtime reports it as an ordinary row.
  const withoutBot = useMemo(
    () => flattened.filter((t) => t.kind !== "bot" && t.id !== botInfo?.thread_id),
    [botInfo?.thread_id, flattened]
  );

  // Client-side filter of the loaded threads by title.
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return withoutBot;
    return withoutBot.filter((t) => t.title.toLowerCase().includes(q));
  }, [withoutBot, search]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const interval = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  // Restore the persisted sort and collapsed folders after mount so SSR and
  // the first client render agree on the default.
  useEffect(() => {
    const stored = readStoredSortOrder();
    if (stored) setSortOrder(stored);
    setCollapsedProjects(readStoredCollapsedProjects());
  }, []);

  const applySortOrder = useCallback((order: SortOrder) => {
    setSortOrder(order);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, order);
    } catch {
      // Private-mode/quota failures keep the choice for this page load only.
    }
  }, []);

  const toggleProjectCollapsed = useCallback((projectKey: string) => {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectKey)) next.delete(projectKey);
      else next.add(projectKey);
      writeStoredCollapsedProjects(next);
      return next;
    });
  }, []);

  const isLoadingMore =
    threads.size > 0 && threads.data?.[threads.size - 1] == null;
  const isEmpty = threads.data?.at(0)?.length === 0;
  const isReachingEnd = isEmpty || (threads.data?.at(-1)?.length ?? 0) < 20;

  // Pinned threads float to a dedicated "已置顶" section at the top, sorted
  // newest-first (same order as the time groups below). `filtered` already
  // arrives sorted by updated_at desc from the backend.
  const pinned = useMemo(() => filtered.filter((t) => t.pinned), [filtered]);

  // A thread belongs in "Requiring Attention" when its interrupt actually needs
  // the user. Single source of truth for both the bucket and the count badge.
  const needsAttention = useCallback(
    (thread: ThreadItem): boolean => {
      if (thread.needsUserInput) return true;
      if (thread.status !== "interrupted") return false;
      const willAutoResume =
        thread.id === currentThreadId && getThreadAutoApprove(thread.id);
      return !willAutoResume;
    },
    [currentThreadId]
  );

  // Split non-pinned threads into attention + remaining.
  const { attentionThreads, restThreads } = useMemo(() => {
    const attention: ThreadItem[] = [];
    const rest: ThreadItem[] = [];
    for (const thread of filtered) {
      if (thread.pinned) continue;
      (needsAttention(thread) ? attention : rest).push(thread);
    }
    return { attentionThreads: attention, restThreads: rest };
  }, [filtered, needsAttention]);

  const isFilteredView = Boolean(search.trim()) || statusFilter !== "all";
  const hasProjectFolders =
    sortOrder === "workspace" && !isFilteredView && projects.length > 0;

  const projectGroups = useMemo(() => {
    if (sortOrder !== "workspace") return [];
    const byProject = new Map<string, ThreadItem[]>();
    for (const thread of restThreads) {
      const key =
        projectIdFromWorkspacePath(thread.cwd) ?? UNASSIGNED_PROJECT_KEY;
      const bucket = byProject.get(key);
      if (bucket) bucket.push(thread);
      else byProject.set(key, [thread]);
    }

    const realKeys = new Set<string>();
    if (!isFilteredView) {
      for (const project of projects) {
        realKeys.add(project.id);
      }
    }
    for (const key of byProject.keys()) {
      if (key !== UNASSIGNED_PROJECT_KEY) realKeys.add(key);
    }

    const resolveProject = (id: string): ProjectItem =>
      projectById.get(id) ?? {
        id,
        name: id,
        description: "",
        createdAt: "",
        runs: 0,
        isDefault: id === DEFAULT_PROJECT_ID,
      };

    const sortedRealKeys = [...realKeys].sort((a, b) => {
      const pa = resolveProject(a);
      const pb = resolveProject(b);
      if (pa.isDefault !== pb.isDefault) return pa.isDefault ? -1 : 1;
      return pa.name.localeCompare(pb.name, "zh-CN") || a.localeCompare(b);
    });

    const groups: Array<{
      key: string;
      project: ProjectItem | null;
      threads: ThreadItem[];
    }> = [];

    for (const key of sortedRealKeys) {
      const bucket = byProject.get(key) ?? [];
      if (isFilteredView && bucket.length === 0) continue;
      groups.push({
        key,
        project: resolveProject(key),
        threads: bucket,
      });
    }

    const unassigned = byProject.get(UNASSIGNED_PROJECT_KEY) ?? [];
    if (unassigned.length > 0) {
      groups.push({
        key: UNASSIGNED_PROJECT_KEY,
        project: null,
        threads: unassigned,
      });
    }

    return groups;
  }, [isFilteredView, projectById, projects, restThreads, sortOrder]);

  // Flat sections for "time" and "status" sort modes (plus "attention" header).
  const sections = useMemo(() => {
    const out: Array<{ key: string; label: string; threads: ThreadItem[] }> = [];
    if (attentionThreads.length > 0) {
      out.push({
        key: "attention",
        label: GROUP_LABELS.interrupted,
        threads: attentionThreads,
      });
    }
    if (sortOrder === "workspace") {
      return out;
    }

    if (sortOrder === "status") {
      const statusOrder: ThreadItem["status"][] = [
        "busy",
        "error",
        "interrupted",
        "idle",
      ];
      for (const status of statusOrder) {
        const list = restThreads.filter((t) => t.status === status);
        if (list.length > 0) {
          out.push({ key: status, label: STATUS_LABELS[status], threads: list });
        }
      }
      return out;
    }

    const buckets: Record<
      Exclude<keyof typeof GROUP_LABELS, "interrupted">,
      ThreadItem[]
    > = { today: [], yesterday: [], week: [], older: [] };
    for (const thread of restThreads) {
      const diff = now.getTime() - thread.updatedAt.getTime();
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));

      if (days === 0) {
        buckets.today.push(thread);
      } else if (days === 1) {
        buckets.yesterday.push(thread);
      } else if (days < 7) {
        buckets.week.push(thread);
      } else {
        buckets.older.push(thread);
      }
    }

    for (const key of Object.keys(buckets) as Array<keyof typeof buckets>) {
      if (buckets[key].length > 0) {
        out.push({ key, label: GROUP_LABELS[key], threads: buckets[key] });
      }
    }
    return out;
  }, [attentionThreads, now, restThreads, sortOrder]);

  const interruptedCount = useMemo(() => {
    return flattened.filter(needsAttention).length;
  }, [flattened, needsAttention]);

  const mutateRef = useRef(threads.mutate);
  useEffect(() => {
    mutateRef.current = threads.mutate;
  }, [threads.mutate]);

  const mutateFn = useCallback(() => {
    mutateRef.current();
  }, []);

  useEffect(() => {
    window.addEventListener("jw-thread-list-refresh", mutateFn);
    return () => window.removeEventListener("jw-thread-list-refresh", mutateFn);
  }, [mutateFn]);

  useEffect(() => {
    onMutateReady?.(mutateFn);
    return () => onMutateReady?.(null);
  }, [onMutateReady, mutateFn]);

  useEffect(() => {
    onInterruptCountChange?.(interruptedCount);
  }, [interruptedCount, onInterruptCountChange]);

  const actionBusyRef = useRef(false);
  const pinBusyIdsRef = useRef<Set<string>>(new Set());
  const titleBusyIdsRef = useRef<Set<string>>(new Set());

  const newChatRef = useRef<HTMLButtonElement>(null);
  const newProjectButtonRef = useRef<HTMLButtonElement>(null);
  const dialogTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingDeleteFocusRef = useRef(false);

  const restoreDialogFocus = (event: Event) => {
    event.preventDefault();
    const trigger = dialogTriggerRef.current;
    dialogTriggerRef.current = null;
    if (trigger?.isConnected && !pendingDeleteFocusRef.current) {
      trigger.focus();
    } else {
      newChatRef.current?.focus();
    }
    pendingDeleteFocusRef.current = false;
  };

  const startChatInProject = useCallback(
    (projectId: string) => {
      setActiveProjectId(projectId);
      if (onNewChatInProject) {
        onNewChatInProject(projectId);
      } else if (onNewChat) {
        onNewChat();
      } else {
        setThreadId(null);
        setView(null);
      }
      onClose?.();
    },
    [onClose, onNewChat, onNewChatInProject, setThreadId, setView]
  );

  const submitRename = async () => {
    if (!renameTarget || actionBusyRef.current) return;
    const title = renameValue.trim();
    if (!title || title === renameTarget.title) {
      setRenameTarget(null);
      return;
    }
    actionBusyRef.current = true;
    setActionBusy(true);
    try {
      await renameThread(
        renameTarget.id,
        title,
        agentRuntime ?? "codex"
      );
      setRenameTarget(null);
    } catch {
      toast.error("重命名失败，请重试。");
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || actionBusyRef.current) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    try {
      await deleteThread(deleteTarget.id);
      if (currentThreadId === deleteTarget.id) {
        if (onNewChat) {
          onNewChat();
        } else {
          setThreadId(null);
          setView(null);
        }
      }
      pendingDeleteFocusRef.current = true;
      setDeleteTarget(null);
      mutateFn();
    } catch {
      toast.error("删除失败，请重试。");
    } finally {
      actionBusyRef.current = false;
      setActionBusy(false);
    }
  };

  const togglePin = async (thread: ThreadItem) => {
    if (pinBusyIdsRef.current.has(thread.id)) return;
    pinBusyIdsRef.current.add(thread.id);
    setPinBusyIds((current) => {
      const next = new Set(current);
      next.add(thread.id);
      return next;
    });
    try {
      await pinThread(thread.id, !thread.pinned);
      await mutateRef.current();
    } catch {
      toast.error(
        thread.pinned ? "取消置顶失败，请重试。" : "置顶失败，请重试。"
      );
    } finally {
      pinBusyIdsRef.current.delete(thread.id);
      setPinBusyIds((current) => {
        const next = new Set(current);
        next.delete(thread.id);
        return next;
      });
    }
  };

  const regenerateTitle = async (thread: ThreadItem) => {
    if (
      titleBusyIdsRef.current.has(thread.id) ||
      thread.status === "busy"
    ) {
      return;
    }
    titleBusyIdsRef.current.add(thread.id);
    setTitleBusyIds((current) => new Set(current).add(thread.id));
    try {
      const updated = await regenerateThreadTitle(
        thread.id,
        agentRuntime ?? "codex"
      );
      if (updated) {
        toast.success("标题已重新生成。");
      } else {
        toast.info("标题没有变化，当前标题已保留。");
      }
    } catch (error) {
      if (error instanceof EmptyThreadTitleContextError) {
        toast.info(error.message);
      } else if (error instanceof ThreadTitleCoordinationUnavailableError) {
        toast.error(error.message);
      } else {
        toast.error("标题重新生成失败，原标题已保留。");
      }
    } finally {
      titleBusyIdsRef.current.delete(thread.id);
      setTitleBusyIds((current) => {
        const next = new Set(current);
        next.delete(thread.id);
        return next;
      });
    }
  };

  const renderThreadCard = (thread: ThreadItem, showProjectBadge = true) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      selected={currentThreadId === thread.id}
      pinBusy={pinBusyIds.has(thread.id)}
      titleBusy={titleBusyIds.has(thread.id)}
      menuContainer={menuContainer}
      projectLabel={projectDisplayName(projectIdFromWorkspacePath(thread.cwd))}
      showProjectBadge={showProjectBadge}
      onSelect={() => onThreadSelect(thread.id)}
      onPin={() => togglePin(thread)}
      onRegenerateTitle={() => void regenerateTitle(thread)}
      onRename={(trigger) => {
        dialogTriggerRef.current = trigger;
        setRenameTarget(thread);
        setRenameValue(thread.title);
      }}
      onDelete={(trigger) => {
        dialogTriggerRef.current = trigger;
        setDeleteTarget(thread);
      }}
    />
  );

  const showEmptyState =
    !threads.error &&
    !threads.isLoading &&
    filtered.length === 0 &&
    !search.trim() &&
    !hasProjectFolders;

  const showSearchEmptyState =
    !threads.error &&
    !threads.isLoading &&
    threads.data &&
    !isEmpty &&
    Boolean(search.trim()) &&
    filtered.length === 0;

  const showThreadListContent =
    !threads.error &&
    ((!isEmpty && filtered.length > 0) ||
      (!threads.isLoading && hasProjectFolders));

  return (
    <div ref={setMenuContainer} className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex flex-shrink-0 flex-col gap-1.5 px-2.5 pb-1.5 pt-2.5">
        <button
          ref={newChatRef}
          type="button"
          onClick={() => {
            if (onNewChat) {
              onNewChat();
            } else {
              setThreadId(null);
              setView(null);
            }
            onClose?.();
          }}
          className="flex h-8 w-full shrink-0 items-center gap-2 rounded-lg border border-black/[0.1] bg-gradient-to-b from-white to-[#f6f7f9] px-2.5 text-left text-[13px] font-medium text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(15,23,42,0.06)] transition-[background,border-color,box-shadow,transform] duration-150 hover:border-black/[0.16] active:translate-y-[0.5px] active:shadow-[inset_0_1.5px_2.5px_rgba(15,23,42,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:border-white/[0.1] dark:from-[#232734] dark:to-[#1a1d27] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_1px_2px_rgba(0,0,0,0.35)]"
        >
          <Telescope
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          开始新实验
        </button>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            name="research-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索研究会话…"
            aria-label="搜索研究会话"
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-lg border border-black/[0.06] bg-white/70 py-1 pl-8 pr-7 text-[13px] outline-none transition-colors placeholder:text-muted-foreground/80 focus:border-black/[0.15] focus:bg-white focus-visible:ring-2 focus-visible:ring-ring/20 dark:border-white/[0.08] dark:bg-white/[0.05] dark:focus:bg-white/[0.08]"
          />
          {search && (
            <button
              type="button"
              aria-label="清除研究会话搜索"
              onClick={() => setSearch("")}
              className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X
                className="size-3"
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-0.5 px-2.5 pb-1">
        <button type="button" aria-current={view === "bot" ? "page" : undefined} onClick={() => { if (onOpenBot) { onOpenBot(); } else { void setView("bot"); } onClose?.(); }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-[var(--surface-hover)] aria-[current=page]:bg-[var(--surface-active)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <Image src="/jw-logo.jpg" alt="" width={16} height={16} className="size-4 shrink-0 rounded-full object-cover" />
          <span className="min-w-0 flex-1 truncate">金乌 bot</span>
          {botInfo?.paused ? <span className="bot-entry-status" data-status="paused">已暂停</span>
            : botInfo && botInfo.status !== "idle" ? <span className="bot-entry-status" data-status={botInfo.status}>{botInfo.status === "busy" ? "运行中" : botInfo.status === "interrupted" ? "待确认" : "异常"}</span>
            : <span className="bot-entry-dot" data-status={botInfo?.status ?? "idle"} aria-hidden="true" />}
          <span className="sr-only">{botInfo?.paused ? "已暂停" : botInfo ? { busy: "正在运行", interrupted: "等待确认", error: "连接异常", idle: "空闲" }[botInfo.status] : "正在连接"}</span>
        </button>
        <button type="button" aria-current={view === "tasks" ? "page" : undefined} onClick={() => { void setView("tasks"); onClose?.(); }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-[var(--surface-hover)] aria-[current=page]:bg-[var(--surface-active)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"><ClipboardList className="size-3.5 text-muted-foreground" />任务</button>
      </div>
      <div className="grid flex-shrink-0 grid-cols-[1fr_auto] items-center gap-2 px-3 pb-1 pt-1.5">
        <h2 className="text-xs font-medium text-muted-foreground">会话</h2>
        <div className="flex items-center gap-0.5">
          {backendReady && (
            <button
              ref={newProjectButtonRef}
              type="button"
              onClick={() => {
                dialogTriggerRef.current = newProjectButtonRef.current;
                setCreateProjectOpen(true);
              }}
              aria-label="新建项目"
              title="新建项目"
              className="grid size-6 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.06]"
            >
              <FolderPlus className="size-3.5" aria-hidden="true" />
            </button>
          )}
          <Select
            value={sortOrder}
            onValueChange={(v) => applySortOrder(v as SortOrder)}
          >
            <SelectTrigger
              aria-label="会话排序方式"
              className="h-6 w-fit gap-1 border-transparent bg-transparent px-1.5 text-xs text-muted-foreground shadow-none hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.06] focus:ring-0 focus:ring-offset-0"
            >
              <ArrowUpDown className="size-3" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="workspace">项目</SelectItem>
              <SelectItem value="time">时间</SelectItem>
              <SelectItem value="status">完成状态</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as StatusFilter)}
          >
            <SelectTrigger
              aria-label="筛选会话状态"
              className="h-6 w-fit gap-1 border-transparent bg-transparent px-1.5 text-xs text-muted-foreground shadow-none hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.06] focus:ring-0 focus:ring-offset-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="all">全部</SelectItem>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>活动状态</SelectLabel>
                <SelectItem value="idle">
                  <StatusFilterItem
                    status="idle"
                    label="空闲"
                  />
                </SelectItem>
                <SelectItem value="busy">
                  <StatusFilterItem
                    status="busy"
                    label="运行中"
                  />
                </SelectItem>
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>需要处理</SelectLabel>
                <SelectItem value="interrupted">
                  <StatusFilterItem
                    status="interrupted"
                    label="已中断"
                    badge={interruptedCount}
                  />
                </SelectItem>
                <SelectItem value="error">
                  <StatusFilterItem
                    status="error"
                    label="错误"
                  />
                </SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>

      {!backendReady ? (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          {elapsedMs === 0 ? "正在连接，稍候加载会话。" : "后端未连接，会话将在连接恢复后加载。"}
        </p>
      ) : (
        <ScrollArea className="thread-list-scroll h-0 min-h-0 min-w-0 flex-1">
          {threads.error && <ErrorState message={threads.error.message} />}

          {!threads.error && !threads.data && threads.isLoading && (
            <div aria-live="polite">
              <LoadingState />
            </div>
          )}

          {showEmptyState && <EmptyState />}

          {showSearchEmptyState && (
            <div className="flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm text-muted-foreground">
                没有匹配搜索条件的研究会话。
              </p>
            </div>
          )}

          {showThreadListContent && (
            <div className="box-border w-full max-w-full overflow-hidden px-2 pb-3 pt-0.5">
              {/* Pinned threads */}
              {pinned.length > 0 && (
                <div className="mb-2">
                  <h4 className="m-0 px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground/80">
                    已置顶
                  </h4>
                  <div className="flex flex-col gap-0.5">
                    {pinned.map((thread) => renderThreadCard(thread, true))}
                  </div>
                </div>
              )}

              {/* Attention + time/status groups */}
              {sections.map((section) => (
                <div key={section.key} className="mb-2">
                  <h4 className="m-0 px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground/80">
                    {section.label}
                  </h4>
                  <div className="flex flex-col gap-0.5">
                    {section.threads.map((thread) =>
                      renderThreadCard(thread, true)
                    )}
                  </div>
                </div>
              ))}

              {/* Project folder groups when sorted by workspace/project */}
              {sortOrder === "workspace" &&
                projectGroups.map((group) => {
                  const collapsed =
                    !search.trim() && collapsedProjects.has(group.key);
                  const threadRows = (
                    <ProjectThreadRows
                      projectName={group.project?.name ?? "未关联项目"}
                      threads={group.threads}
                      renderThread={(thread) => renderThreadCard(thread, false)}
                    />
                  );

                  if (!group.project) {
                    return (
                      <div key={group.key} className="mb-1.5">
                        <button
                          type="button"
                          aria-expanded={!collapsed}
                          onClick={() => toggleProjectCollapsed(group.key)}
                          className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:bg-[var(--surface-hover)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <ChevronRight
                            className={cn(
                              "size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-150",
                              !collapsed && "rotate-90"
                            )}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            未关联项目
                          </span>
                          <span className="shrink-0 pr-0.5 text-[11px] font-normal tabular-nums text-muted-foreground/75">
                            {group.threads.length}
                          </span>
                        </button>
                        {!collapsed && (
                          <div className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-border/50 pl-1.5">
                            {threadRows}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const project = group.project;
                  const isViewingHome =
                    view === "project" &&
                    (currentProjectId || activeProjectId) === project.id;
                  return (
                    <ProjectFolderRow
                      key={group.key}
                      project={project}
                      threadCount={group.threads.length}
                      isActive={activeProjectId === project.id}
                      isViewingHome={isViewingHome}
                      collapsed={collapsed}
                      menuContainer={menuContainer}
                      onToggleCollapse={() => toggleProjectCollapsed(group.key)}
                      onOpenProjectHome={
                        onOpenProjectHome
                          ? () => {
                              onOpenProjectHome(project.id);
                              onClose?.();
                            }
                          : undefined
                      }
                      onNewChatInProject={() => startChatInProject(project.id)}
                      onSetDefaultProject={() => {
                        setActiveProjectId(project.id);
                        toast.success(`已将「${project.name}」设为当前默认项目。`);
                      }}
                      onManageProjects={
                        onManageProjects
                          ? () => {
                              onManageProjects();
                              onClose?.();
                            }
                          : undefined
                      }
                      onDeleteProject={(trigger) => {
                        dialogTriggerRef.current = trigger;
                        setDeleteProjectTarget(project);
                      }}
                    >
                      <div className="ml-3 mt-0.5 flex flex-col gap-0.5 border-l border-border/50 pl-1.5">
                        {group.threads.length > 0 ? (
                          threadRows
                        ) : (
                          <button
                            type="button"
                            onClick={() => startChatInProject(project.id)}
                            className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-[var(--surface-hover)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <Plus className="size-3 shrink-0" aria-hidden="true" />
                            <span>新建会话</span>
                          </button>
                        )}
                      </div>
                    </ProjectFolderRow>
                  );
                })}

              {sortOrder !== "workspace" && !isReachingEnd && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => threads.setSize(threads.size + 1)}
                    disabled={isLoadingMore}
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        加载中…
                      </>
                    ) : (
                      "加载更多"
                    )}
                  </Button>
                </div>
              )}
            </div>
          )}
        </ScrollArea>
      )}

      {/* Create project dialog */}
      <ProjectEditorDialog
        open={createProjectOpen}
        mode="create"
        onOpenChange={setCreateProjectOpen}
        onCloseAutoFocus={restoreDialogFocus}
        onSaved={(created) => {
          setActiveProjectId(created.id);
          setCollapsedProjects((current) => {
            if (!current.has(created.id)) return current;
            const next = new Set(current);
            next.delete(created.id);
            writeStoredCollapsedProjects(next);
            return next;
          });
          if (sortOrder !== "workspace") {
            applySortOrder("workspace");
          }
          toast.success(`已创建项目「${created.name}」。`);
        }}
      />

      {/* Delete project confirmation */}
      <DeleteProjectDialog
        project={deleteProjectTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteProjectTarget(null);
        }}
        onCloseAutoFocus={restoreDialogFocus}
        onDeleted={() => {
          pendingDeleteFocusRef.current = true;
        }}
      />

      {/* Rename dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          // Don't let Escape / backdrop close the dialog mid-save.
          if (!open && !actionBusy) setRenameTarget(null);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={restoreDialogFocus}
        >
          <DialogHeader>
            <DialogTitle>重命名研究会话</DialogTitle>
            <DialogDescription>为该研究会话设置自定义标题。</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitRename();
              }
            }}
            placeholder="输入标题…"
            maxLength={100}
            disabled={actionBusy}
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRenameTarget(null)}
              disabled={actionBusy}
            >
              取消
            </Button>
            <Button
              onClick={submitRename}
              disabled={actionBusy || !renameValue.trim()}
            >
              {actionBusy ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          // Don't let Escape / backdrop close the dialog mid-delete.
          if (!open && !actionBusy) setDeleteTarget(null);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={restoreDialogFocus}
        >
          <DialogHeader>
            <DialogTitle>删除此研究会话？</DialogTitle>
            <DialogDescription>
              “{deleteTarget?.title}”将被永久删除，此操作无法撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={actionBusy}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={actionBusy}
            >
              {actionBusy ? "删除中…" : "删除"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
