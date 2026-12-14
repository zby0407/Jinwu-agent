"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Code as Code2, Database, Download, File as FileIcon, FileText, Folder, GitBranch, Image as ImageIcon, LoaderCircle as Loader2, RotateCw as RefreshCw } from "@/components/kubai-icons";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { WorkspaceFileDialog } from "@/app/components/WorkspaceFileDialog";
import { usePreviewReturnFocus } from "@/app/hooks/usePreviewReturnFocus";
import type { WorkspaceEntry } from "@/app/api/workspace/route";
import type { WorkspaceGitStatus } from "@/lib/server/workspaceGit";
import { useQueryState } from "nuqs";
import useSWR from "swr";
import { fetchProjectThreads, useActiveProjectId, useProjects } from "@/app/hooks/useProjects";

function entryKey(entry: WorkspaceEntry) {
  return entry.sourceRun ? `${entry.sourceRun}:${entry.path}` : entry.path;
}

async function listProject(threadId: string, path: string, recursive = false): Promise<{
  entries: WorkspaceEntry[];
  truncated: boolean;
  incomplete: boolean;
  projectId?: string;
}> {
  const params = new URLSearchParams({ path, threadId, scope: "project" });
  if (recursive) params.set("recursive", "1");
  const res = await fetch(`/api/workspace?${params}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || "无法加载工作区。");
  return {
    entries: (body?.entries ?? []) as WorkspaceEntry[],
    truncated: !!body?.truncated,
    incomplete: !!body?.incomplete,
    projectId: body?.projectId,
  };
}

// Research-artifact categories for the "by type" view. Order here is render order.
const CATEGORIES = [
  {
    key: "docs",
    label: "论文与文档",
    Icon: FileText,
    exts: [
      "pdf",
      "tex",
      "bib",
      "md",
      "markdown",
      "txt",
      "docx",
      "doc",
      "rtf",
      "odt",
    ],
  },
  {
    key: "figures",
    label: "图表",
    Icon: ImageIcon,
    exts: [
      "png",
      "jpg",
      "jpeg",
      "gif",
      "svg",
      "webp",
      "bmp",
      "tiff",
      "tif",
      "eps",
    ],
  },
  {
    key: "data",
    label: "数据",
    Icon: Database,
    exts: [
      "json",
      "jsonl",
      "csv",
      "tsv",
      "xlsx",
      "xls",
      "parquet",
      "pkl",
      "npy",
      "npz",
      "h5",
      "hdf5",
      "db",
      "sqlite",
      "yaml",
      "yml",
      "xml",
    ],
  },
  {
    key: "code",
    label: "代码",
    Icon: Code2,
    exts: [
      "py",
      "ipynb",
      "js",
      "ts",
      "tsx",
      "jsx",
      "sh",
      "bash",
      "r",
      "jl",
      "cpp",
      "cc",
      "c",
      "h",
      "hpp",
      "java",
      "go",
      "rs",
      "m",
      "rb",
    ],
  },
] as const;
const OTHER = { key: "other", label: "其他", Icon: FileIcon } as const;

const EXT_TO_CATEGORY: Record<string, string> = {};
for (const cat of CATEGORIES) {
  for (const ext of cat.exts) EXT_TO_CATEGORY[ext] = cat.key;
}

type ViewMode = "tree" | "type";
type ProjectView = { projectId: string; view: ViewMode; expanded: Set<string> };

const SYSTEM_METADATA_FILES = new Set([
  "task.json",
  "input_manifest.json",
  "context_snapshot.json",
]);

function visibleEntry(entry: WorkspaceEntry): boolean {
  return !(
    !entry.path.includes("/") &&
    entry.type === "file" &&
    SYSTEM_METADATA_FILES.has(entry.name)
  );
}

type WorkspacePanelProps = {
  previewExpanded?: boolean;
  onPreviewExpandedChange?: (expanded: boolean) => void;
};

export function WorkspacePanel(props: WorkspacePanelProps) {
  const [threadId] = useQueryState("threadId");
  const [activeProject] = useActiveProjectId();
  const lastView = useRef<ProjectView | null>(null);
  const draft = useSWR(threadId ? null : ["project-files", activeProject],
    async ([, id]) => {
      const { threads } = await fetchProjectThreads(id);
      return threads[0]?.id ?? null;
    }, { revalidateOnFocus: false, shouldRetryOnError: false });
  const anchor = threadId || draft.data;
  if (!anchor) {
    return (
      <p className="px-2 py-6 text-center text-xs text-muted-foreground">
        {draft.error ? "无法确认项目会话，请稍后重试。" : draft.isLoading
          ? "正在加载项目文件…" : "项目工作区暂无文件。上传文件或开始研究后，文件将在这里显示。"}
      </p>
    );
  }
  return <ProjectFiles key={threadId || `draft:${activeProject}:${anchor}`} {...props}
    threadId={anchor} draftProject={threadId ? undefined : activeProject} lastView={lastView} />;
}

function ProjectFiles({
  threadId,
  draftProject,
  lastView,
  previewExpanded = false,
  onPreviewExpandedChange,
}: WorkspacePanelProps & {
  threadId: string;
  draftProject?: string;
  lastView: React.RefObject<ProjectView | null>;
}) {
  const reduceMotion = useReducedMotion();
  const { projects } = useProjects();
  const [projectId, setProjectId] = useState<string>();
  const [incomplete, setIncomplete] = useState(false);
  const [workspacePath, setWorkspacePath] = useQueryState("workspacePath");
  const [view, setView] = useState<ViewMode>("tree");

  // --- Tree view state (listing cache keyed by dir path; "" = root) ---
  const [children, setChildren] = useState<Record<string, WorkspaceEntry[]>>(
    {}
  );
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [rootLoading, setRootLoading] = useState(false);

  // --- By-type view state (flat recursive listing) ---
  const [allFiles, setAllFiles] = useState<WorkspaceEntry[] | null>(null);
  const [typeLoading, setTypeLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [gitStatus, setGitStatus] = useState<WorkspaceGitStatus | null>(null);
  const [selected, setSelected] = useState<WorkspaceEntry | null>(null);
  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);
  const restored = useRef(false);
  usePreviewReturnFocus(selected ? entryKey(selected) : null, "data-workspace-path");

  const load = useCallback(async (path: string, recursive = false) => {
    const data = await listProject(threadId, path, recursive);
    if (draftProject && data.projectId !== draftProject) {
      throw new Error("无法确认文件所属项目。");
    }
    setProjectId(data.projectId);
    setIncomplete(data.incomplete);
    setTruncated(data.truncated);
    return data.entries;
  }, [threadId, draftProject]);

  const loadDir = useCallback(
    async (path: string) => {
      setLoading((prev) => new Set(prev).add(path));
      try {
        const entries = await load(path);
        setChildren((prev) => ({ ...prev, [path]: entries }));
        if (path === "") setError(null);
        return entries;
      } catch (err) {
        if (path === "") {
          setError(err instanceof Error ? err.message : "加载失败。");
        }
        throw err;
      } finally {
        setLoading((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    },
    [load]
  );

  const loadAll = useCallback(async () => {
    setTypeLoading(true);
    try {
      setAllFiles(await load("", true));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败。");
    } finally {
      setTypeLoading(false);
    }
  }, [load]);

  const loadGitStatus = useCallback(async () => {
    if (draftProject) {
      setGitStatus(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/workspace/git?${new URLSearchParams({ threadId })}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error("git status unavailable");
      setGitStatus((await res.json()) as WorkspaceGitStatus);
    } catch {
      setGitStatus(null);
    }
  }, [threadId, draftProject]);

  // Initial tree load. loadDir surfaces root failures via `error`; catch the
  // rejection here so it doesn't become an unhandled promise rejection.
  useEffect(() => {
    onPreviewExpandedChange?.(false);
    setRootLoading(true);
    void loadGitStatus();
    void loadDir("")
      .catch(() => {})
      .finally(() => setRootLoading(false));
  }, [threadId, loadDir, loadGitStatus, onPreviewExpandedChange]);

  useEffect(() => {
    if (!projectId) return;
    const previous = lastView.current;
    if (!restored.current) {
      restored.current = true;
      if (previous?.projectId === projectId && !workspacePath) {
        setView(previous.view);
        setExpanded(previous.expanded);
        void Promise.allSettled([...previous.expanded].map(loadDir));
        return;
      }
    }
    lastView.current = { projectId, view, expanded };
  }, [projectId, view, expanded, workspacePath, lastView, loadDir]);

  // Checkpoint status is small and read-only; poll gently so the completion
  // checkpoint becomes visible without requiring a manual tree refresh.
  useEffect(() => {
    if (!threadId) return;
    const timer = window.setInterval(() => void loadGitStatus(), 10000);
    return () => window.clearInterval(timer);
  }, [threadId, loadGitStatus]);

  // Load the flat listing the first time the by-type view is opened.
  useEffect(() => {
    if (view === "type" && allFiles === null && !typeLoading) void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // The artifacts panel can deep-link to a file in the workspace. Switch to
  // tree view, load and expand every ancestor, then open the existing viewer.
  useEffect(() => {
    if (!workspacePath || !threadId) return;
    let cancelled = false;
    const reveal = async () => {
      const normalized = workspacePath
        .replaceAll("\\", "/")
        .replace(/^\/+/, "");
      const parts = normalized.split("/").filter(Boolean);
      if (parts.length === 0) return;
      const ancestors = parts
        .slice(0, -1)
        .map((_, index) => parts.slice(0, index + 1).join("/"));
      setView("tree");
      setExpanded(new Set(ancestors));
      const results = await Promise.allSettled(["", ...ancestors].map((path) => loadDir(path)));
      if (cancelled) return;
      const parent = results.at(-1);
      const entry = parent?.status === "fulfilled" && parent.value.find(
        (candidate) =>
          candidate.path === normalized && candidate.type === "file" && !candidate.readOnly
      );
      if (entry) {
        setHighlightedPath(entryKey(entry));
        window.setTimeout(() => {
          document
            .querySelector<HTMLElement>(
              `[data-workspace-path="${CSS.escape(entryKey(entry))}"]`
            )
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 50);
        window.setTimeout(() => setHighlightedPath(null), 2200);
      }
      await setWorkspacePath(null);
    };
    void reveal();
    return () => {
      cancelled = true;
    };
  }, [workspacePath, threadId, loadDir, setWorkspacePath]);

  const refresh = useCallback(async () => {
    setError(null);
    void loadGitStatus();
    if (view === "type") {
      await loadAll();
      return;
    }
    setRootLoading(true);
    // Re-fetch the root plus every currently-expanded dir so an open tree stays
    // open and in sync with what the agent has written since.
    await Promise.allSettled(["", ...expanded].map((p) => loadDir(p)));
    setRootLoading(false);
  }, [view, expanded, loadDir, loadAll, loadGitStatus]);

  useEffect(() => {
    const onUpload = (event: Event) => {
      if ((event as CustomEvent).detail?.threadId === threadId) void refresh();
    };
    window.addEventListener("jw:workspace-upload", onUpload);
    return () => window.removeEventListener("jw:workspace-upload", onUpload);
  }, [threadId, refresh]);

  const toggleDir = useCallback(
    (path: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(path)) {
          next.delete(path);
        } else {
          next.add(path);
          if (!children[path]) void loadDir(path).catch(() => {});
        }
        return next;
      });
    },
    [children, loadDir]
  );

  // Group the flat listing into categories (newest first within each group).
  const grouped = useMemo(() => {
    const map: Record<string, WorkspaceEntry[]> = {};
    for (const f of allFiles ?? []) {
      if (!visibleEntry(f)) continue;
      const key = EXT_TO_CATEGORY[f.ext] ?? OTHER.key;
      (map[key] ??= []).push(f);
    }
    for (const list of Object.values(map)) {
      list.sort((a, b) => b.mtime - a.mtime);
    }
    return map;
  }, [allFiles]);

  const refreshing = view === "type" ? typeLoading : rootLoading;

  const renderEntries = (path: string, depth: number): React.ReactNode => {
    const entries = children[path];
    if (!entries) return null;
    if (entries.length === 0 && depth === 0) {
      return (
        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
          工作区中暂无文件
        </p>
      );
    }
    return entries.filter(visibleEntry).map((entry) => {
      const isOpen = expanded.has(entry.path);
      const isLoadingDir = loading.has(entry.path);
      return (
        <div key={entryKey(entry)}>
          <button
            type="button"
            data-workspace-path={entryKey(entry)}
            onClick={() =>
              entry.type === "dir"
                ? toggleDir(entry.path)
                : setSelected(entry)
            }
            className={cn(
              "flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-sm text-foreground transition-colors hover:bg-muted",
              highlightedPath === entryKey(entry) &&
                "bg-[var(--brand)]/15 ring-[var(--brand)]/70 ring-1 ring-inset"
            )}
            style={{ paddingLeft: `${depth * 14 + 4}px` }}
            title={[entry.name, entry.sourceLabel].filter(Boolean).join(" · ")}
          >
            {entry.type === "dir" ? (
              <>
                <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                  {isLoadingDir ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : isOpen ? (
                    <ChevronDown className="size-3.5" />
                  ) : (
                    <ChevronRight className="size-3.5" />
                  )}
                </span>
                <Folder className="size-4 shrink-0 text-[var(--brand)]" />
              </>
            ) : (
              <>
                <span className="size-4 shrink-0" />
                <FileText className="size-4 shrink-0 text-muted-foreground" />
              </>
            )}
            <span className="truncate">{entry.name}</span>
            {entry.sourceLabel && <span className="ml-auto max-w-[48%] truncate text-[11px] text-muted-foreground">{entry.sourceLabel}</span>}
          </button>
          {entry.type === "dir" &&
            isOpen &&
            renderEntries(entry.path, depth + 1)}
        </div>
      );
    });
  };

  const renderByType = (): React.ReactNode => {
    if (!allFiles) return null;
    if (allFiles.length === 0) {
      return (
        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
          工作区中暂无文件
        </p>
      );
    }
    const groups = [...CATEGORIES, OTHER];
    return (
      <div className="space-y-3">
        {truncated && (
          <p className="px-1 text-[11px] text-muted-foreground">
            仅显示前若干文件，工作区内容已超出显示上限。
          </p>
        )}
        {groups.map((cat) => {
          const files = grouped[cat.key];
          if (!files || files.length === 0) return null;
          const Icon = cat.Icon;
          return (
            <div key={cat.key}>
              <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                <Icon className="size-3.5" />
                {cat.label}
                <span className="text-muted-foreground">({files.length})</span>
              </div>
              {files.map((f) => {
                const dir = f.path.includes("/")
                  ? f.path.slice(0, f.path.lastIndexOf("/"))
                  : "";
                return (
                  <button
                    key={entryKey(f)}
                    type="button"
                    data-workspace-path={entryKey(f)}
                    onClick={() => setSelected(f)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-left text-sm text-foreground transition-colors hover:bg-muted"
                    title={[f.path, f.sourceLabel].filter(Boolean).join(" · ")}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{f.name}</span>
                    {(dir || f.sourceLabel) && (
                      <span className="ml-auto max-w-[55%] truncate pl-2 text-[11px] text-muted-foreground">
                        {[f.sourceLabel, dir].filter(Boolean).join(" / ")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AnimatePresence initial={false} mode="wait">
        {selected ? (
          <motion.div
            key={entryKey(selected)}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
            transition={{ duration: reduceMotion ? 0.12 : 0.2, ease: "easeOut" }}
            className="min-h-0 flex-1"
          >
            <WorkspaceFileDialog
              inline
              path={selected.path}
              size={selected.size}
              previewThreadId={threadId}
              sourceRun={selected.sourceRun}
              sourceLabel={selected.sourceLabel}
              readOnly={!!draftProject || selected.readOnly}
              onClose={() => {
                onPreviewExpandedChange?.(false);
                setSelected(null);
              }}
              onChanged={refresh}
              expanded={previewExpanded}
              onExpandedChange={onPreviewExpandedChange}
            />
          </motion.div>
        ) : (
          <motion.div
            key="workspace-file-list"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 8 }}
            transition={{ duration: reduceMotion ? 0.12 : 0.18, ease: "easeOut" }}
            className="flex min-h-0 flex-1 flex-col"
          >
      {projectId && (
        <div className="truncate px-1 pb-2 text-xs text-muted-foreground">
          项目文件 · {projects.find((p) => p.id === projectId)?.name ?? projectId}
        </div>
      )}
      {incomplete && <p className="pb-2 text-xs text-muted-foreground">未能获取全部会话，部分项目文件可能未显示。</p>}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-1.5">
        {/* Tree / By-type toggle */}
        <div className="flex items-center gap-0.5 rounded-md bg-muted p-0.5 text-xs">
          {(["tree", "type"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setView(m)}
              className={cn(
                "rounded px-2 py-0.5 font-medium transition-colors",
                view === m
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
              aria-pressed={view === m}
            >
              {m === "tree" ? "目录树" : "按类型"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5">
          {!draftProject && <a
            href={
              threadId
                ? `/api/workspace/download?${new URLSearchParams({ threadId })}`
                : "#"
            }
            download
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="仅下载当前运行目录，不包含其他来源的文件"
          >
            <Download className="size-3.5" />
            当前运行
          </a>}
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="刷新工作区"
            title="刷新"
          >
            <RefreshCw
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </button>
        </div>
      </div>

      {gitStatus?.enabled && (
        <div
          className="mb-1.5 flex min-w-0 items-center gap-1.5 rounded-md border border-border/70 bg-muted/30 px-2 py-1 text-[11px] text-muted-foreground"
          title={
            gitStatus.lastCommit
              ? `最近检查点 ${gitStatus.lastCommit.hash} · ${gitStatus.lastCommit.subject}`
              : "原生 git 工作区已启用"
          }
        >
          <GitBranch className="size-3.5 shrink-0 text-[var(--brand)]" />
          <span className="shrink-0 font-medium text-foreground">
            {gitStatus.branch || "main"}
          </span>
          <span className="shrink-0">
            {gitStatus.clean
              ? "已 checkpoint"
              : `${gitStatus.changedFiles ?? 0} 个未提交变更`}
          </span>
          {gitStatus.lastCommit && (
            <span className="min-w-0 truncate">
              · {gitStatus.lastCommit.hash} {gitStatus.lastCommit.subject}
            </span>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {error}
          </p>
        ) : view === "tree" ? (
          rootLoading && !children[""] ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="-mx-1">{renderEntries("", 0)}</div>
          )
        ) : typeLoading && allFiles === null ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          </div>
        ) : (
          renderByType()
        )}
      </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
