"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Clipboard, FileCode as FileCode2, GitBranch, GitCommit as GitCommitHorizontal, GitMerge, LoaderCircle as Loader2, RotateCw as RefreshCw, Search, Tag, X } from "@/components/kubai-icons";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  computeGitGraphLayout,
  parseUnifiedDiff,
  type GitCommitDetail,
  type GitGraphCommit,
  type GitGraphPayload,
  type GitGraphRow,
  type GitRefBadge,
  type ExperimentLedgerEntry,
} from "@/lib/gitGraph";
import { useResearchRunActive } from "@/lib/researchRunStatus";

const ROW_HEIGHT = 44;
const LANE_SPACING = 14;
const GRAPH_PADDING_X = 10;
const NODE_RADIUS = 4;

function laneX(lane: number): number {
  return GRAPH_PADDING_X + lane * LANE_SPACING;
}

function statusBadgeMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case "A":
      return {
        label: "A",
        cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
      };
    case "D":
      return {
        label: "D",
        cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
      };
    case "R":
      return {
        label: "R",
        cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
      };
    default:
      return {
        label: status || "M",
        cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
      };
  }
}

function RefPill({ refBadge }: { refBadge: GitRefBadge }) {
  if (refBadge.kind === "tag") {
    return (
      <span className="inline-flex max-w-[110px] items-center gap-0.5 truncate rounded border border-amber-500/35 bg-amber-500/10 px-1 py-0 text-[10px] font-medium leading-4 text-amber-700 dark:text-amber-300">
        <Tag className="size-2.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{refBadge.name}</span>
      </span>
    );
  }
  if (refBadge.kind === "remote") {
    return (
      <span className="inline-flex max-w-[110px] items-center gap-0.5 truncate rounded border border-border bg-muted/70 px-1 py-0 text-[10px] font-medium leading-4 text-muted-foreground">
        <span className="truncate">{refBadge.name}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex max-w-[120px] items-center gap-0.5 truncate rounded border px-1 py-0 text-[10px] font-medium leading-4",
        refBadge.current
          ? "border-[var(--brand)]/50 bg-[var(--brand)]/15 text-[var(--brand)]"
          : "border-border bg-muted/50 text-foreground/80"
      )}
    >
      <GitBranch className="size-2.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{refBadge.name}</span>
    </span>
  );
}

