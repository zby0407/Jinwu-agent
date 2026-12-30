"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash as Trash2,
  X,
} from "@/components/kubai-icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatFullTime } from "@/lib/time";
import { projectIdFromWorkspacePath } from "@/lib/projectSelection";
import { useThreads } from "@/app/hooks/useThreads";
import {
  useActiveProjectId,
  useProjects,
  type ProjectItem,
} from "@/app/hooks/useProjects";
import {
  DeleteProjectDialog,
  ProjectEditorDialog,
} from "@/app/components/ProjectDialogs";
import { useRuntimeStatus } from "@/providers/ClientProvider";

type EditorState =
  | { mode: "create" }
  | { mode: "edit"; project: ProjectItem }
  | null;

function formatCreatedAt(iso: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return formatFullTime(date);
}

export function ProjectsSettings({
  onStartChatInProject,
  onOpenProjectHome,
}: {
  onStartChatInProject?: (projectId: string) => void;
  onOpenProjectHome?: (projectId: string) => void;
}) {
  const { backendReady, agentRuntime } = useRuntimeStatus();
  const { projects, isLoading, isValidating, error, mutate } = useProjects(true);
  const [activeProjectId, selectActiveProject] = useActiveProjectId();
  const threads = useThreads({
    enabled: backendReady,
    limit: 200,
    runtime: agentRuntime,
  });

  const [search, setSearch] = useState("");
  const [editorState, setEditorState] = useState<EditorState>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectItem | null>(null);

  const threadStatsByProject = useMemo(() => {
    const map = new Map<string, { total: number; busy: number }>();
    const seen = new Set<string>();
    for (const row of threads.data?.flat() ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      if (row.kind === "bot" || row.kind === "cron") continue;
      const pid = projectIdFromWorkspacePath(row.cwd);
      if (!pid) continue;
      const current = map.get(pid) ?? { total: 0, busy: 0 };
      current.total += 1;
      if (row.status === "busy") current.busy += 1;
      map.set(pid, current);
    }
    return map;
  }, [threads.data]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (project) =>
        project.name.toLowerCase().includes(q) ||
        project.id.toLowerCase().includes(q) ||
        project.description.toLowerCase().includes(q)
    );
  }, [projects, search]);

  return (
    <main className="h-full overflow-y-auto bg-background text-foreground" aria-label="项目管理">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">项目管理</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              管理研究项目与共享工作区。同一项目内的研究会话共享工作目录，不同项目彼此隔离。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void mutate()}
              disabled={isValidating}
            >
              <RefreshCw
                className={cn("size-3.5", isValidating && "animate-spin")}
                aria-hidden="true"
              />
              刷新
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setEditorState({ mode: "create" })}
            >
              <FolderPlus className="size-3.5" aria-hidden="true" />
              新建项目
            </Button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索项目名称、简介或目录 ID…"
              aria-label="搜索项目"
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full rounded-lg border border-border bg-card py-1 pl-8 pr-8 text-sm outline-none transition-colors placeholder:text-muted-foreground/80 focus:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
            />
            {search && (
              <button
                type="button"
                aria-label="清除项目搜索"
                onClick={() => setSearch("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {search.trim()
              ? `匹配 ${filteredProjects.length} / ${projects.length} 个项目`
              : `共 ${projects.length} 个项目`}
          </p>
        </div>

        <div className="mt-4 space-y-3">
          {isLoading && projects.length === 0 && (
            <div className="space-y-3" aria-live="polite">
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-24 w-full rounded-xl" />
            </div>
          )}

          {error && projects.length === 0 && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <span>{error.message}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void mutate()}
              >
                重试
              </Button>
            </div>
          )}

          {!isLoading && !error && projects.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-card/50 px-6 py-10 text-center">
              <FolderOpen
                className="mx-auto mb-2 size-8 text-muted-foreground/70"
                aria-hidden="true"
              />
              <p className="text-sm font-medium text-foreground">暂无项目</p>
              <p className="mt-1 text-xs text-muted-foreground">
                点击右上角“新建项目”创建第一个研究项目工作区。
              </p>
            </div>
          )}

          {!isLoading &&
            !error &&
            projects.length > 0 &&
            filteredProjects.length === 0 && (
              <div className="rounded-xl border border-dashed border-border bg-card/50 px-6 py-10 text-center text-sm text-muted-foreground">
                没有匹配“{search.trim()}”的项目。
              </div>
            )}

          {filteredProjects.map((project) => {
            const isActive = project.id === activeProjectId;
            const stats = threadStatsByProject.get(project.id) ?? {
              total: 0,
              busy: 0,
            };
            const createdLabel = formatCreatedAt(project.createdAt);

            return (
              <article
                key={project.id}
                className={cn(
                  "rounded-xl border bg-card p-4 shadow-sm transition-colors",
                  isActive ? "border-[var(--brand)]/45" : "border-border"
                )}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={cn(
                        "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border",
                        isActive
                          ? "border-[var(--brand)]/30 bg-accent text-[var(--brand)]"
                          : "border-border bg-muted/40 text-muted-foreground"
                      )}
                    >
                      {isActive ? (
                        <FolderOpen className="size-4" aria-hidden="true" />
                      ) : (
                        <Folder className="size-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-semibold text-foreground">
                          {project.name}
                        </h2>
                        {project.isDefault && (
                          <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                            默认
                          </span>
                        )}
                        {isActive && (
                          <span className="rounded-full bg-[var(--brand)]/12 px-2 py-0.5 text-[11px] font-medium text-[var(--brand)]">
                            当前新会话
                          </span>
                        )}
                        <code className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          projects/{project.id}
                        </code>
                      </div>

                      {project.description && (
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          {project.description}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>{stats.total} 个会话</span>
                        {stats.busy > 0 && (
                          <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400">
                            <span className="size-1.5 rounded-full bg-blue-500" />
                            {stats.busy} 个运行中
                          </span>
                        )}
                        <span>{project.runs} 个运行目录</span>
                        {project.hasInstructions && (
                          <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                            已配章程
                          </span>
                        )}
                        {(project.pinnedCount ?? 0) > 0 && (
                          <span>{project.pinnedCount} 项置顶资料</span>
                        )}
                        {createdLabel && <span>创建于 {createdLabel}</span>}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {onOpenProjectHome && (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={() => onOpenProjectHome(project.id)}
                      >
                        <FolderOpen className="size-3.5" aria-hidden="true" />
                        课题主页
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant={isActive ? "secondary" : "outline"}
                      size="sm"
                      disabled={isActive}
                      onClick={() => {
                        selectActiveProject(project.id);
                        toast.success(`已将「${project.name}」设为当前默认项目。`);
                      }}
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                      {isActive ? "当前默认" : "设为当前"}
                    </Button>
                    {onStartChatInProject && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onStartChatInProject(project.id)}
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        新建会话
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`编辑项目“${project.name}”`}
                      title="编辑项目"
                      className="size-8"
                      onClick={() => setEditorState({ mode: "edit", project })}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={project.isDefault}
                      aria-label={
                        project.isDefault
                          ? "默认项目不可删除"
                          : `删除项目“${project.name}”`
                      }
                      title={project.isDefault ? "默认项目不可删除" : "删除项目"}
                      className={cn(
                        "size-8",
                        !project.isDefault &&
                          "text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
                      )}
                      onClick={() => setDeleteTarget(project)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <ProjectEditorDialog
        open={editorState !== null}
        mode={editorState?.mode ?? "create"}
        project={editorState?.mode === "edit" ? editorState.project : null}
        onOpenChange={(open) => {
          if (!open) setEditorState(null);
        }}
        onSaved={(saved) => {
          if (editorState?.mode === "create") {
            selectActiveProject(saved.id);
            toast.success(`已创建项目「${saved.name}」。`);
          } else {
            toast.success(`已更新项目「${saved.name}」。`);
          }
        }}
      />

      <DeleteProjectDialog
        project={deleteTarget}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      />
    </main>
  );
}
