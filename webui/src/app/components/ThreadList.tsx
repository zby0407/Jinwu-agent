"use client";

import { useEffect, useMemo, useState, useRef, useCallback } from "react";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowUpDown, ClipboardList, Ellipsis, LoaderCircle as Loader2, MessageSquare, Pencil, Pin, PinOff, RefreshCw, Search, Telescope, Trash as Trash2, X } from "@/components/kubai-icons";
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
  THREAD_TITLE_UPDATED_EVENT,
} from "@/app/hooks/useThreads";
import {
  EmptyThreadTitleContextError,
  supportsThreadTitleCoordination,
  ThreadTitleCoordinationUnavailableError,
} from "@/lib/threadTitleOperations";
import { getThreadAutoApprove } from "@/lib/autoApprove";
import { getActiveProjectId, projectIdFromWorkspacePath } from "@/lib/projectSelection";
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

const SORT_STORAGE_KEY = "jw-thread-sort";

/** Read the persisted sidebar sort; SSR renders with the "time" default. */
function readStoredSortOrder(): SortOrder | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SORT_STORAGE_KEY);
    return raw === "time" || raw === "workspace" || raw === "status" ? raw : null;
  } catch {
    return null;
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
  onSelect: () => void;
  onPin: () => void;
  onRename: (trigger: HTMLButtonElement | null) => void;
  onRegenerateTitle: () => void;
  onDelete: (trigger: HTMLButtonElement | null) => void;
  titleBusy: boolean;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const pinLabel = thread.pinned ? "取消置顶" : "置顶";
  const PinMenuIcon = thread.pinned ? PinOff : Pin;
  const projectId = projectIdFromWorkspacePath(thread.cwd);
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
        title={`${thread.title} · ${formatFullTime(thread.updatedAt)}`}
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
          {thread.title}
        </span>
        {projectId && (
          <span
            title={`项目工作区：${projectId}`}
            className="hidden shrink-0 rounded-full border border-border/60 bg-muted/50 px-1.5 py-px text-[10px] leading-4 text-muted-foreground group-hover:inline sm:inline"
          >
            {projectId}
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
          aria-label={`${pinLabel}“${thread.title}”`}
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
            aria-label={`更多会话操作“${thread.title}”`}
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

interface ThreadListProps {
  onThreadSelect: (id: string) => void;
  onClose?: () => void;
  onNewChat?: () => void;
  onMutateReady?: (mutate: (() => void) | null) => void;
  onInterruptCountChange?: (count: number) => void;
  botInfo?: BotInfo | null;
  onOpenBot?: () => void;
}

export function ThreadList({
  onThreadSelect,
  onClose,
  onNewChat,
  onMutateReady,
  onInterruptCountChange,
  botInfo,
  onOpenBot,
}: ThreadListProps) {
  const [currentThreadId, setThreadId] = useQueryState("threadId");
  const [view, setView] = useQueryState("view");
  const { backendReady, elapsedMs, agentRuntime } = useRuntimeStatus();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("time");
  const [search, setSearch] = useState("");
  const [renameTarget, setRenameTarget] = useState<ThreadItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ThreadItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [pinBusyIds, setPinBusyIds] = useState<Set<string>>(() => new Set());
  const [titleBusyIds, setTitleBusyIds] = useState<Set<string>>(() => new Set());
  const [menuContainer, setMenuContainer] = useState<HTMLDivElement | null>(null);

  const threads = useThreads({
    enabled: backendReady,
    status: statusFilter === "all" ? undefined : statusFilter,
    limit: 20,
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

  // Restore the persisted sort after mount so SSR and the first client render
  // agree on the default.
  useEffect(() => {
    const stored = readStoredSortOrder();
    if (stored) setSortOrder(stored);
  }, []);

  const applySortOrder = useCallback((order: SortOrder) => {
    setSortOrder(order);
    try {
      localStorage.setItem(SORT_STORAGE_KEY, order);
    } catch {
      // Private-mode/quota failures keep the choice for this page load only.
    }
  }, []);

  const isLoadingMore =
    threads.size > 0 && threads.data?.[threads.size - 1] == null;
  const isEmpty = threads.data?.at(0)?.length === 0;
  const isReachingEnd = isEmpty || (threads.data?.at(-1)?.length ?? 0) < 20;

  // Pinned threads float to a dedicated "Research" section at the top, sorted
  // newest-first (same order as the time groups below). `filtered` already
  // arrives sorted by updated_at desc from the backend.
  const pinned = useMemo(() => filtered.filter((t) => t.pinned), [filtered]);

  // A thread belongs in "Requiring Attention" when its interrupt actually needs
  // the user. Single source of truth for both the bucket and the count badge.
  //   - `needsUserInput` (an `ask_user` interrupt is active) - auto-approve can
  //     NOT answer these, so the row must surface no matter what.
  //   - A plain tool-approval interrupt that will NOT be auto-resolved: either
  //     auto-approve is off (the user has to approve it), OR this is not the
  //     currently-open thread. The auto-resume effect lives only in the mounted
  //     ChatInterface (the open thread), so a backgrounded auto-approve thread
  //     that hits a tool-approval interrupt is NOT resumed on its own - it must
  //     keep surfacing here until the user opens it (which triggers the resume).
  // Only the open auto-approve thread is exempted: lifting it out of its time
  // group would make it jump around for a behaviour the user opted out of, and
  // it really will resume a moment later.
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

  // Threads needing attention always float to their own top section; the sort
  // choice only changes how the remaining threads group below it. Within a
  // section the backend order (updated_at desc) is preserved.
  const sections = useMemo(() => {
    const attention: ThreadItem[] = [];
    const rest: ThreadItem[] = [];
    for (const thread of filtered) {
      if (thread.pinned) continue;
      (needsAttention(thread) ? attention : rest).push(thread);
    }

    const out: Array<{ key: string; label: string; threads: ThreadItem[] }> = [];
    if (attention.length > 0) {
      out.push({
        key: "attention",
        label: GROUP_LABELS.interrupted,
        threads: attention,
      });
    }

    if (sortOrder === "workspace") {
      const active = getActiveProjectId();
      const byProject = new Map<string, ThreadItem[]>();
      for (const thread of rest) {
        const key =
          projectIdFromWorkspacePath(thread.cwd) ?? UNASSIGNED_PROJECT_KEY;
        const bucket = byProject.get(key);
        if (bucket) bucket.push(thread);
        else byProject.set(key, [thread]);
      }
      const keys = [...byProject.keys()].sort((a, b) => {
        // Active project first, then the rest alphabetically, legacy threads
        // without a project workspace last.
        if (a === UNASSIGNED_PROJECT_KEY) return 1;
        if (b === UNASSIGNED_PROJECT_KEY) return -1;
        if (a === active) return -1;
        if (b === active) return 1;
        return a.localeCompare(b);
      });
      for (const key of keys) {
        out.push({
          key,
          label: key === UNASSIGNED_PROJECT_KEY ? "未关联项目" : key,
          threads: byProject.get(key) ?? [],
        });
      }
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
        const threads = rest.filter((t) => t.status === status);
        if (threads.length > 0) {
          out.push({ key: status, label: STATUS_LABELS[status], threads });
        }
      }
      return out;
    }

    const buckets: Record<
      Exclude<keyof typeof GROUP_LABELS, "interrupted">,
      ThreadItem[]
    > = { today: [], yesterday: [], week: [], older: [] };
    for (const thread of rest) {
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
  }, [filtered, needsAttention, now, sortOrder]);

  const interruptedCount = useMemo(() => {
    // Same predicate as the attention section so the badge matches the visible
    // group exactly.
    return flattened.filter(needsAttention).length;
  }, [flattened, needsAttention]);

  // Expose thread list revalidation to parent component
  // Keep the refresh callback stable while SWR changes its bound mutate function.
  const mutateRef = useRef(threads.mutate);

  useEffect(() => {
    mutateRef.current = threads.mutate;
  }, [threads.mutate]);

  useEffect(() => {
    const refreshTitles = () => {
      void mutateRef.current();
    };
    window.addEventListener(THREAD_TITLE_UPDATED_EVENT, refreshTitles);
    window.addEventListener("jw-thread-list-refresh", refreshTitles);
    return () => {
      window.removeEventListener(THREAD_TITLE_UPDATED_EVENT, refreshTitles);
      window.removeEventListener("jw-thread-list-refresh", refreshTitles);
    };
  }, []);

  const mutateFn = useCallback(() => {
    mutateRef.current();
  }, []);

  useEffect(() => {
    onMutateReady?.(mutateFn);
    return () => onMutateReady?.(null);
  }, [onMutateReady, mutateFn]);

  // Notify parent of interrupt count changes
  useEffect(() => {
    onInterruptCountChange?.(interruptedCount);
  }, [interruptedCount, onInterruptCountChange]);

  // Synchronous re-entry lock: `actionBusy` state only blocks after a re-render,
  // so a fast second Enter could fire a mutation twice. The ref guards instantly.
  const actionBusyRef = useRef(false);
  const pinBusyIdsRef = useRef<Set<string>>(new Set());
  const titleBusyIdsRef = useRef<Set<string>>(new Set());

  const newChatRef = useRef<HTMLButtonElement>(null);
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
      mutateFn();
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
      // If the open thread was deleted, take the SAME reset path as New Chat
      // (which also remounts the chat session) instead of only clearing URL state.
      if (currentThreadId === deleteTarget.id) {
        if (onNewChat) {
          onNewChat();
        } else {
          setThreadId(null);
          setView(null);
        }
      }
      // Hand focus to New Chat once the dialog closes (the trigger is gone).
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

  const renderThreadCard = (thread: ThreadItem) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      selected={currentThreadId === thread.id}
      pinBusy={pinBusyIds.has(thread.id)}
      titleBusy={titleBusyIds.has(thread.id)}
      menuContainer={menuContainer}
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
        <div className="flex items-center gap-1">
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
              <SelectItem value="time">时间</SelectItem>
              <SelectItem value="workspace">工作区</SelectItem>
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
      ) : <ScrollArea className="thread-list-scroll h-0 min-h-0 min-w-0 flex-1">
        {threads.error && <ErrorState message={threads.error.message} />}

        {!threads.error && !threads.data && threads.isLoading && (
          <div aria-live="polite">
            <LoadingState />
          </div>
        )}

        {!threads.error && !threads.isLoading && filtered.length === 0 && !search.trim() && <EmptyState />}

        {!threads.error &&
          !threads.isLoading &&
          threads.data &&
          !isEmpty &&
          search.trim() &&
          filtered.length === 0 && (
            <div className="flex flex-col items-center justify-center p-8 text-center">
              <p className="text-sm text-muted-foreground">
                没有匹配搜索条件的研究会话。
              </p>
            </div>
          )}

        {!threads.error && !isEmpty && filtered.length > 0 && (
          <div className="box-border w-full max-w-full overflow-hidden px-2 pb-3 pt-0.5">
            {/* Pinned threads — shown only when at least one thread is pinned. */}
            {pinned.length > 0 && (
              <div className="mb-2">
                <h4 className="m-0 px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground/80">
                  已置顶
                </h4>
                <div className="flex flex-col gap-0.5">
                  {pinned.map((thread) => renderThreadCard(thread))}
                </div>
              </div>
            )}

            {sections.map((section) => (
              <div key={section.key} className="mb-2">
                <h4 className="m-0 px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground/80">
                  {section.label}
                </h4>
                <div className="flex flex-col gap-0.5">
                  {section.threads.map((thread) => renderThreadCard(thread))}
                </div>
              </div>
            ))}

            {!isReachingEnd && (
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
      </ScrollArea>}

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