function RowGraphSvg({
  row,
  maxLane,
  selected,
}: {
  row: GitGraphRow<GitGraphCommit>;
  maxLane: number;
  selected: boolean;
}) {
  const width = Math.max(
    28,
    GRAPH_PADDING_X * 2 + Math.min(maxLane, 8) * LANE_SPACING
  );
  const midY = ROW_HEIGHT / 2;
  const cx = laneX(row.lane);

  // Set of lanes handled explicitly by edges / incoming merges so we don't double-draw.
  const incomingFromSet = new Set(row.incomingMerges.map((m) => m.fromLane));
  const outgoingToSet = new Set(row.edges.map((e) => e.toLane));

  return (
    <svg
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      {/* Straight vertical segments arriving from above */}
      {row.topLines.map((line) => {
        if (incomingFromSet.has(line.lane)) return null;
        const x = laneX(line.lane);
        return (
          <line
            key={`top-${line.lane}`}
            x1={x}
            y1={0}
            x2={x}
            y2={line.lane === row.lane ? midY : ROW_HEIGHT}
            stroke={line.color}
            strokeWidth={1.75}
            strokeLinecap="round"
            opacity={line.lane === row.lane ? 1 : 0.78}
          />
        );
      })}

      {/* Incoming branch convergences from above into this commit node */}
      {row.incomingMerges.map((m) => {
        const x1 = laneX(m.fromLane);
        const x2 = laneX(m.toLane);
        const d = `M ${x1} 0 C ${x1} ${midY * 0.65}, ${x2} ${midY * 0.35}, ${x2} ${midY}`;
        return (
          <path
            key={`in-${m.fromLane}-${m.toLane}`}
            d={d}
            fill="none"
            stroke={m.color}
            strokeWidth={1.75}
            strokeLinecap="round"
          />
        );
      })}

      {/* Straight vertical segments continuing below for untouched lanes */}
      {row.bottomLines.map((line) => {
        if (line.lane === row.lane || outgoingToSet.has(line.lane)) return null;
        const alreadyFull = row.topLines.some(
          (t) => t.lane === line.lane && !incomingFromSet.has(t.lane)
        );
        if (alreadyFull) return null;
        const x = laneX(line.lane);
        return (
          <line
            key={`bot-${line.lane}`}
            x1={x}
            y1={midY}
            x2={x}
            y2={ROW_HEIGHT}
            stroke={line.color}
            strokeWidth={1.75}
            strokeLinecap="round"
            opacity={0.78}
          />
        );
      })}

      {/* Edges leaving this commit to each parent lane */}
      {row.edges.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const x2 = laneX(edge.toLane);
        if (x1 === x2) {
          return (
            <line
              key={`edge-${idx}`}
              x1={x1}
              y1={midY}
              x2={x2}
              y2={ROW_HEIGHT}
              stroke={edge.color}
              strokeWidth={1.75}
              strokeLinecap="round"
            />
          );
        }
        const d = `M ${x1} ${midY} C ${x1} ${midY + (ROW_HEIGHT - midY) * 0.65}, ${x2} ${midY + (ROW_HEIGHT - midY) * 0.35}, ${x2} ${ROW_HEIGHT}`;
        return (
          <path
            key={`edge-${idx}`}
            d={d}
            fill="none"
            stroke={edge.color}
            strokeWidth={1.75}
            strokeLinecap="round"
          />
        );
      })}

      {/* Commit node */}
      {selected && (
        <circle
          cx={cx}
          cy={midY}
          r={NODE_RADIUS + 3}
          fill="none"
          stroke={row.color}
          strokeWidth={1.5}
          opacity={0.45}
        />
      )}
      <circle
        cx={cx}
        cy={midY}
        r={row.commit.isHead ? NODE_RADIUS + 0.75 : NODE_RADIUS}
        fill={row.commit.parents.length > 1 ? "hsl(var(--background))" : row.color}
        stroke={row.color}
        strokeWidth={row.commit.parents.length > 1 ? 2 : 1.5}
      />
    </svg>
  );
}

interface GitGraphPanelProps {
  threadId: string | null;
  deploymentUrl: string;
  apiKey?: string;
}

