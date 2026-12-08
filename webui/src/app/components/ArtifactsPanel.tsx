"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChartBar as BarChart3, Clipboard, Code as Code2, Database, Download, ExternalLink, FileArchive, FileText, FolderSearch, GitBranch, LoaderCircle as Loader2, Package as PackageOpen, RotateCw as RefreshCw } from "@/components/kubai-icons";
import { useQueryState } from "nuqs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { ArtifactCandidate, ArtifactCategory } from "@/lib/artifacts";
import { useResearchRunActive } from "@/lib/researchRunStatus";
import { usePreviewReturnFocus } from "@/app/hooks/usePreviewReturnFocus";
import { GitGraphPanel } from "@/app/components/GitGraphPanel";
import {
  WorkspaceFileDialog,
  workspaceFileUrl,
} from "@/app/components/WorkspaceFileDialog";

const GROUPS: Array<{
  key: ArtifactCategory;
  label: string;
  Icon: typeof FileText;
}> = [
  { key: "documents", label: "报告与文档", Icon: FileText },
  { key: "figures", label: "图表", Icon: BarChart3 },
  { key: "data", label: "数据", Icon: Database },
  { key: "code", label: "代码", Icon: Code2 },
  { key: "other", label: "其他", Icon: FileArchive },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

interface ArtifactsPanelProps {
  deploymentUrl?: string;
  apiKey?: string;
}

type ArtifactsSubView = "files" | "git-graph";

export function ArtifactsPanel({
  deploymentUrl = "/be",
  apiKey,
}: ArtifactsPanelProps = {}) {
  const [threadId] = useQueryState("threadId");
  const [, setInspectorTab] = useQueryState("inspectorTab");
  const [, setWorkspacePath] = useQueryState("workspacePath");
  const [artifactsViewParam, setArtifactsViewParam] = useQueryState("artifactsView");
  const subView: ArtifactsSubView =
    artifactsViewParam === "git-graph" ? "git-graph" : "files";
  const isRunning = useResearchRunActive();
  const reduceMotion = useReducedMotion();
  const wasRunning = useRef(isRunning);
  const requestId = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactCandidate[]>([]);
  const [selected, setSelected] = useState<ArtifactCandidate | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  usePreviewReturnFocus(selected?.path ?? null, "data-artifact-path");

  const load = useCallback(
    async (showSpinner = false) => {
      if (!threadId) {
        setArtifacts([]);
        setError(null);
        setLoading(false);
        return;
      }
      const id = ++requestId.current;
      const controller = new AbortController();
      activeRequest.current?.abort();
      activeRequest.current = controller;
      if (showSpinner) setLoading(true);
      try {
        const response = await fetch(
          `/api/workspace/artifacts?${new URLSearchParams({ threadId })}`,
          { signal: controller.signal }
        );
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "无法加载产物。");
        if (id !== requestId.current || controller.signal.aborted) return;
        setArtifacts((body?.artifacts ?? []) as ArtifactCandidate[]);
        setTruncated(Boolean(body?.truncated));
        setError(null);
      } catch (reason) {
        if (id !== requestId.current || controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : "无法加载产物。");
      } finally {
        if (id === requestId.current && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [threadId]
  );

  useEffect(() => {
    setArtifacts([]);
    setSelected(null);
    setError(null);
    void load(true);
    return () => {
      activeRequest.current?.abort();
      requestId.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => void load(false), 5000);
    return () => window.clearInterval(timer);
  }, [isRunning, load]);

  useEffect(() => {
    if (wasRunning.current && !isRunning) void load(false);
    wasRunning.current = isRunning;
  }, [isRunning, load]);

  const grouped = useMemo(() => {
    const result = new Map<ArtifactCategory, ArtifactCandidate[]>();
    for (const artifact of artifacts) {
      const list = result.get(artifact.category) ?? [];
      list.push(artifact);
      result.set(artifact.category, list);
    }
    return result;
  }, [artifacts]);

  const copyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(`/${path}`);
      toast.success("已复制产物路径");
    } catch {
      toast.error("无法复制路径");
    }
  };

  const locateInWorkspace = async (path: string) => {
    await setWorkspacePath(path);
    await setInspectorTab("workspace");
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">
              {subView === "git-graph" ? "Git Graph" : "交付产物"}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {subView === "git-graph"
                ? isRunning
                  ? "实验运行中，自动跟踪检查点提交"
                  : "分支演进与提交变更记录"
                : isRunning
                  ? "实验运行中，每 5 秒自动更新"
                  : `${artifacts.length} 项交付文件`}
            </p>
          </div>
          {subView === "files" && (
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading || !threadId}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              aria-label="刷新产物"
              title="刷新产物"
            >
              <RefreshCw className={cn("size-4", loading && "animate-spin")} />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="产物视图切换"
          className="grid grid-cols-2 gap-1 rounded-md bg-muted/60 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === "files"}
            onClick={() => void setArtifactsViewParam(null)}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors",
              subView === "files"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <PackageOpen className="size-3.5 text-[var(--brand)]" aria-hidden="true" />
            交付文件
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "git-graph"}
            onClick={() => void setArtifactsViewParam("git-graph")}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-xs font-medium transition-colors",
              subView === "git-graph"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <GitBranch className="size-3.5 text-[var(--brand)]" aria-hidden="true" />
            Git Graph
          </button>
        </div>
      </div>

      {subView === "git-graph" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <GitGraphPanel
            threadId={threadId}
            deploymentUrl={deploymentUrl}
            apiKey={apiKey}
          />
        </div>
      ) : (
      <div className={cn("min-h-0 flex-1 p-3", selected ? "overflow-hidden" : "overflow-y-auto")}>
      <AnimatePresence initial={false} mode="wait">
        {selected ? (
          <motion.div
            key={selected.path}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
            transition={{ duration: reduceMotion ? 0.12 : 0.2, ease: "easeOut" }}
            className="h-full min-h-0"
          >
            <WorkspaceFileDialog
              inline
              path={selected.path}
              size={selected.size}
              readOnly
              onClose={() => setSelected(null)}
            />
          </motion.div>
        ) : (
          <motion.div
            key="artifact-file-list"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 8 }}
            transition={{ duration: reduceMotion ? 0.12 : 0.18, ease: "easeOut" }}
          >
        {loading && artifacts.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="size-5 animate-spin text-[var(--brand)]" />
          </div>
        ) : error ? (
          <div className="space-y-3 py-10 text-center">
            <p className="text-xs text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => void load(true)}
              className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
            >
              重试
            </button>
          </div>
        ) : artifacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground">
            <FileArchive className="text-[var(--brand)]/70 size-8" />
            <p className="text-sm">暂无交付文件</p>
            <p className="max-w-56 text-[11px] leading-relaxed">
              面向用户的报告、图表和数据包应写入 `deliverables/`；系统核验的数据产品也会出现在这里。
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {truncated && (
              <p className="rounded-md border border-border bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
                产物数量超过显示上限，仅展示最近扫描到的部分文件。
              </p>
            )}
            {GROUPS.map(({ key, label, Icon }) => {
              const items = grouped.get(key);
              if (!items?.length) return null;
              return (
                <section
                  key={key}
                  aria-labelledby={`artifact-${key}`}
                >
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-tertiary">
                    <Icon className="size-3.5 text-[var(--brand)]" />
                    <h3 id={`artifact-${key}`}>{label}</h3>
                    <span className="text-muted-foreground">
                      {items.length}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {items.map((artifact) => {
                      const directory = artifact.path.includes("/")
                        ? artifact.path.slice(0, artifact.path.lastIndexOf("/"))
                        : "";
                      return (
                        <article
                          key={artifact.path}
                          className="hover:border-[var(--brand)]/50 group rounded-lg border border-border/80 bg-background/60 p-2 transition-colors hover:bg-muted/40"
                        >
                          <button
                            type="button"
                            data-artifact-path={artifact.path}
                            onClick={() => setSelected(artifact)}
                            className="w-full text-left"
                            title={`预览 ${artifact.path}`}
                          >
                            <p className="truncate text-sm font-medium text-foreground">
                              {artifact.name}
                            </p>
                            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                              {directory}
                            </p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {formatBytes(artifact.size)} ·{" "}
                              {new Date(artifact.mtime).toLocaleString("zh-CN")}
                            </p>
                          </button>
                          <div className="mt-1.5 flex items-center gap-0.5 border-t border-border/60 pt-1">
                            <button
                              type="button"
                              onClick={() => setSelected(artifact)}
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                              title="预览"
                            >
                              <ExternalLink className="size-3.5" />
                            </button>
                            <a
                              href={workspaceFileUrl(
                                artifact.path,
                                true,
                                threadId
                              )}
                              download={artifact.name}
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                              title="下载"
                            >
                              <Download className="size-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => void copyPath(artifact.path)}
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                              title="复制路径"
                            >
                              <Clipboard className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void locateInWorkspace(artifact.path)
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                              title="在工作区定位"
                            >
                              <FolderSearch className="size-3.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
          </motion.div>
        )}
      </AnimatePresence>
      </div>
      )}
    </div>
  );
}
