"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type DragEvent,
} from "react";
import { useSearchParams } from "next/navigation";
import * as Menu from "@radix-ui/react-dropdown-menu";
import type { ObsNode, ObsProjectSummary } from "@/lib/observationGraph";
import styles from "./ProjectHome.module.css";
import useSWR from "swr";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookMarked,
  BookOpen,
  Check,
  Brain,
  ChevronDown,
  ChevronLeft,
  Clock,
  MessageSquare,
  X,
  FilePenLine,
  Folder,
  Layers,
  ListChecks,
  MoreHorizontal,
  Search,
  Sliders,
  Database,
  Download,
  Eye,
  FileCode,
  FileText,
  FolderOpen,
  Gauge,
  LoaderCircle as Loader2,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Trash as Trash2,
} from "@/components/kubai-icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { ComposerCommandMenu, type ComposerMenuItem } from "@/app/components/ComposerCommandMenu";
import { useProjectExperts } from "@/app/hooks/useProjectExperts";
import { useComposerMentions, useObjectMentions } from "@/app/hooks/useComposerMentions";
import { ObjectMentions } from "./ObjectMentions";
import type { ObjectMention } from "@/lib/researchMessage";
import { getComposerTrigger, parseSwarmCommand, replaceComposerRange } from "@/lib/composerCommands";
import { DeleteProjectDialog, ProjectEditorDialog } from "@/app/components/ProjectDialogs";
import {
  PinnedGroundTruthEditor,
  type PinnedItemDraft,
} from "@/app/components/PinnedGroundTruthEditor";
import { useActiveProjectId, useProjects, type ProjectItem } from "@/app/hooks/useProjects";
import {
  addPinnedGroundTruth,
  BUDGET_PRESETS,
  CHARTER_TEMPLATES,
  deletePinnedGroundTruth,
  deliverableDownloadUrl,
  fetchDeliverableText,
  fetchProjectHome,
  projectContextFile,
  type ProjectReference,
  formatBytes,
  PINNED_KIND_LABELS,
  updateProjectContext,
  type PinnedGroundTruthItem,
  type PinnedGroundTruthKind,
  type PinnedGroundTruthMode,
  type ProjectHomeData,
  type ProjectHomeDeliverable,
} from "@/lib/projectHome";
import { DEFAULT_PROJECT_ID, notifyProjectsChanged } from "@/lib/projectSelection";
import { formatCompactTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const THREAD_STATUS_COLOR: Record<string, string> = {
  busy: "bg-blue-500",
  interrupted: "bg-amber-500",
  error: "bg-red-500",
  idle: "bg-emerald-500",
};

const THREAD_STATUS_LABEL: Record<string, string> = {
  busy: "运行中",
  interrupted: "待确认",
  error: "异常",
  idle: "空闲",
};

const TASK_STATUS_LABEL: Record<string, string> = {
  backlog: "积压",
  todo: "待办",
  in_progress: "进行中",
  in_review: "待复核",
  done: "已完成",
  canceled: "已取消",
};

const SWARM_STATUS_LABEL: Record<string, string> = {
  surveyed: "已调研",
  proposed: "待启动",
  running: "并行中",
  awaiting_synthesis: "待汇总",
  completed: "已完成",
  canceled: "已取消",
};

function kindIcon(kind: PinnedGroundTruthKind) {
  switch (kind) {
    case "anchor_paper":
      return BookMarked;
    case "baseline_table":
      return FileCode;
    case "data_dictionary":
      return Database;
    case "project_file":
      return FolderOpen;
    default:
      return FileText;
  }
}

function formatIsoCompact(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatCompactTime(date);
}

function isImageFilename(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name);
}

function isPdfFilename(name: string): boolean {
  return /\.pdf$/i.test(name);
}

function isMarkdownFilename(name: string): boolean {
  return /\.(md|markdown)$/i.test(name);
}

