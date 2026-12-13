"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle as Loader2, TriangleAlert as AlertTriangle } from "@/components/kubai-icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { previewProjectDirectory } from "@/lib/projectSelection";
import {
  createProjectRequest,
  deleteProjectCascade,
  fetchProjectThreads,
  updateProjectRequest,
  type ProjectItem,
  type ProjectThreadSummary,
} from "@/app/hooks/useProjects";

export function ProjectEditorDialog({
  open,
  mode,
  project,
  onOpenChange,
  onSaved,
  onCloseAutoFocus,
}: {
  open: boolean;
  mode: "create" | "edit";
  project?: ProjectItem | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (project: ProjectItem) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (mode === "edit" && project) {
      setName(project.name);
      setDescription(project.description);
    } else {
      setName("");
      setDescription("");
    }
  }, [open, mode, project]);

  const trimmedName = name.trim();
  const directoryPreview =
    mode === "create" ? previewProjectDirectory(name) : (project?.id ?? null);

  const handleSubmit = async () => {
    if (busyRef.current || !trimmedName) return;
    if (mode === "edit" && !project) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const saved =
        mode === "create"
          ? await createProjectRequest({
              name: trimmedName,
              description: description.trim(),
            })
          : await updateProjectRequest(project!.id, {
              name: trimmedName,
              description: description.trim(),
            });
      busyRef.current = false;
      setBusy(false);
      onOpenChange(false);
      onSaved?.(saved);
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      setError(
        err instanceof Error
          ? err.message
          : mode === "create"
            ? "创建项目失败。"
            : "更新项目失败。"
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busyRef.current) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!busy}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "新建项目" : "编辑项目"}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "同一项目内的所有研究会话共享同一个工作区目录，便于沉淀连续研究资料与产物。"
              : "修改项目名称或简介，不会改变已有工作区目录路径与历史会话文件。"}
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <div className="space-y-1.5">
            <label
              htmlFor="project-editor-name"
              className="block text-xs font-medium text-foreground"
            >
              项目名称
            </label>
            <Input
              id="project-editor-name"
              autoFocus
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              placeholder="例如：耀斑预报实验、marketing"
              maxLength={60}
              disabled={busy}
            />
            <p className="text-[11px] leading-4 text-muted-foreground">
              {mode === "edit"
                ? `工作区目录：projects/${project?.id ?? ""}（不可更改）`
                : directoryPreview
                  ? `工作区目录：projects/${directoryPreview}`
                  : "工作区目录：将自动生成唯一项目目录 ID"}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="project-editor-description"
              className="block text-xs font-medium text-foreground"
            >
              项目简介（可选）
            </label>
            <Input
              id="project-editor-description"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                if (error) setError(null);
              }}
              placeholder="简要记录该项目的研究方向或用途"
              maxLength={240}
              disabled={busy}
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <DialogFooter className="pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              取消
            </Button>
            <Button type="submit" disabled={busy || !trimmedName}>
              {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              {mode === "create"
                ? busy
                  ? "创建中…"
                  : "创建项目"
                : busy
                  ? "保存中…"
                  : "保存修改"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteProjectDialog({
  project,
  onOpenChange,
  onDeleted,
  onCloseAutoFocus,
}: {
  project: ProjectItem | null;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (projectId: string) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [threadsVerified, setThreadsVerified] = useState(false);
  const [threadSummary, setThreadSummary] = useState<{
    threads: ProjectThreadSummary[];
    busyCount: number;
  }>({ threads: [], busyCount: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const loadThreads = useCallback(() => {
    if (!project) return;
    let cancelled = false;
    setError(null);
    setLoadingThreads(true);
    setThreadsVerified(false);
    setThreadSummary({ threads: [], busyCount: 0 });
    void fetchProjectThreads(project.id)
      .then((summary) => {
        if (cancelled) return;
        setThreadSummary(summary);
        setThreadsVerified(true);
        setLoadingThreads(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : "获取会话列表失败，暂时不能确认项目内会话状态。"
        );
        setLoadingThreads(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project]);

  useEffect(() => {
    return loadThreads();
  }, [loadThreads]);

  const handleConfirm = async () => {
    if (!project || project.isDefault || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await deleteProjectCascade(project.id);
      const deletedName = project.name;
      const deletedId = project.id;
      busyRef.current = false;
      setBusy(false);
      onOpenChange(false);
      toast.success(`已删除项目「${deletedName}」。`);
      onDeleted?.(deletedId);
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      setError(err instanceof Error ? err.message : "删除项目失败，请重试。");
    }
  };

  const hasBusyThreads = threadSummary.busyCount > 0;

  return (
    <Dialog
      open={project !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busyRef.current) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!busy}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>删除项目「{project?.name}」？</DialogTitle>
          <DialogDescription>
            此操作将永久删除该项目的工作区目录、运行产物以及关联研究会话，且无法撤销。
          </DialogDescription>
        </DialogHeader>

        {project && (
          <div className="space-y-3">
            <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
              <div className="flex items-center justify-between gap-2">
                <span>工作区目录</span>
                <code className="font-mono text-foreground">
                  projects/{project.id}
                </code>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>运行目录</span>
                <span className="text-foreground">{project.runs} 个</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>关联研究会话</span>
                <span className="text-foreground">
                  {loadingThreads
                    ? "正在统计…"
                    : `${threadSummary.threads.length} 个`}
                </span>
              </div>
            </div>

            {hasBusyThreads && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs leading-5 text-amber-800 dark:text-amber-300"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  该项目仍有 {threadSummary.busyCount} 个正在运行的会话，请先停止运行后再删除。
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-700 dark:text-red-300"
              >
                <span>{error}</span>
                {!busy && (
                  <button
                    type="button"
                    className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
                    onClick={() => loadThreads()}
                  >
                    重试
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleConfirm()}
            disabled={busy || loadingThreads || hasBusyThreads || !threadsVerified}
          >
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            {busy ? "删除中…" : "确认删除"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