export function GitGraphPanel({
  threadId,
  deploymentUrl,
  apiKey,
}: GitGraphPanelProps) {
  const isRunning = useResearchRunActive();
  const wasRunning = useRef(isRunning);
  const graphReqId = useRef(0);
  const graphAbort = useRef<AbortController | null>(null);
  const detailReqId = useRef(0);
  const detailAbort = useRef<AbortController | null>(null);

  const [graph, setGraph] = useState<GitGraphPayload | null>(null);
  const [branchFilter, setBranchFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [limit, setLimit] = useState<number>(60);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [experimentName, setExperimentName] = useState("");
  const [experimentHypothesis, setExperimentHypothesis] = useState("");
  const [experimentBusy, setExperimentBusy] = useState(false);
  const [ledger, setLedger] = useState<ExperimentLedgerEntry[]>([]);

  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [detail, setDetail] = useState<GitCommitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [expandedDiffPath, setExpandedDiffPath] = useState<string | null>(null);

  const baseUrl = useMemo(() => {
    const trimmed = deploymentUrl?.trim();
    return trimmed ? trimmed.replace(/\/+$/, "") : "/be";
  }, [deploymentUrl]);

  const loadGraph = useCallback(
    async (showSpinner = false) => {
      if (!threadId) {
        setGraph(null);
        setError(null);
        setLoading(false);
        return;
      }
      const id = ++graphReqId.current;
      const controller = new AbortController();
      graphAbort.current?.abort();
      graphAbort.current = controller;
      if (showSpinner) setLoading(true);
      try {
        const params = new URLSearchParams({
          threadId,
          limit: String(limit),
        });
        if (branchFilter) params.set("branch", branchFilter);
        const res = await fetch(
          `${baseUrl}/api/workspace/git/graph?${params.toString()}`,
          {
            cache: "no-store",
            signal: controller.signal,
            headers: apiKey ? { "X-Api-Key": apiKey } : undefined,
          }
        );
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(body?.error || "无法加载工作区 Git 图谱。");
        }
        if (id !== graphReqId.current || controller.signal.aborted) return;
        setGraph(body as GitGraphPayload);
        setError(null);
      } catch (reason) {
        if (id !== graphReqId.current || controller.signal.aborted) return;
        setError(
          reason instanceof Error ? reason.message : "无法加载工作区 Git 图谱。"
        );
      } finally {
        if (id === graphReqId.current && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [threadId, baseUrl, apiKey, limit, branchFilter]
  );

  const loadLedger = useCallback(async () => {
    if (!threadId) {
      setLedger([]);
      return;
    }
    try {
      const params = new URLSearchParams({ threadId, limit: "100" });
      const res = await fetch(`${baseUrl}/api/workspace/ledger?${params.toString()}`, {
        cache: "no-store",
        headers: apiKey ? { "X-Api-Key": apiKey } : undefined,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "无法加载实验台账。");
      setLedger(Array.isArray(body?.entries) ? body.entries : []);
    } catch {
      setLedger([]);
    }
  }, [threadId, baseUrl, apiKey]);

  const loadCommitDetail = useCallback(
    async (sha: string) => {
      if (!threadId) return;
      const id = ++detailReqId.current;
      const controller = new AbortController();
      detailAbort.current?.abort();
      detailAbort.current = controller;
      setDetailLoading(true);
      setDetailError(null);
      setExpandedDiffPath(null);
      try {
        const params = new URLSearchParams({ threadId });
        const res = await fetch(
          `${baseUrl}/api/workspace/git/commits/${encodeURIComponent(sha)}?${params.toString()}`,
          {
            cache: "no-store",
            signal: controller.signal,
            headers: apiKey ? { "X-Api-Key": apiKey } : undefined,
          }
        );
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(body?.error || "无法读取提交详情。");
        }
        if (id !== detailReqId.current || controller.signal.aborted) return;
        const parsed = body as GitCommitDetail;
        setDetail(parsed);
        if (parsed.files?.length === 1) {
          setExpandedDiffPath(parsed.files[0].path);
        }
      } catch (reason) {
        if (id !== detailReqId.current || controller.signal.aborted) return;
        setDetailError(
          reason instanceof Error ? reason.message : "无法读取提交详情。"
        );
      } finally {
        if (id === detailReqId.current && !controller.signal.aborted) {
          setDetailLoading(false);
        }
      }
    },
    [threadId, baseUrl, apiKey]
  );

  useEffect(() => {
    setSelectedSha(null);
    setDetail(null);
    setDetailError(null);
    setBranchFilter("");
    setSearchQuery("");
    setLimit(60);
    setLedger([]);
  }, [threadId]);

  useEffect(() => {
    void loadGraph(true);
    return () => {
      graphAbort.current?.abort();
      graphReqId.current += 1;
    };
  }, [loadGraph]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      void loadGraph(false);
      void loadLedger();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [isRunning, loadGraph, loadLedger]);

  useEffect(() => {
    if (wasRunning.current && !isRunning) {
      void loadGraph(false);
      void loadLedger();
    }
    wasRunning.current = isRunning;
  }, [isRunning, loadGraph, loadLedger]);

  const handleSelectCommit = (sha: string) => {
    if (selectedSha === sha) {
      setSelectedSha(null);
      setDetail(null);
      setDetailError(null);
      return;
    }
    setSelectedSha(sha);
    void loadCommitDetail(sha);
  };

  const copySha = async (sha: string) => {
    try {
      await navigator.clipboard.writeText(sha);
      toast.success(`已复制提交 ${sha.slice(0, 7)}`);
    } catch {
      toast.error("无法复制提交哈希");
    }
  };

  const mutateExperiment = async (action: string, values: Record<string, unknown>) => {
    if (!threadId) return;
    setExperimentBusy(true);
    try {
      const response = await fetch(
        `${baseUrl}/api/workspace/git/experiments?threadId=${encodeURIComponent(threadId)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { "X-Api-Key": apiKey } : {}),
          },
          body: JSON.stringify({ action, ...values }),
        }
      );
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error || "实验操作失败。");
      if (action === "start") {
        setExperimentName("");
        setExperimentHypothesis("");
      }
      await loadGraph(true);
      toast.success(action === "promote" ? "实验已合入项目工作区" : action === "archive" ? "实验已归档" : "实验分支已创建");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "实验操作失败。");
    } finally {
      setExperimentBusy(false);
    }
  };

  const commits = useMemo(() => graph?.commits ?? [], [graph]);
  const filteredCommits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return commits;
    return commits.filter(
      (c) =>
        c.subject.toLowerCase().includes(q) ||
        c.shortSha.toLowerCase().includes(q) ||
        c.sha.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        c.refs.some((r) => r.name.toLowerCase().includes(q))
    );
  }, [commits, searchQuery]);
  const layout = useMemo(
    () => computeGitGraphLayout(filteredCommits),
    [filteredCommits]
  );
  const diffSections = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseUnifiedDiff>[number]>();
    for (const sec of parseUnifiedDiff(detail?.diff ?? "")) {
      map.set(sec.path, sec);
    }
    return map;
  }, [detail]);

  const disabledReasonText = useMemo(() => {
    if (!threadId) return "请先选择或新建一个研究会话。";
    switch (graph?.reason) {
      case "unbound-thread":
        return "当前会话尚未绑定工作区，发送第一条消息后会自动初始化。";
      case "not-a-git-worktree":
        return "当前任务工作区尚未初始化 Git 仓库。";
      case "git-not-found":
        return "后端环境未检测到 git 命令。";
      default:
        return "当前工作区暂不可用 Git 图谱。";
    }
  }, [threadId, graph?.reason]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="git-graph-panel">
      {/* Compact status + branch filter bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/80 bg-muted/20 px-3 py-1.5">
        {graph?.enabled ? (
          <>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground">
              <GitBranch className="size-3 text-[var(--brand)]" aria-hidden="true" />
              <span className="max-w-[96px] truncate">{graph.branch || "HEAD"}</span>
            </span>
            <span
              className={cn(
                "rounded px-1.5 py-0 text-[10px] leading-4",
                graph.clean
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              )}
            >
              {graph.clean ? "干净" : `${graph.changedFiles ?? 0} 处未提交`}
            </span>
            {graph.branches && graph.branches.length > 1 && (
              <select
                aria-label="筛选分支"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="ml-auto h-7 max-w-[136px] rounded border border-border bg-background px-1.5 py-0 text-[11px] leading-tight text-foreground focus:outline-none focus:ring-1 focus:ring-[var(--brand)]"
              >
                <option value="">全部分支 ({graph.branches.length})</option>
                {graph.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.current ? `* ${b.name}` : b.name}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <span className="text-[11px] text-muted-foreground">只读 Git 图谱</span>
        )}
        <button
          type="button"
          onClick={() => void loadGraph(true)}
          disabled={loading || !threadId}
          className={cn(
            "inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50",
            !(graph?.enabled && graph.branches && graph.branches.length > 1) &&
              "ml-auto"
          )}
          aria-label="刷新 Git 图谱"
          title="刷新 Git 图谱"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </button>
      </div>

      {graph?.enabled && (
        <section aria-label="项目实验" className="max-h-56 shrink-0 space-y-2 overflow-y-auto border-b border-border px-3 py-2">
          <form
            className="flex flex-wrap gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void mutateExperiment("start", { name: experimentName, hypothesis: experimentHypothesis });
            }}
          >
            <input aria-label="实验名称" value={experimentName} onChange={(event) => setExperimentName(event.target.value)} placeholder="实验名称" className="h-7 min-w-24 flex-1 rounded border border-border bg-background px-2 text-[11px]" />
            <input aria-label="实验假设" value={experimentHypothesis} onChange={(event) => setExperimentHypothesis(event.target.value)} placeholder="假设" className="h-7 min-w-28 flex-[2] rounded border border-border bg-background px-2 text-[11px]" />
            <button disabled={experimentBusy || !experimentName.trim()} className="h-7 rounded bg-[var(--brand)] px-2 text-[11px] text-white disabled:opacity-50">开始实验</button>
          </form>
          {(graph.experiments ?? []).map((experiment) => (
            <article key={experiment.branch} className="rounded border border-border/80 bg-background/70 px-2 py-1.5 text-[11px]">
              <div className="flex items-center gap-2">
                <GitBranch className="size-3 shrink-0 text-[var(--brand)]" />
                <span className="font-medium">{experiment.name}</span>
                <span className="font-mono text-muted-foreground">{experiment.branch}</span>
                <span className="ml-auto text-muted-foreground">{experiment.status}</span>
                {experiment.status === "active" && <>
                  <button disabled={experimentBusy} onClick={() => void mutateExperiment("promote", { branch: experiment.branch })} className="rounded border border-border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">合入</button>
                  <button disabled={experimentBusy} onClick={() => void mutateExperiment("archive", { branch: experiment.branch })} className="rounded border border-border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">归档</button>
                </>}
              </div>
              {experiment.hypothesis && <p className="mt-1 text-muted-foreground">假设：{experiment.hypothesis}</p>}
              <div className="mt-1 flex flex-wrap gap-x-3 text-muted-foreground">
                {Object.entries(experiment.metrics ?? {}).map(([key, value]) => <span key={key}>{key}: {String(value)}</span>)}
                {(experiment.diff?.files ?? []).map((file) => <span key={file.path}>{file.status} {file.path}</span>)}
              </div>
              {experiment.diff?.summary && <pre className="mt-1 whitespace-pre-wrap text-[10px] text-muted-foreground">{experiment.diff.summary}</pre>}
            </article>
          ))}
        </section>
      )}

      {ledger.length > 0 && (
        <section aria-label="实验台账" className="max-h-56 shrink-0 overflow-y-auto border-b border-border px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-[11px] font-medium">实验台账</h3>
            <span className="text-[10px] text-muted-foreground">{ledger.length} 条记录</span>
          </div>
          <div className="space-y-1.5">
            {ledger.map((entry, index) => (
              <article key={`${entry.recorded_at}-${index}`} className="rounded border border-border/70 bg-background/70 px-2 py-1 text-[10px]">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{entry.name || entry.branch || entry.event}</span>
                  <span className="text-muted-foreground">{entry.status || entry.event}</span>
                  <time className="ml-auto text-muted-foreground" dateTime={entry.recorded_at}>{new Date(entry.recorded_at).toLocaleString()}</time>
                </div>
                {(entry.hypothesis || entry.reason) && <p className="mt-0.5 text-muted-foreground">{entry.hypothesis || entry.reason}</p>}
                {entry.changed_variables?.length ? <p className="mt-0.5 text-muted-foreground">改动变量：{entry.changed_variables.join(", ")}</p> : null}
                {entry.data_fingerprint && <p className="mt-0.5 truncate font-mono text-muted-foreground">数据指纹：{entry.data_fingerprint}</p>}
                {entry.metrics && Object.keys(entry.metrics).length > 0 && <p className="mt-0.5 text-muted-foreground">指标：{Object.entries(entry.metrics).map(([key, value]) => `${key} ${String(value)}`).join(" · ")}</p>}
                {entry.tag && <p className="mt-0.5 font-mono text-muted-foreground">标签：{entry.tag}</p>}
                {entry.commit && <button type="button" onClick={() => handleSelectCommit(entry.commit!)} className="mt-0.5 font-mono text-[var(--brand)] hover:underline">提交 {entry.commit.slice(0, 7)}</button>}
                {entry.artifacts?.map((artifact) => <a key={artifact} href={artifact} className="mt-0.5 block truncate text-[var(--brand)] hover:underline">{artifact}</a>)}
              </article>
            ))}
          </div>
        </section>
      )}

      {graph?.enabled && commits.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 px-3 py-1.5">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选提交说明、哈希或分支…"
              aria-label="搜索提交"
              className="h-6 w-full rounded border border-border bg-background pl-6 pr-6 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[var(--brand)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="清除搜索"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main split: commit DAG list + optional commit detail drawer */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && !graph ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-5 animate-spin text-[var(--brand)]" />
            </div>
          ) : error ? (
            <div className="space-y-2.5 px-3 py-10 text-center">
              <p className="text-xs text-destructive">{error}</p>
              <button
                type="button"
                onClick={() => void loadGraph(true)}
                className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
              >
                重试
              </button>
            </div>
          ) : !graph?.enabled ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-14 text-center text-muted-foreground">
              <GitBranch className="size-8 text-[var(--brand)]/60" />
              <p className="text-sm text-foreground/85">暂无 Git 图谱</p>
              <p className="max-w-56 text-[11px] leading-relaxed">
                {disabledReasonText}
              </p>
            </div>
          ) : layout.rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-14 text-center text-muted-foreground">
              <GitCommitHorizontal className="size-8 text-[var(--brand)]/60" />
              <p className="text-sm text-foreground/85">
                {searchQuery.trim() ? "未找到匹配的提交" : "尚无提交记录"}
              </p>
              <p className="max-w-56 text-[11px] leading-relaxed">
                {searchQuery.trim()
                  ? "请尝试更换关键词或清除筛选条件。"
                  : "任务回合结束后会自动生成工作区检查点，届时会在此展示提交图谱。"}
              </p>
            </div>
          ) : (
            <div role="list" aria-label="Git 提交图谱" className="divide-y divide-border/40">
              {layout.rows.map((row) => {
                const { commit } = row;
                const isSelected = selectedSha === commit.sha;
                const isMerge = commit.parents.length > 1;
                return (
                  <button
                    key={commit.sha}
                    type="button"
                    role="listitem"
                    data-testid={`git-commit-${commit.shortSha}`}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectCommit(commit.sha)}
                    className={cn(
                      "flex w-full items-center gap-1.5 px-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isSelected && "bg-[var(--brand)]/10 hover:bg-[var(--brand)]/15"
                    )}
                    style={{ minHeight: ROW_HEIGHT }}
                  >
                    <RowGraphSvg
                      row={row}
                      maxLane={layout.maxLane}
                      selected={isSelected}
                    />
                    <div className="min-w-0 flex-1 py-1">
                      <div className="flex items-center gap-1">
                        {isMerge && (
                          <GitMerge
                            className="size-3 shrink-0 text-purple-600 dark:text-purple-400"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate text-xs font-medium text-foreground">
                          {commit.subject || "(无提交说明)"}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                        <span className="font-mono text-[10px] text-foreground/75">
                          {commit.shortSha}
                        </span>
                        {commit.refs.slice(0, 3).map((refBadge) => (
                          <RefPill
                            key={`${refBadge.kind}-${refBadge.name}`}
                            refBadge={refBadge}
                          />
                        ))}
                        <span className="truncate">
                          {commit.authorName} · {commit.relativeTime}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
              {graph.truncated && (
                <div className="p-2 text-center">
                  <button
                    type="button"
                    onClick={() => setLimit((prev) => Math.min(200, prev + 60))}
                    className="rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    加载更多提交
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Commit detail inspector pane */}
        {selectedSha && (
          <section
            aria-label="提交变更详情"
            data-testid="git-commit-detail"
            className="flex max-h-[52%] min-h-[180px] shrink-0 flex-col border-t-2 border-border bg-card"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-foreground">
                  {detail?.subject ?? "加载提交详情…"}
                </p>
                {detail && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span className="font-mono">{detail.shortSha}</span>
                    <span>{detail.authorName}</span>
                    <span>·</span>
                    <span>{detail.relativeTime}</span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {detail && (
                  <button
                    type="button"
                    onClick={() => void copySha(detail.sha)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    title="复制完整 SHA"
                    aria-label="复制完整 SHA"
                  >
                    <Clipboard className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSha(null);
                    setDetail(null);
                  }}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="关闭详情"
                  aria-label="关闭详情"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {detailLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="size-4 animate-spin text-[var(--brand)]" />
                </div>
              ) : detailError ? (
                <p className="py-4 text-center text-xs text-destructive">
                  {detailError}
                </p>
              ) : detail ? (
                <div className="space-y-2.5">
                  {detail.body && (
                    <p className="whitespace-pre-wrap rounded bg-muted/40 p-2 text-[11px] leading-relaxed text-foreground/85">
                      {detail.body}
                    </p>
                  )}

                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <span>{detail.stats.filesChanged} 个文件变更</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      +{detail.stats.additions}
                    </span>
                    <span className="font-mono text-rose-600 dark:text-rose-400">
                      -{detail.stats.deletions}
                    </span>
                  </div>

                  {detail.files.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      此提交没有文件差异。
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {detail.files.map((file) => {
                        const badge = statusBadgeMeta(file.status);
                        const isOpen = expandedDiffPath === file.path;
                        const section = diffSections.get(file.path);
                        return (
                          <div
                            key={file.path}
                            className="overflow-hidden rounded-md border border-border/80 bg-background/70"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedDiffPath(isOpen ? null : file.path)
                              }
                              className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] hover:bg-muted/50"
                            >
                              {isOpen ? (
                                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                              )}
                              <span
                                className={cn(
                                  "inline-flex size-4 shrink-0 items-center justify-center rounded border font-mono text-[10px] font-semibold",
                                  badge.cls
                                )}
                              >
                                {badge.label}
                              </span>
                              <FileCode2
                                className="size-3 shrink-0 text-muted-foreground"
                                aria-hidden="true"
                              />
                              <span
                                className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground"
                                title={
                                  file.oldPath
                                    ? `${file.oldPath} -> ${file.path}`
                                    : file.path
                                }
                              >
                                {file.path}
                              </span>
                              {file.binary ? (
                                <span className="shrink-0 text-[10px] text-muted-foreground">
                                  二进制
                                </span>
                              ) : (
                                <span className="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                                  {file.additions > 0 && (
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      +{file.additions}
                                    </span>
                                  )}
                                  {file.deletions > 0 && (
                                    <span className="text-rose-600 dark:text-rose-400">
                                      -{file.deletions}
                                    </span>
                                  )}
                                </span>
                              )}
                            </button>

                            {isOpen && (
                              <div className="max-h-52 overflow-auto border-t border-border/70 bg-muted/20 font-mono text-[11px] leading-[1.45]">
                                {file.binary ? (
                                  <p className="px-2.5 py-2 text-muted-foreground">
                                    二进制文件，不支持文本 Diff 预览。
                                  </p>
                                ) : section && section.lines.length > 0 ? (
                                  <pre className="m-0 py-1">
                                    {section.lines.map((line, i) => (
                                      <div
                                        key={i}
                                        className={cn(
                                          "whitespace-pre px-2",
                                          line.kind === "add" &&
                                            "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
                                          line.kind === "del" &&
                                            "bg-rose-500/15 text-rose-800 dark:text-rose-200",
                                          line.kind === "hunk" &&
                                            "bg-sky-500/10 text-sky-700 dark:text-sky-300",
                                          line.kind === "context" &&
                                            "text-foreground/80",
                                          line.kind === "meta" &&
                                            "text-muted-foreground"
                                        )}
                                      >
                                        {line.text || " "}
                                      </div>
                                    ))}
                                  </pre>
                                ) : (
                                  <p className="px-2.5 py-2 text-muted-foreground">
                                    无文本差异内容。
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {detail.diffTruncated && (
                    <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">
                      本次提交 Diff 体积较大，预览已截断至前 128 KB。
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