function DeliverablePreview({
  projectId,
  item,
  actions,
}: {
  projectId: string;
  item: ProjectHomeDeliverable;
  actions: ReferenceActions;
}) {
  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isImg = isImageFilename(item.name);
  const isPdf = isPdfFilename(item.name);
  const isMd = isMarkdownFilename(item.name);
  const downloadHref = deliverableDownloadUrl(projectId, item, true);
  const inlineHref = deliverableDownloadUrl(projectId, item, false);
  const reference = { kind: "file", file: item } as const;
  const selected = actions.selected(reference);

  useEffect(() => {
    if (isImg || isPdf) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setContent(null);
    void fetchDeliverableText(projectId, item)
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "无法读取交付物内容。");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isImg, isPdf, item, projectId]);

  return (
    <div className={styles.preview}>
      <div className={styles.fileActions}>
        <span className={styles.fileInfo} {...dragProps(reference, actions)}>
          <DocumentIcon size={18} />
          {formatBytes(item.size_bytes)}
        </span>
        <Button variant="ghost" size="sm" asChild>
          <a href={downloadHref} download={item.name}>
            <Download className="size-3.5" variant="outline" />
            下载
          </a>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={selected}
          onClick={() => actions.add(reference)}
        >
          {selected ? <Check size={15} /> : <Plus size={15} variant="outline" />}
          {selected ? "已引用" : "引用"}
        </Button>
      </div>
      <div className={styles.previewContent}>
        {loading && (
          <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            正在加载预览…
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        {isImg && (
          <div className="flex justify-center">
            <img
              src={inlineHref}
              alt={item.name}
              className="max-w-full rounded-lg object-contain"
            />
          </div>
        )}
        {isPdf && (
          <iframe
            src={inlineHref}
            title={item.name}
            className="h-full min-h-64 w-full rounded-lg border border-border bg-background"
          />
        )}
        {!loading &&
          !error &&
          !isImg &&
          !isPdf &&
          content !== null &&
          (isMd ? (
            <div className="prose prose-sm dark:prose-invert max-w-none">
              <MarkdownContent content={content} />
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground">
              {content}
            </pre>
          ))}
      </div>
    </div>
  );
}

const panelTitles = {
  instructions: "课题指令",
  references: "参考资料",
  files: "课题文件",
  tasks: "课题任务",
  research: "并行研究",
  memory: "课题记忆",
  search: "搜索课题会话",
  outputs: "课题成果",
  advanced: "高级设置",
  prefix: "稳定系统前缀预览",
  referenceEditor: "添加参考资料",
};

type Panel = keyof typeof panelTitles;

function MenuList({ children }: { children: ReactNode }) {
  return (
    <Menu.Portal>
      <Menu.Content align="start" sideOffset={6} collisionPadding={10} className={styles.menu}>
        {children}
      </Menu.Content>
    </Menu.Portal>
  );
}

function ProjectMemory({ projectId }: { projectId: string }) {
  const { data, error, isLoading } = useSWR(
    `/api/memory/observations?scope=project&project_slug=${encodeURIComponent(projectId)}`,
    async (url: string) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("读取课题记忆失败。");
      const result: { nodes: ObsNode[]; projects?: ObsProjectSummary[] } = await response.json();
      const memoryId = result.projects?.find(
        project => project.is_jinwu_project && project.slug === projectId
      )?.project_id;
      if (!memoryId) return [];
      return result.nodes.filter(
        (node) => node.scope === "project" && node.project_id === memoryId
      );
    }
  );
  if (isLoading) return <Skeleton className="h-16" />;
  if (error)
    return (
      <p role="alert" className="text-sm">
        无法读取课题记忆，请稍后再试。
      </p>
    );
  if (!data?.length) return <p className={styles.empty}>还没有保存到这个课题的记忆。</p>;
  return (
    <ul className="divide-y divide-border/70">
      {data.map((node) => (
        <li key={node.key} className="space-y-2 py-3 text-sm leading-6">
          <p className="whitespace-pre-wrap break-words">{node.summary}</p>
          <span className="text-xs text-muted-foreground">
            {formatIsoCompact(node.updated_at || node.created_at)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function referenceId(ref: ProjectReference) {
  return ref.kind === "file" ? "file:" + ref.file.id : "thread:" + ref.thread.id;
}

function referenceName(ref: ProjectReference) {
  return ref.kind === "file" ? ref.file.name : ref.thread.title;
}

type ReferenceActions = {
  add: (ref: ProjectReference) => void;
  selected: (ref: ProjectReference) => boolean;
  drag: (ref: ProjectReference | null) => void;
};

function dragProps(ref: ProjectReference, { drag }: ReferenceActions) {
  return {
    draggable: true,
    title: "拖入输入框作为上下文",
    onDragStart(event: DragEvent<HTMLElement>) {
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-jw-project-reference", referenceId(ref));
      drag(ref);
    },
    onDragEnd: () => drag(null),
  };
}

function ReferenceButton({ item, actions }: { item: ProjectReference; actions: ReferenceActions }) {
  const selected = actions.selected(item);
  const Icon = selected ? Check : Plus;
  const label = (selected ? "已引用" : "引用") + "「" + referenceName(item) + "」";
  return (
    <button
      type="button"
      className={styles.addRef}
      onClick={() => actions.add(item)}
      disabled={selected}
      aria-label={label}
      title={label}
    >
      <Icon size={16} variant="outline" />
    </button>
  );
}

function ThreadRows({
  rows,
  onOpen,
  actions,
}: {
  rows: ProjectHomeData["threads"];
  onOpen: (id: string) => void;
  actions: ReferenceActions;
}) {
  return (
    <div className="min-w-0">
      {rows.map((thread) => {
        const item = { kind: "thread", thread } as const;
        return (
          <div key={thread.id} className={styles.threadRow}>
            <button
              className={styles.row}
              onClick={() => onOpen(thread.id)}
              {...dragProps(item, actions)}
            >
              {thread.pinned && <Pin size={14} variant="outline" aria-label="置顶" />}
              <span className="min-w-0 flex-1 truncate text-left">{thread.title}</span>
              {thread.needs_user_input || thread.status !== "idle" ? (
                <span className={styles.hint}>
                  <span
                    className={cn(
                      "mr-1.5 inline-block size-1.5 rounded-full",
                      THREAD_STATUS_COLOR[thread.status]
                    )}
                  />
                  {thread.needs_user_input ? "待回复" : THREAD_STATUS_LABEL[thread.status]}
                </span>
              ) : (
                <time className={styles.hint} dateTime={thread.updated_at}>
                  {formatIsoCompact(thread.updated_at)}
                </time>
              )}
            </button>
            <ReferenceButton item={item} actions={actions} />
          </div>
        );
      })}
    </div>
  );
}

function DocumentIcon({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
    >
      <path d="M5 5a2.5 2.5 0 0 1 2.5-2.5H14L20 8.5V19a2.5 2.5 0 0 1-2.5 2.5h-10A2.5 2.5 0 0 1 5 19Z" />
      <path d="M14 2.5v4A2 2 0 0 0 16 8.5h4" />
    </svg>
  );
}

function OutputList({
  items,
  preview,
  actions,
  grid = false,
  previewId,
}: {
  items: ProjectHomeDeliverable[];
  preview: (item: ProjectHomeDeliverable) => void;
  grid?: boolean;
  previewId?: string;
  actions: ReferenceActions;
}) {
  return (
    <div className={cn(styles.outputs, grid && styles.allOutputs)}>
      {items.map((file) => {
        const item = { kind: "file", file } as const;
        return (
          <div key={file.id} className={styles.tile}>
            <button
              className={styles.output}
              aria-current={previewId === file.id ? "true" : undefined}
              onClick={() => preview(file)}
              aria-label={`预览 ${file.name}`}
              {...dragProps(item, actions)}
              title={file.name + " · 拖入输入框作为上下文"}
            >
              <DocumentIcon size={29} />
              <span>{file.name}</span>
            </button>
            <ReferenceButton item={item} actions={actions} />
          </div>
        );
      })}
    </div>
  );
}

export function ProjectHome({
  projectId,
  onSelectProject,
  onStartChatInProject,
  onOpenThread,
  onOpenTask,
  onOpenTasksBoard,
  onManageProjects,
}: {
  projectId: string;
  onSelectProject: (projectId: string) => void;
  onStartChatInProject: (projectId: string, text?: string, files?: File[], mentions?: ObjectMention[]) => void;
  onOpenThread: (threadId: string) => void;
  onOpenTask: (taskId: string) => void;
  onOpenTasksBoard: () => void;
  onManageProjects: () => void;
}) {
  const { projects, mutate: mutateProjects, error: projectsError, isLoading: projectsLoading } = useProjects(true);
  const [activeProjectId, selectActiveProject] = useActiveProjectId();

  const swrKey = projectId ? ["project-home", projectId] : null;
  const { data, error, isValidating, mutate } = useSWR<ProjectHomeData>(
    swrKey,
    () => fetchProjectHome(projectId),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
    }
  );

  const [panel, setPanel] = useState<Panel | null>(null);
  const [instructionsDraft, setInstructionsDraft] = useState("");
  const [budgetDraft, setBudgetDraft] = useState(8000);
  const [savingCharter, setSavingCharter] = useState(false);
  const [savingBudget, setSavingBudget] = useState(false);
  const [pinnedBusy, setPinnedBusy] = useState(false);
  const [pinnedFilter, setPinnedFilter] = useState<"all" | "pinned" | "on_demand">("all");
  const [savingReference, setSavingReference] = useState(false);
  const [editingPinned, setEditingPinned] = useState<PinnedGroundTruthItem | null>(null);
  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [deleteProjectOpen, setDeleteProjectOpen] = useState(false);
  const [previewDeliverable, setPreviewDeliverable] = useState<ProjectHomeDeliverable | null>(null);

  const serverProject = data?.project;
  const serverBudget = data?.context_budget;
  const serverInstructions = serverProject?.instructions ?? "";
  const serverBudgetTokens = serverProject?.context_budget_tokens ?? 8000;

  useEffect(() => {
    setInstructionsDraft(serverInstructions);
  }, [projectId, serverInstructions]);

  useEffect(() => {
    setBudgetDraft(serverBudgetTokens);
  }, [projectId, serverBudgetTokens]);

  const charterDirty = instructionsDraft !== serverInstructions;

  // Preview the selected budget while the server saves the new limit.
  const liveWaterline = useMemo(() => {
    const budgetTokens = Math.max(500, budgetDraft || 8000);
    const liveInstTokens = serverBudget?.instructions_tokens ?? 0;
    const pinnedItemsTokens = serverBudget?.pinned_items_tokens ?? 0;
    const totalPinnedTokens = liveInstTokens + pinnedItemsTokens;
    const utilization = budgetTokens > 0 ? totalPinnedTokens / budgetTokens : 0;
    const utilizationPct = Math.round(utilization * 1000) / 10;
    const status: "ok" | "warning" | "exceeded" =
      totalPinnedTokens > budgetTokens ? "exceeded" : utilization >= 0.75 ? "warning" : "ok";
    const instBarPct = Math.min(100, (liveInstTokens / budgetTokens) * 100);
    const itemsBarPct = Math.min(100 - instBarPct, (pinnedItemsTokens / budgetTokens) * 100);
    return {
      budgetTokens,
      liveInstTokens,
      pinnedItemsTokens,
      totalPinnedTokens,
      utilizationPct,
      status,
      remainingTokens: Math.max(0, budgetTokens - totalPinnedTokens),
      overflowTokens: Math.max(0, totalPinnedTokens - budgetTokens),
      instBarPct,
      itemsBarPct,
    };
  }, [budgetDraft, serverBudget]);

  const omittedItems = new Set(
    serverBudget?.item_breakdown.filter((row) => row.omitted).map((row) => row.id)
  );
  const applyMutationResult = useCallback(
    (result: {
      project: ProjectHomeData["project"];
      context_budget: ProjectHomeData["context_budget"];
      prefix_preview: ProjectHomeData["prefix_preview"];
      next_ref_code: string;
    }) => {
      void mutate(
        (current) =>
          current
            ? {
                ...current,
                project: result.project,
                context_budget: result.context_budget,
                prefix_preview: result.prefix_preview,
                next_ref_code: result.next_ref_code,
              }
            : current,
        { revalidate: false }
      );
      notifyProjectsChanged();
    },
    [mutate]
  );

  const handleSaveCharter = useCallback(async () => {
    if (savingCharter) return;
    setSavingCharter(true);
    try {
      const result = await updateProjectContext(projectId, {
        instructions: instructionsDraft,
      });
      applyMutationResult(result);
      setPanel(null);
      toast.success("课题指令已保存。");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存课题指令失败。");
    } finally {
      setSavingCharter(false);
    }
  }, [applyMutationResult, instructionsDraft, projectId, savingCharter]);

  const handleSaveBudget = useCallback(
    async (nextBudget: number) => {
      const clamped = Math.max(500, Math.min(64000, Math.trunc(nextBudget)));
      setBudgetDraft(clamped);
      if (savingBudget) return;
      setSavingBudget(true);
      try {
        const result = await updateProjectContext(projectId, {
          context_budget_tokens: clamped,
        });
        applyMutationResult(result);
        toast.success(`常驻上下文预算已更新为 ${clamped.toLocaleString()} tokens。`);
      } catch (err) {
        setBudgetDraft(serverBudgetTokens);
        toast.error(err instanceof Error ? err.message : "更新上下文预算失败。");
      } finally {
        setSavingBudget(false);
      }
    },
    [applyMutationResult, projectId, savingBudget, serverBudgetTokens]
  );

  const pinnedItems = useMemo(() => serverProject?.pinned_ground_truth ?? [], [serverProject]);

  const filteredPinnedItems = useMemo(() => {
    if (pinnedFilter === "all") return pinnedItems;
    return pinnedItems.filter((item) => item.mode === pinnedFilter);
  }, [pinnedFilter, pinnedItems]);

  const handleSavePinnedDraft = useCallback(
    async (draft: PinnedItemDraft) => {
      if (draft.id) {
        const nextList = pinnedItems.map((it) =>
          it.id === draft.id
            ? {
                ...it,
                kind: draft.kind,
                mode: draft.mode,
                ref_code: draft.ref_code,
                title: draft.title,
                summary: draft.summary,
                content: draft.content,
                source_path: draft.source_path,
                source_id: draft.source_id,
                on_demand_meta: draft.on_demand_meta,
              }
            : it
        );
        const result = await updateProjectContext(projectId, {
          pinned_ground_truth: nextList,
        });
        applyMutationResult(result);
        toast.success(`已更新参考资料「${draft.title}」。`);
      } else {
        const result = await addPinnedGroundTruth(projectId, draft);
        applyMutationResult(result);
        setPinnedFilter("all");
        toast.success(`已添加参考资料「${draft.title}」。`);
      }
    },
    [applyMutationResult, pinnedItems, projectId]
  );

  const handleRemovePinned = useCallback(
    async (item: PinnedGroundTruthItem) => {
      if (pinnedBusy) return;
      setPinnedBusy(true);
      try {
        const result = await deletePinnedGroundTruth(projectId, item.id);
        applyMutationResult(result);
        toast.success(`已移除「${item.title}」。`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "移除置顶资料失败。");
      } finally {
        setPinnedBusy(false);
      }
    },
    [applyMutationResult, pinnedBusy, projectId]
  );

  const handleTogglePinnedMode = useCallback(
    async (item: PinnedGroundTruthItem) => {
      if (pinnedBusy) return;
      setPinnedBusy(true);
      const nextMode: PinnedGroundTruthMode = item.mode === "pinned" ? "on_demand" : "pinned";
      const nextList = pinnedItems.map((it) =>
        it.id === item.id ? { ...it, mode: nextMode } : it
      );
      try {
        const result = await updateProjectContext(projectId, {
          pinned_ground_truth: nextList,
        });
        applyMutationResult(result);
        toast.success(
          nextMode === "pinned"
            ? `已将「${item.title}」设为始终使用。`
            : `已将「${item.title}」设为按需使用。`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "更改资料使用方式失败。");
      } finally {
        setPinnedBusy(false);
      }
    },
    [applyMutationResult, pinnedBusy, pinnedItems, projectId]
  );

  const handleMovePinned = useCallback(
    async (index: number, delta: -1 | 1) => {
      const targetIndex = index + delta;
      if (pinnedBusy || targetIndex < 0 || targetIndex >= pinnedItems.length) {
        return;
      }
      setPinnedBusy(true);
      const nextList = [...pinnedItems];
      const [moved] = nextList.splice(index, 1);
      nextList.splice(targetIndex, 0, moved);
      try {
        const result = await updateProjectContext(projectId, {
          pinned_ground_truth: nextList,
        });
        applyMutationResult(result);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "调整置顶顺序失败。");
      } finally {
        setPinnedBusy(false);
      }
    },
    [applyMutationResult, pinnedBusy, pinnedItems, projectId]
  );

  const insertTemplate = (snippet: string) => {
    setInstructionsDraft((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${snippet}` : snippet));
  };

  const currentProjectForDialog: ProjectItem | null = serverProject
    ? {
        id: serverProject.id,
        name: serverProject.name,
        description: serverProject.description,
        createdAt: serverProject.created_at,
        runs: serverProject.runs,
        isDefault: serverProject.is_default,
      }
    : null;

  const isDefaultActive = activeProjectId === projectId;
  const threads = data?.threads ?? [];
  const tasks = data?.tasks;
  const swarms = data?.swarms ?? [];
  const deliverables = data?.deliverables ?? [];
  const projectFiles = data?.project_files ?? [];
  const onDemandPool = serverBudget?.on_demand_pool;

  const [query, setQuery] = useState("");
  const searchParams = useSearchParams();
  const [prompt, setPrompt] = useState(() => {
    const board = searchParams?.get("board");
    if (!board || !/^[\w-]+(?:,[\w-]+)*$/.test(board)) return "";
    const target = board === "all" ? "整张白板" : `白板上选中的元素（ID 为 ${board}）及周围的内容`;
    return `请先看当前课题的${target}，结合画面和元素位置，在原图上继续画，保留已有布局。`;
  });
  useEffect(() => {
    if (!searchParams?.has("board")) return;
    // Consume a selection once. It belongs to this project and draft only.
    const url = new URL(window.location.href);
    url.searchParams.delete("board");
    window.history.replaceState(window.history.state, "", url);
  }, [searchParams]);
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const roster = useProjectExperts();
  const [mentionIndex, setMentionIndex] = useState(0);
  const token = dismissedAt === caret ? null : getComposerTrigger(prompt, caret);
  const { mentions, addMention, setMentions } = useObjectMentions();
  const mentionMenu = useComposerMentions({
    trigger: token, projects, projectsLoading, projectsError, roster, experts: !parseSwarmCommand(prompt),
  });
  const options = mentionMenu.items;
  const selectMention = (item: ComposerMenuItem) => {
    if (!token) return;
    if (item.mention) addMention(item.mention);
    const replacement = item.mention ? "" : `${item.label} `;
    const next = token.start + replacement.length;
    const value = replaceComposerRange(prompt, token.start, token.end, replacement);
    setPrompt(value);
    setCaret(next);
    requestAnimationFrame(() => {
      // A new edit or selection already belongs to the user.
      if (input.current?.value !== value || input.current.selectionStart !== input.current.selectionEnd) return;
      input.current.focus();
      input.current.setSelectionRange(next, next);
    });
  };
  const title = serverProject?.name || projects.find((p) => p.id === projectId)?.name || projectId;
  const search = query.trim().toLocaleLowerCase();
  const results = threads.filter((thread) => thread.title.toLocaleLowerCase().includes(search));
  const canvas = useRef<HTMLDivElement>(null);
  const intro = useRef<HTMLDivElement>(null);

  // Align the independent resource column with the composer's resting position.
  useLayoutEffect(() => {
    const root = canvas.current;
    const heading = intro.current;
    if (!root || !heading) return;
    const alignTools = () => {
      // Reserve six compact rows, their group divider and the bottom inset.
      const latestStart = Math.max(12, root.clientHeight - (6 * 40 + 15 + 12));
      const height = heading.offsetHeight;
      root.style.setProperty("--tools-top", `${Math.min(height, latestStart)}px`);
      root.toggleAttribute("data-long-intro", height > latestStart);
    };
    alignTools();
    const observer = new ResizeObserver(alignTools);
    observer.observe(root);
    observer.observe(heading, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  const sidebar = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const sidebarOpen = !!(panel || previewDeliverable);
  const panelName =
    panel === "referenceEditor" && editingPinned ? "编辑参考资料" : panel && panelTitles[panel];
  const sideTitle = previewDeliverable?.name ?? panelName;
  const parentPanel = previewDeliverable
    ? panel
    : panel === "referenceEditor"
    ? "references"
    : panel === "prefix"
    ? "advanced"
    : null;
  const parentName = previewDeliverable ? panelName : parentPanel && panelTitles[parentPanel];
  const busy = savingCharter || savingReference;
  const rememberFocus = () => {
    if (!sidebarOpen && document.activeElement instanceof HTMLElement) {
      restoreFocus.current = document.activeElement;
    }
  };
  const openPanel = (next: Panel) => {
    if (busy) return;
    rememberFocus();
    if (next === "search") setQuery("");
    setPreviewDeliverable(null);
    setPanel(next);
  };
  const editReference = (item: PinnedGroundTruthItem | null) => {
    if (busy) return;
    setEditingPinned(item);
    openPanel("referenceEditor");
  };
  const previewFile = (item: ProjectHomeDeliverable) => {
    rememberFocus();
    setPreviewDeliverable(item);
  };
  const closePanel = () => {
    if (busy) return;
    setPreviewDeliverable(null);
    setPanel(null);
  };
  const goBack = () => {
    if (busy) return;
    if (previewDeliverable) setPreviewDeliverable(null);
    else setPanel(parentPanel);
  };

  // Focus only on navigation. The composer and sidebar remain independently usable.
  useEffect(() => {
    if (!sidebarOpen && !restoreFocus.current) return;
    const frame = requestAnimationFrame(() => {
      if (sidebarOpen) {
        const searchBox = sidebar.current?.querySelector<HTMLInputElement>("input[type=search]");
        const target = panel === "search" && !previewDeliverable ? searchBox : sidebar.current;
        target?.focus({ preventScroll: true });
      } else {
        const target = restoreFocus.current;
        if (target?.isConnected) target.focus({ preventScroll: true });
        else input.current?.focus({ preventScroll: true });
        restoreFocus.current = null;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [sidebarOpen, panel, previewDeliverable]);
  const [references, setReferences] = useState<ProjectReference[]>([]);
  const [dragging, setDragging] = useState<ProjectReference | null>(null);
  const [overComposer, setOverComposer] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const preparation = useRef<AbortController | null>(null);
  useEffect(() => () => preparation.current?.abort(), []);

  const isSelected = (ref: ProjectReference) =>
    references.some((other) => referenceId(other) === referenceId(ref));
  const addReference = (ref: ProjectReference) => {
    if (preparing) return;
    if (!isSelected(ref)) {
      if (references.length >= 20) {
        toast.error("一次最多引用 20 份资料。");
        return;
      }
      setReferences((current) => [...current, ref]);
    }
    // A compact screen shows one pane at a time. Keep the list open beside the
    // composer on desktop so several references can be added in one pass.
    if (!input.current?.getClientRects().length) {
      restoreFocus.current = input.current;
      closePanel();
    }
    requestAnimationFrame(() => input.current?.focus());
  };
  const removeReference = (ref: ProjectReference) => {
    setReferences((current) => current.filter((item) => referenceId(item) !== referenceId(ref)));
    input.current?.focus();
  };
  const actionsForHome: ReferenceActions = {
    add: addReference,
    selected: isSelected,
    drag: (item) => {
      setDragging(item);
      setOverComposer(false);
    },
  };
  const canDrop = dragging && !preparing;
  const submit = async () => {
    const text = prompt.trim();
    if (!text || preparation.current) return;
    if (!references.length) {
      onStartChatInProject(projectId, text, undefined, mentions);
      return;
    }
    const request = new AbortController();
    preparation.current = request;
    setPreparing(true);
    try {
      const files: File[] = [];
      let bytes = 0;
      for (const ref of references) {
        const file = await projectContextFile(projectId, ref, request.signal);
        bytes += file.size;
        if (bytes > 100 * 1024 * 1024) throw new Error("引用内容超过 100 MB，请移除部分文件。");
        files.push(file);
      }
      if (!request.signal.aborted) onStartChatInProject(projectId, text, files, mentions);
    } catch (error) {
      if (!request.signal.aborted) {
        toast.error(error instanceof Error ? error.message : "无法读取引用内容，请重试。");
      }
    } finally {
      preparation.current = null;
      if (!request.signal.aborted) setPreparing(false);
    }
  };
  const actions = [
    {
      id: "instructions",
      icon: FilePenLine,
      label: "课题指令",
      action: serverInstructions ? "编辑" : "添加",
    },
    {
      id: "files",
      icon: Folder,
      label: "课题文件",
      action: projectFiles.length ? projectFiles.length + " 个" : "查看",
    },
    {
      id: "references",
      icon: BookMarked,
      label: "参考资料",
      action: pinnedItems.length ? pinnedItems.length + " 项" : "添加",
    },
    { id: "memory", icon: Brain, label: "课题记忆", action: "查看" },
    {
      id: "tasks",
      icon: ListChecks,
      label: "课题任务",
      action: tasks?.counts.in_progress ? tasks.counts.in_progress + " 项进行中" : "查看",
    },
    {
      id: "research",
      icon: Layers,
      label: "并行研究",
      action: swarms.length ? swarms.length + " 项" : "查看",
    },
  ] as const;

  return (
    <main
      className={styles.home}
      aria-label="课题主页"
      onKeyDown={(event) => {
        if (
          sidebarOpen &&
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.stopPropagation();
          goBack();
        }
      }}
    >
      <header className={styles.toolbar}>
        <button className={styles.crumb} onClick={onManageProjects}>
          全部课题
        </button>
        <span className={styles.slash}>/</span>
        <Menu.Root>
          <Menu.Trigger className={styles.projectPicker} aria-label="切换课题">
            <span className="truncate">{title}</span>
            <ChevronDown size={14} variant="outline" />
          </Menu.Trigger>
          <MenuList>
            {projects.map((project) => (
              <Menu.Item key={project.id} onSelect={() => onSelectProject(project.id)}>
                <Folder size={16} variant="outline" />
                <span className="truncate">{project.name}</span>
                {project.id === projectId && <Check size={15} className="ml-auto" />}
              </Menu.Item>
            ))}
            <Menu.Separator />
            <Menu.Item onSelect={onManageProjects}>
              <Settings size={16} variant="outline" />
              项目管理
            </Menu.Item>
          </MenuList>
        </Menu.Root>
        <Menu.Root>
          <Menu.Trigger className={styles.icon} aria-label="更多课题操作">
            <MoreHorizontal size={19} />
          </Menu.Trigger>
          <MenuList>
            <Menu.Item
              disabled={!currentProjectForDialog}
              onSelect={() => setEditProjectOpen(true)}
            >
              <Pencil size={16} variant="outline" />
              编辑课题
            </Menu.Item>
            <Menu.Item disabled={isDefaultActive} onSelect={() => selectActiveProject(projectId)}>
              <Check size={16} />
              {isDefaultActive ? "已设为默认课题" : "设为默认课题"}
            </Menu.Item>
            <Menu.Item onSelect={() => void mutate()} disabled={isValidating}>
              <RefreshCw size={16} variant="outline" />
              刷新课题主页
            </Menu.Item>
            <Menu.Item onSelect={() => openPanel("advanced")} disabled={!data}>
              <Sliders size={16} variant="outline" />
              高级设置
            </Menu.Item>
            {currentProjectForDialog && !currentProjectForDialog.isDefault && (
              <>
                <Menu.Separator />
                <Menu.Item className="text-red-500" onSelect={() => setDeleteProjectOpen(true)}>
                  <Trash2 size={16} variant="outline" />
                  删除课题
                </Menu.Item>
              </>
            )}
          </MenuList>
        </Menu.Root>
        <div className="flex-1" />
        <a
          className={cn(styles.crumb, "inline-flex shrink-0 items-center gap-1.5")}
          href={`/projects/${encodeURIComponent(projectId)}/whiteboard`}
          target="_blank"
          rel="noopener"
          title="在新标签页打开课题白板，可与对话并排使用"
        >
          <FilePenLine size={17} variant="outline" />
          白板
        </a>
        <button
          className={styles.icon}
          aria-label="搜索课题会话"
          title="搜索课题会话"
          onClick={() => openPanel("search")}
          disabled={!data}
        >
          <Search size={19} variant="outline" />
        </button>
        <button
          className={styles.icon}
          aria-label="高级设置"
          title="高级设置"
          onClick={() => openPanel("advanced")}
          disabled={!data}
        >
          <Sliders size={19} variant="outline" />
        </button>
      </header>

      <div className={cn(styles.workspace, sidebarOpen && styles.withPanel)}>
        <div className={styles.canvas} ref={canvas}>
          <div className={styles.body}>
            <div className={styles.intro} ref={intro}>
              <h1 className={styles.title}>{title}</h1>
              {serverProject?.description && (
                <p className={styles.description}>{serverProject.description}</p>
              )}
              {error && (
                <div className="mt-6 flex items-center justify-between gap-3 text-sm" role="alert">
                  <span>{error.message}</span>
                  <Button size="sm" variant="outline" onClick={() => void mutate()}>
                    重试
                  </Button>
                </div>
              )}
              {!data && !error && (
                <Skeleton className="mt-7 h-28 rounded-2xl" aria-label="加载课题" />
              )}
            </div>
            {data && (
              <div className={styles.layout}>
                <div className={styles.dock}>
                  <form
                    className={cn(
                      styles.composer,
                      canDrop && styles.dropReady,
                      overComposer && styles.dropActive
                    )}
                    onDragOver={(event) => {
                      if (!canDrop) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "copy";
                      setOverComposer(true);
                    }}
                    onDragLeave={(event) => {
                      if (
                        !(
                          event.relatedTarget instanceof Node &&
                          event.currentTarget.contains(event.relatedTarget)
                        )
                      )
                        setOverComposer(false);
                    }}
                    onDrop={(event) => {
                      if (!dragging) return;
                      event.preventDefault();
                      setDragging(null);
                      setOverComposer(false);
                      if (
                        event.dataTransfer.getData("application/x-jw-project-reference") ===
                        referenceId(dragging)
                      ) {
                        addReference(dragging);
                      }
                    }}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void submit();
                    }}
                  >
                    {references.length > 0 && (
                      <ul
                        className={styles.references}
                        aria-label="已引用的上下文"
                        aria-live="polite"
                      >
                        {references.map((ref) => {
                          const Icon = ref.kind === "file" ? DocumentIcon : MessageSquare;
                          const name = referenceName(ref);
                          return (
                            <li key={referenceId(ref)} className={styles.chip} title={name}>
                              <Icon size={16} variant="outline" className="shrink-0" />
                              <span className="truncate">{name}</span>
                              <button
                                type="button"
                                aria-label={`移除引用「${name}」`}
                                disabled={preparing}
                                onClick={() => removeReference(ref)}
                              >
                                <X size={14} variant="outline" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {canDrop && (
                      <div className={styles.dropHint} aria-hidden="true">
                        <Plus size={18} variant="outline" />
                        {isSelected(dragging)
                          ? "已添加此引用"
                          : overComposer
                          ? "松开即可引用"
                          : "拖到这里作为上下文"}
                      </div>
                    )}
                    <ObjectMentions items={mentions} className="mb-2" onChange={next => {
                      setMentions(next);
                      input.current?.focus();
                    }} />
                    {token?.trigger === "@" && (
                      <ComposerCommandMenu
                        items={options}
                        mentions={mentionMenu}
                        activeIndex={Math.min(mentionIndex, options.length - 1)}
                        onActiveIndexChange={setMentionIndex}
                        onSelect={selectMention}
                        placement="below"
                      />
                    )}
                    <textarea
                      ref={input}
                      disabled={preparing}
                      aria-label="课题新会话"
                      rows={2}
                      placeholder={`在「${title}」中提问，金乌会按需邀请专家，也可用 @ 指定`}
                      value={prompt}
                      onChange={(event) => {
                        setPrompt(event.target.value);
                        setDismissedAt(null);
                        setCaret(event.target.selectionStart);
                        setMentionIndex(0);
                      }}
                      onClick={() => setDismissedAt(null)}
                      onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
                      onBlur={() => setCaret(0)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.shiftKey) return;
                        if (token?.trigger === "@") {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            // A textarea selection event can follow Escape at the same caret.
                            setDismissedAt(caret);
                            return;
                          }
                          if (!options.length) return;
                          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                            event.preventDefault();
                            const delta = event.key === "ArrowDown" ? 1 : -1;
                            setMentionIndex((index) => (index + delta + options.length) % options.length);
                            return;
                          }
                          if (event.key === "Enter" || event.key === "Tab") {
                            event.preventDefault();
                            if (!event.repeat) selectMention(options[Math.min(mentionIndex, options.length - 1)]);
                            return;
                          }
                        }
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        if (!event.repeat) void submit();
                      }}
                    />
                    <div className={styles.composeTools}>
                      <Menu.Root>
                        <Menu.Trigger
                          type="button"
                          className={styles.icon}
                          disabled={preparing}
                          title="添加或引用资料"
                          aria-label="添加或引用资料"
                        >
                          <Plus size={21} variant="outline" />
                        </Menu.Trigger>
                        <MenuList>
                          <Menu.Item onSelect={() => openPanel("files")}>
                            <Folder size={16} variant="outline" />
                            引用课题文件
                          </Menu.Item>
                          <Menu.Item onSelect={() => editReference(null)}>
                            <BookMarked size={16} variant="outline" />
                            添加参考资料
                          </Menu.Item>
                          <Menu.Separator />
                          <Menu.Item
                            onSelect={() => onStartChatInProject(projectId)}
                            disabled={!!prompt.trim() || !!references.length || !!mentions.length}
                          >
                            <MessageSquarePlus size={16} variant="outline" />
                            在此课题新建会话
                          </Menu.Item>
                        </MenuList>
                      </Menu.Root>
                      <button
                        type="submit"
                        className={styles.send}
                        title="发送"
                        aria-label="发送课题消息"
                        disabled={preparing || !prompt.trim()}
                      >
                        {preparing ? (
                          <Loader2 size={18} className="animate-spin" />
                        ) : (
                          <ArrowUp size={20} variant="outline" />
                        )}
                      </button>
                    </div>
                  </form>
                </div>
                <div className={styles.activity}>
                  {deliverables.length > 0 && (
                    <section aria-label="课题成果">
                      <div className={styles.sectionHead}>
                        <h2>课题成果</h2>
                        {deliverables.length > 3 && (
                          <button onClick={() => openPanel("outputs")}>
                            查看全部 ({deliverables.length})
                          </button>
                        )}
                      </div>
                      <OutputList
                        actions={actionsForHome}
                        items={deliverables}
                        previewId={previewDeliverable?.id}
                        preview={previewFile}
                      />
                    </section>
                  )}
                  <section aria-label="最近会话">
                    <div className={styles.sectionHead}>
                      <h2>最近会话</h2>
                      {threads.length > 8 && (
                        <button onClick={() => openPanel("search")}>
                          查看全部 ({threads.length})
                        </button>
                      )}
                    </div>
                    {threads.length ? (
                      <ThreadRows
                        actions={actionsForHome}
                        rows={threads.slice(0, 8)}
                        onOpen={onOpenThread}
                      />
                    ) : (
                      <p className={styles.empty}>发出第一条消息后，会话会保存在这里。</p>
                    )}
                  </section>
                </div>
              </div>
            )}
          </div>
          {data && (
            <aside aria-label="课题资源" className={styles.tools}>
              {actions.map(({ id, icon: Icon, label, action }) => (
                <button
                  key={id}
                  className={cn(styles.action, id === "tasks" && styles.groupStart)}
                  onClick={() => {
                    if (id === "references" && !pinnedItems.length) editReference(null);
                    else openPanel(id);
                  }}
                >
                  <Icon size={19} aria-hidden="true" variant="outline" />
                  <span>{label}</span>
                  <span className={styles.hint}>{action}</span>
                </button>
              ))}
              {data.prefix_preview.truncated && (
                <button className={styles.warning} onClick={() => openPanel("advanced")}>
                  <AlertTriangle size={16} />
                  部分资料超出长度限制，查看详情
                </button>
              )}
            </aside>
          )}
        </div>
        {data && sidebarOpen && (
          <aside
            ref={sidebar}
            tabIndex={-1}
            className={styles.sidebar}
            aria-label={sideTitle ?? "课题侧边栏"}
          >
            <header className={styles.sideHead}>
              {parentPanel && (
                <button
                  className={styles.icon}
                  disabled={busy}
                  onClick={goBack}
                  aria-label={`返回${parentName}`}
                  title={`返回${parentName}`}
                >
                  <ChevronLeft size={18} variant="outline" />
                </button>
              )}
              {previewDeliverable || parentPanel ? (
                <h2 className={styles.sideTitle} title={sideTitle ?? undefined}>
                  {sideTitle}
                </h2>
              ) : (
                <Menu.Root>
                  <Menu.Trigger
                    className={styles.sidePicker}
                    disabled={busy}
                    aria-label="切换课题资源"
                  >
                    <span className={styles.sideTitle}>{sideTitle}</span>
                    <ChevronDown size={15} variant="outline" />
                  </Menu.Trigger>
                  <MenuList>
                    {actions.map(({ id, icon: Icon, label }) => (
                      <Menu.Item key={id} onSelect={() => openPanel(id)}>
                        <Icon size={16} variant="outline" />
                        {label}
                        {panel === id && <Check className="ml-auto" size={15} />}
                      </Menu.Item>
                    ))}
                  </MenuList>
                </Menu.Root>
              )}
              <button
                className={cn(styles.icon, "ml-auto")}
                onClick={closePanel}
                disabled={busy}
                aria-label="关闭侧边栏"
                title="关闭侧边栏"
              >
                <X size={18} variant="outline" />
              </button>
            </header>

            {previewDeliverable && (
              <DeliverablePreview
                key={previewDeliverable.id}
                projectId={projectId}
                item={previewDeliverable}
                actions={actionsForHome}
              />
            )}
            {panel && (
              <div key={panel} className={styles.sideBody} hidden={!!previewDeliverable}>
                {panel === "referenceEditor" && (
                  <PinnedGroundTruthEditor
                    key={editingPinned?.id ?? "new"}
                    projectId={projectId}
                    nextRefCode={data.next_ref_code ?? "R1"}
                    editingItem={editingPinned}
                    projectFiles={projectFiles}
                    saving={savingReference}
                    onCancel={goBack}
                    onSave={async (draft) => {
                      setSavingReference(true);
                      try {
                        await handleSavePinnedDraft(draft);
                        setPanel("references");
                      } finally {
                        setSavingReference(false);
                      }
                    }}
                  />
                )}
                {panel === "prefix" && (
                  <>
                    <p className={styles.explanation}>
                      以下内容会用于本课题的所有会话和任务。
                      {data.prefix_preview.truncated
                        ? `已从 ${data.prefix_preview.raw_tokens} tokens 截短至 ${data.prefix_preview.injected_tokens} tokens。`
                        : `已保存版本约 ${data.prefix_preview.injected_tokens} tokens。`}
                    </p>
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">
                      {data.prefix_preview.text || "当前课题尚未配置指令或参考资料。"}
                    </pre>
                  </>
                )}
                {panel === "search" && (
                  <>
                    <input
                      type="search"
                      placeholder="搜索会话标题"
                      aria-label="搜索会话标题"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      className={styles.search}
                    />
                    {results.length ? (
                      <ThreadRows actions={actionsForHome} rows={results} onOpen={onOpenThread} />
                    ) : (
                      <p className={styles.empty}>{search ? "没有匹配的会话。" : "还没有会话。"}</p>
                    )}
                  </>
                )}
                {panel === "outputs" && (
                  <OutputList
                    grid
                    actions={actionsForHome}
                    items={deliverables}
                    preview={previewFile}
                  />
                )}
                {panel === "memory" && <ProjectMemory projectId={projectId} />}
                {panel === "files" && (
                  <div className="min-w-0">
                    {!projectFiles.length && (
                      <p className={styles.empty}>这个课题还没有共享文件。</p>
                    )}
                    {projectFiles.map((file) => {
                      const item: ProjectHomeDeliverable = {
                        id: file.path,
                        name: file.name,
                        path: file.path,
                        size_bytes: file.bytes,
                        updated_at: file.updated_at,
                        source: "run_deliverable",
                      };
                      const reference = { kind: "file", file: item } as const;
                      const selected = isSelected(reference);
                      return (
                        <div
                          className="flex min-w-0 items-center gap-2 border-b border-border/60 py-2 last:border-0"
                          key={file.path}
                        >
                          <button
                            className="flex min-w-0 flex-1 items-center gap-3 text-left hover:underline"
                            {...dragProps(reference, actionsForHome)}
                            onClick={() => previewFile(item)}
                          >
                            <FileText size={18} variant="outline" className="shrink-0" />
                            <span className="min-w-0 truncate text-sm" title={file.relative_path}>
                              {file.relative_path}
                            </span>
                          </button>
                          <span className="text-xs text-muted-foreground">
                            {formatBytes(file.bytes)}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={selected || preparing}
                            onClick={() => addReference(reference)}
                          >
                            {selected ? "已引用" : "引用"}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {panel === "instructions" && (
                  <>
                    <p className={styles.explanation}>
                      告诉金乌这个课题的研究目标、约束和写作偏好。后续会话和任务都会使用这些指令。
                    </p>
                    <textarea
                      aria-label="课题章程编辑器"
                      className={styles.editor}
                      value={instructionsDraft}
                      placeholder="例如，请用中文总结每次实验，并列出数据来源。"
                      rows={10}
                      maxLength={32000}
                      disabled={savingCharter}
                      onChange={(e) => setInstructionsDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                          e.preventDefault();
                          if (charterDirty) void handleSaveCharter();
                        }
                      }}
                    />
                    <details className="text-sm text-muted-foreground">
                      <summary className="cursor-pointer">使用指令模板</summary>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {CHARTER_TEMPLATES.map((tpl) => (
                          <Button
                            key={tpl.id}
                            variant="outline"
                            size="sm"
                            onClick={() => insertTemplate(tpl.snippet)}
                          >
                            {tpl.id === "pinned_redlines" ? "优先规则" : tpl.label}
                          </Button>
                        ))}
                      </div>
                    </details>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setInstructionsDraft(serverInstructions);
                          closePanel();
                        }}
                        disabled={savingCharter}
                      >
                        取消
                      </Button>
                      <Button
                        disabled={!charterDirty || savingCharter}
                        onClick={() => void handleSaveCharter()}
                      >
                        {savingCharter ? "保存中…" : "保存指令"}
                      </Button>
                    </div>
                  </>
                )}
                {panel === "tasks" && (
                  <>
                    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                      <span>{tasks?.counts.in_progress} 项进行中</span>
                      <span>{tasks?.counts.in_review} 项待复核</span>
                      <span>{tasks?.counts.done} 项已完成</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-auto"
                        onClick={onOpenTasksBoard}
                      >
                        打开全部任务
                      </Button>
                    </div>
                    {!tasks?.items.length && <p className={styles.empty}>这个课题还没有任务。</p>}
                    <div className="min-w-0">
                      {tasks?.items.map((task) => (
                        <button
                          key={task.id}
                          className={cn(styles.row, styles.taskRow)}
                          onClick={() => onOpenTask(task.id)}
                        >
                          <span className="text-xs text-muted-foreground">{task.code}</span>
                          <span className="flex-1 truncate text-left">{task.title}</span>
                          <span className="text-xs text-muted-foreground">
                            {TASK_STATUS_LABEL[task.status]}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {panel === "research" && (
                  <>
                    {!swarms.length && (
                      <p className={styles.empty}>
                        还没有并行研究记录。在课题会话中输入 /swarm 和研究目标即可开始。
                      </p>
                    )}
                    {swarms.map((swarm) => (
                      <div
                        key={swarm.id}
                        className="min-w-0 space-y-2 border-b border-border pb-3 text-sm last:border-none"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-muted-foreground">{swarm.code}</span>
                          <strong className="min-w-0 flex-1 truncate">{swarm.title}</strong>
                          <span>{SWARM_STATUS_LABEL[swarm.status] ?? swarm.status}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {swarm.progress?.settled ?? 0}/
                          {swarm.progress?.total ?? swarm.branches.length} 分支收敛
                        </div>
                        {swarm.branches.map((branch) => (
                          <div className="flex items-center gap-2" key={branch.branch_key}>
                            {branch.settled ? (
                              <Check size={15} />
                            ) : (
                              <Clock size={15} variant="outline" />
                            )}
                            {branch.task_id ? (
                              <button
                                className="text-left hover:underline"
                                onClick={() => onOpenTask(branch.task_id!)}
                              >
                                {branch.title || branch.branch_key}
                              </button>
                            ) : (
                              branch.title || branch.branch_key
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </>
                )}
                {panel === "advanced" && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="break-all">projects/{projectId}</span>
                      <span className="break-all">前缀指纹 {data.prefix_preview.digest}</span>
                      {serverBudget?.has_pinned_heading && <span>含 ## pinned 优先块</span>}
                    </div>
                    <Button variant="outline" onClick={() => openPanel("prefix")}>
                      <Eye size={16} variant="outline" />
                      预览注入前缀
                    </Button>
                    <p className="text-xs leading-5 text-muted-foreground">
                      下方预算统计课题指令和常驻资料。含说明和索引的完整前缀约为{" "}
                      {data.prefix_preview.injected_tokens} tokens。
                    </p>
                    <section
                      aria-labelledby="context-waterline-heading"
                      className="rounded-xl border border-border bg-card p-4 shadow-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Gauge className="size-4 text-[var(--brand)]" aria-hidden="true" />
                          <h2
                            id="context-waterline-heading"
                            className="text-sm font-semibold text-foreground"
                          >
                            上下文预算
                          </h2>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-medium",
                              liveWaterline.status === "exceeded"
                                ? "bg-red-500/15 text-red-700 dark:text-red-300"
                                : liveWaterline.status === "warning"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                            )}
                          >
                            {liveWaterline.status === "exceeded"
                              ? "超出预算"
                              : liveWaterline.status === "warning"
                              ? "接近上限"
                              : "正常"}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-muted-foreground">预算上限：</span>
                          {BUDGET_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              disabled={savingBudget}
                              onClick={() => void handleSaveBudget(preset)}
                              className={cn(
                                "rounded-md border px-1.5 py-0.5 font-mono transition-colors",
                                budgetDraft === preset
                                  ? "bg-[var(--brand)]/12 border-[var(--brand)] font-semibold text-[var(--brand)]"
                                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
                              )}
                            >
                              {preset / 1000}K
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Permanent Context Zone */}
                      <div className="mt-3 rounded-lg border border-border/80 bg-muted/25 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-foreground">
                            常驻上下文（每轮稳定注入）
                          </span>
                          <span className="font-mono text-xs tabular-nums text-foreground">
                            {liveWaterline.totalPinnedTokens.toLocaleString()} /{" "}
                            {liveWaterline.budgetTokens.toLocaleString()} tokens (
                            {liveWaterline.utilizationPct}%)
                          </span>
                        </div>

                        <div
                          role="progressbar"
                          aria-label="常驻上下文占用比"
                          aria-valuenow={Math.min(100, Math.round(liveWaterline.utilizationPct))}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
                        >
                          <div
                            className="h-full bg-[var(--brand)] transition-all duration-300"
                            style={{ width: `${liveWaterline.instBarPct}%` }}
                            title={`课题章程：${liveWaterline.liveInstTokens} tokens`}
                          />
                          <div
                            className={cn(
                              "h-full transition-all duration-300",
                              liveWaterline.status === "exceeded"
                                ? "bg-red-500"
                                : liveWaterline.status === "warning"
                                ? "bg-amber-500"
                                : "bg-sky-500"
                            )}
                            style={{ width: `${liveWaterline.itemsBarPct}%` }}
                            title={`置顶基准库：${liveWaterline.pinnedItemsTokens} tokens`}
                          />
                        </div>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="size-2 rounded-full bg-[var(--brand)]" />
                              课题章程 {liveWaterline.liveInstTokens.toLocaleString()} tok
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "size-2 rounded-full",
                                  liveWaterline.status === "exceeded"
                                    ? "bg-red-500"
                                    : liveWaterline.status === "warning"
                                    ? "bg-amber-500"
                                    : "bg-sky-500"
                                )}
                              />
                              置顶基准库 {liveWaterline.pinnedItemsTokens.toLocaleString()} tok
                            </span>
                          </div>
                          <span className="tabular-nums">
                            {liveWaterline.overflowTokens > 0
                              ? `超额 ${liveWaterline.overflowTokens.toLocaleString()} tok`
                              : `余量 ${liveWaterline.remainingTokens.toLocaleString()} tok`}
                          </span>
                        </div>

                        {liveWaterline.status === "warning" && (
                          <div
                            role="status"
                            className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300"
                          >
                            <AlertTriangle
                              className="mt-0.5 size-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              常驻上下文已达预算的 {liveWaterline.utilizationPct}
                              %。建议仅保留高频硬约束与核心基线，将长篇背景文献切换为「按需检索」。
                            </span>
                          </div>
                        )}

                        {liveWaterline.status === "exceeded" && (
                          <div
                            role="alert"
                            className="mt-2.5 flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-2 text-xs text-red-700 dark:text-red-300"
                          >
                            <AlertTriangle
                              className="mt-0.5 size-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              常驻上下文超出预算 {liveWaterline.overflowTokens.toLocaleString()}{" "}
                              tokens！注入时将按优先级（
                              <code>## pinned</code> → 其余章程 →
                              置顶排序）确定性截断尾部资料，请精简内容、调高预算或将部分条目转为按需检索。
                            </span>
                          </div>
                        )}
                      </div>

                      {!!serverBudget?.item_breakdown.length && (
                        <details className="my-3 text-xs">
                          <summary className="cursor-pointer">参考资料用量明细</summary>
                          {serverBudget.item_breakdown.map((item) => (
                            <div
                              key={item.id}
                              className="mt-2 flex items-baseline justify-between gap-2"
                            >
                              <span className="min-w-0 break-words">{item.title}</span>
                              <span className="shrink-0 text-muted-foreground">
                                {item.omitted && "已省略 · "}
                                {item.mode === "pinned"
                                  ? item.tokens.toLocaleString() + " tokens"
                                  : "按需使用"}
                              </span>
                            </div>
                          ))}
                        </details>
                      )}

                      {/* On-Demand Retrieval Pool Zone */}
                      <div className="mt-3 rounded-lg border border-dashed border-border bg-background/70 px-3 py-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <Sparkles
                              className="size-3.5 text-emerald-600 dark:text-emerald-400"
                              aria-hidden="true"
                            />
                            按需检索池（Wiki / 文献库 / 项目文件）
                          </span>
                          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                            0 tokens 常驻占用
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                          <div className="rounded-md border border-border/60 bg-card px-2.5 py-1.5">
                            <div>知识库 Wiki</div>
                            <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                              {onDemandPool?.wiki_entries ?? 0} 条
                            </div>
                          </div>
                          <div className="rounded-md border border-border/60 bg-card px-2.5 py-1.5">
                            <div>文献库</div>
                            <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                              {onDemandPool?.literature_papers ?? 0} 篇
                            </div>
                          </div>
                          <div className="rounded-md border border-border/60 bg-card px-2.5 py-1.5">
                            <div>项目共享文件</div>
                            <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                              {onDemandPool?.project_files ?? projectFiles.length} 个
                            </div>
                          </div>
                          <div className="rounded-md border border-border/60 bg-card px-2.5 py-1.5">
                            <div>按需引用资料</div>
                            <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                              {onDemandPool?.on_demand_refs ??
                                serverBudget?.on_demand_items_count ??
                                0}{" "}
                              项
                            </div>
                          </div>
                        </div>
                      </div>
                    </section>
                  </>
                )}
                {panel === "references" && (
                  <>
                    <section aria-label="管理参考资料" className="min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="max-w-sm text-sm text-muted-foreground">
                          将常用的论文、数据表和文件放在这里。排在前面的资料会优先使用。
                        </p>
                        <Button type="button" size="sm" onClick={() => editReference(null)}>
                          <Plus className="size-3.5" aria-hidden="true" />
                          添加参考资料
                        </Button>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { key: "all", label: `全部 (${pinnedItems.length})` },
                            {
                              key: "pinned",
                              label: `始终使用 (${
                                pinnedItems.filter((i) => i.mode === "pinned").length
                              })`,
                            },
                            {
                              key: "on_demand",
                              label: `按需使用 (${
                                pinnedItems.filter((i) => i.mode === "on_demand").length
                              })`,
                            },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setPinnedFilter(tab.key)}
                            className={cn(
                              "rounded-md px-2.5 py-1 text-xs transition-colors",
                              pinnedFilter === tab.key
                                ? "bg-[var(--brand)]/12 font-medium text-[var(--brand)]"
                                : "text-muted-foreground hover:bg-accent hover:text-foreground"
                            )}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>

                      <div className="mt-3 space-y-2">
                        {filteredPinnedItems.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-7 text-center">
                            <BookOpen
                              className="mx-auto mb-2 size-6 text-muted-foreground/60"
                              aria-hidden="true"
                            />
                            <p className="text-xs font-medium text-foreground">
                              {pinnedItems.length === 0 ? "还没有参考资料" : "该筛选下暂无条目"}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              可以手动添加，也可以从文献库或课题文件中选择。
                            </p>
                          </div>
                        ) : (
                          filteredPinnedItems.map((item) => {
                            const actualIndex = pinnedItems.findIndex((it) => it.id === item.id);
                            const Icon = kindIcon(item.kind);
                            const omitted = omittedItems.has(item.id);
                            const isPinnedMode = item.mode === "pinned";

                            return (
                              <article
                                key={item.id}
                                className={cn(
                                  "rounded-lg border bg-background/70 p-3 transition-colors",
                                  omitted ? "border-red-500/40 bg-red-500/5" : "border-border"
                                )}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="flex min-w-0 flex-[1_1_235px] items-start gap-2.5">
                                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
                                      <Icon className="size-3.5" aria-hidden="true" />
                                    </span>
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {item.ref_code && (
                                          <span className="bg-[var(--brand)]/12 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--brand)]">
                                            {item.ref_code}
                                          </span>
                                        )}
                                        <h3 className="truncate text-xs font-semibold text-foreground">
                                          {item.title}
                                        </h3>
                                        <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                          {PINNED_KIND_LABELS[item.kind]}
                                        </span>
                                        <span
                                          className={cn(
                                            "rounded-full px-1.5 py-0.5 font-mono text-[10px]",
                                            isPinnedMode
                                              ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                                              : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                          )}
                                        >
                                          {isPinnedMode ? `始终使用` : "按需使用"}
                                        </span>
                                        {omitted && (
                                          <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-300">
                                            超限已省略
                                          </span>
                                        )}
                                      </div>
                                      {item.summary && (
                                        <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                                          {item.summary}
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  <div className="ml-auto flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={pinnedBusy || actualIndex <= 0}
                                      aria-label={`上移“${item.title}”`}
                                      title="上移（提高优先级）"
                                      onClick={() => void handleMovePinned(actualIndex, -1)}
                                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
                                    >
                                      <ArrowUp className="size-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        pinnedBusy || actualIndex === pinnedItems.length - 1
                                      }
                                      aria-label={`下移“${item.title}”`}
                                      title="下移"
                                      onClick={() => void handleMovePinned(actualIndex, 1)}
                                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
                                    >
                                      <ArrowDown className="size-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={pinnedBusy}
                                      aria-label={
                                        isPinnedMode
                                          ? `将“${item.title}”切换为按需检索`
                                          : `将“${item.title}”切换为常驻上下文`
                                      }
                                      title={isPinnedMode ? "改为按需使用" : "改为始终使用"}
                                      onClick={() => void handleTogglePinnedMode(item)}
                                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-35"
                                    >
                                      {isPinnedMode ? (
                                        <PinOff className="size-3.5" aria-hidden="true" />
                                      ) : (
                                        <Pin className="size-3.5" aria-hidden="true" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={pinnedBusy}
                                      aria-label={`编辑置顶资料“${item.title}”`}
                                      title="编辑"
                                      onClick={() => editReference(item)}
                                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                                    >
                                      <Pencil className="size-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={pinnedBusy}
                                      aria-label={`移除置顶资料“${item.title}”`}
                                      title="移除"
                                      onClick={() => void handleRemovePinned(item)}
                                      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                                    >
                                      <Trash2 className="size-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              </article>
                            );
                          })
                        )}
                      </div>
                    </section>
                  </>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
      {/* Project Rename/Description Dialog */}
      <ProjectEditorDialog
        open={editProjectOpen}
        mode="edit"
        project={currentProjectForDialog}
        onOpenChange={setEditProjectOpen}
        onSaved={(saved) => {
          toast.success(`已更新项目「${saved.name}」。`);
          void mutate();
          void mutateProjects();
        }}
      />

      {/* Project Delete Dialog */}
      <DeleteProjectDialog
        project={deleteProjectOpen ? currentProjectForDialog : null}
        onOpenChange={setDeleteProjectOpen}
        onDeleted={() => {
          onSelectProject(DEFAULT_PROJECT_ID);
        }}
      />
    </main>
  );
}
