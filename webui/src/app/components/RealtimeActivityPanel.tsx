"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ClipboardCheck,
  LoaderCircle as Loader2,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { compact, formatElapsedDuration } from "@/components/trace/TraceCard";
import {
  expertAssignment, expertDisplayName,
  formatSubAgentProgressDetail,
  formatSubAgentProgressLabel,
  type CodexSubAgentProgressEvent,
  type CodexSubAgentRun,
} from "@/lib/codexAssistantMessages";
import { lastTextOf } from "@/lib/subAgentActivity";
import { cn } from "@/lib/utils";
import { useRealtimeActivity } from "@/providers/RealtimeActivityProvider";

type StatusFilter = "all" | "running" | "completed" | "failed";

function useLiveElapsedLabel(
  status: CodexSubAgentRun["status"],
  startedAtMs?: number,
  completedAtMs?: number
): string | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (status !== "running" || !startedAtMs) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status, startedAtMs]);

  if (!startedAtMs || !Number.isFinite(startedAtMs)) return null;
  if (status === "running") {
    return formatElapsedDuration(Math.max(0, now - startedAtMs));
  }
  if (completedAtMs && Number.isFinite(completedAtMs) && completedAtMs >= startedAtMs) {
    return formatElapsedDuration(completedAtMs - startedAtMs);
  }
  return null;
}

function StatusIcon({ status }: { status: CodexSubAgentRun["status"] }) {
  if (status === "running") return <Loader2 className="size-3.5 animate-spin text-amber-600 dark:text-amber-400" aria-hidden />;
  if (status === "failed") return <CircleAlert className="size-3.5 text-destructive" aria-hidden />;
  return <CircleCheck className="size-3.5 text-muted-foreground" aria-hidden />;
}

function StatusText({
  status,
  elapsedLabel,
}: {
  status: CodexSubAgentRun["status"];
  elapsedLabel?: string | null;
}) {
  const running = status === "running";
  const failed = status === "failed";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-[11px] font-medium",
        running
          ? "text-foreground/85"
          : failed
            ? "text-red-500/90 dark:text-red-400/90"
            : "text-muted-foreground"
      )}
    >
      <span>{running ? "运行中" : failed ? "失败" : "已完成"}</span>
      {elapsedLabel && (
        <span className="font-mono tabular-nums opacity-75">· {elapsedLabel}</span>
      )}
    </span>
  );
}

function ProgressEventRow({ event }: { event: CodexSubAgentProgressEvent }) {
  const detail = formatSubAgentProgressDetail(event).trim();
  const [open, setOpen] = useState(false);
  const hasLongDetail = detail.length > 140 || detail.includes("\n");

  return (
    <div className="py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground/90">
          {formatSubAgentProgressLabel(event)}
        </span>
        {detail && hasLongDetail && (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {open ? "收起" : "展开"}
            {open ? (
              <ChevronDown className="size-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
      {detail && (
        <pre
          className={cn(
            "mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted-foreground/85",
            !open && hasLongDetail && "line-clamp-3"
          )}
        >
          {open || !hasLongDetail ? detail : compact(detail, 220)}
        </pre>
      )}
    </div>
  );
}

function SubAgentListRow({
  run,
  onSelect,
}: {
  run: CodexSubAgentRun;
  onSelect: () => void;
}) {
  const { expert, automatic, task } = expertAssignment(run);
  const elapsedLabel = useLiveElapsedLabel(
    run.status,
    run.startedAtMs,
    run.completedAtMs
  );
  const latestEvent = run.progress[run.progress.length - 1];
  const running = run.status === "running";

  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid="inspector-subagent-item"
      className="group relative flex w-full flex-col gap-1 rounded-lg py-2.5 pr-2.5 pl-8 text-left transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="absolute top-3.5 left-2.5"><StatusIcon status={run.status} /></span>
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium text-foreground">
          {expert || expertDisplayName(run.agent)}
          {automatic && <span className="text-xs font-normal text-muted-foreground"> · 金乌邀请</span>}
        </span>
        <StatusText status={run.status} elapsedLabel={elapsedLabel} />
      </span>

      {task && (
        <span className="line-clamp-2 text-[13px] leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {task}
        </span>
      )}

      <span className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate font-mono tabular-nums">
          {[
            run.toolCount > 0 ? `${run.toolCount} 工具` : null,
            run.progress.length > 0 ? `${run.progress.length} 步` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {running && latestEvent ? (
          <span className="truncate text-foreground/75">
            {formatSubAgentProgressLabel(latestEvent)}
          </span>
        ) : (
          <ChevronRight
            className="size-3.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100"
            aria-hidden="true"
          />
        )}
      </span>
    </button>
  );
}

function SubAgentDetailView({
  run,
  onBack,
  onLocate,
}: {
  run: CodexSubAgentRun;
  onBack: () => void;
  onLocate: () => void;
}) {
  const { expert, automatic, task } = expertAssignment(run);
  const elapsedLabel = useLiveElapsedLabel(
    run.status,
    run.startedAtMs,
    run.completedAtMs
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          返回列表
        </button>
        <button
          type="button"
          onClick={onLocate}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title="在主对话流中定位该子 Agent"
        >
          <span>定位到对话</span>
          <ArrowUpRight className="size-3" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {/* Summary header */}
        <div className="space-y-1 border-b border-border/60 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {expert || expertDisplayName(run.agent)}{automatic && " · 金乌邀请"}
            </span>
            <span className="inline-flex items-center gap-1">
              <StatusIcon status={run.status} />
              <StatusText status={run.status} elapsedLabel={elapsedLabel} />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11px] text-muted-foreground/80">
            <span>{run.native ? "原生子 Agent" : "金乌子 Agent"}</span>
            {run.toolCount > 0 && <span>· {run.toolCount} 工具</span>}
            <span>· {run.progress.length} 步</span>
          </div>
        </div>

        {/* Task prompt */}
        {task && (
          <section className="space-y-1">
            <h4 className="text-[11px] font-medium text-muted-foreground">
              任务指令
            </h4>
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
              {task}
            </p>
          </section>
        )}

        {/* Activity stream */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-medium text-muted-foreground">
              执行活动流
            </h4>
            <span className="font-mono text-[11px] text-muted-foreground/75 tabular-nums">
              {run.progress.length} 步
            </span>
          </div>
          {run.progress.length > 0 ? (
            <div className="divide-y divide-border/50 border-l border-border/60 pl-3">
              {run.progress.map((event, index) => (
                <ProgressEventRow key={index} event={event} />
              ))}
            </div>
          ) : (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {run.status === "running"
                ? "正在等待子 Agent 上报执行步骤…"
                : "暂无详细执行步骤记录"}
            </p>
          )}
        </section>

        {/* Final output */}
        {run.resultText && (
          <section className="space-y-1.5 border-t border-border/60 pt-3">
            <h4 className="text-[11px] font-medium text-muted-foreground">
              返回结果
            </h4>
            <MarkdownContent
              content={run.resultText}
              className="prose-sm max-w-none text-xs leading-5"
            />
          </section>
        )}

        {/* Error */}
        {run.error && (
          <section className="space-y-1.5 border-t border-border/60 pt-3">
            <h4 className="text-[11px] font-medium text-red-500/90 dark:text-red-400/90">
              错误信息
            </h4>
            <pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-red-600/90 dark:text-red-400/90">
              {run.error}
            </pre>
          </section>
        )}
      </div>
    </div>
  );
}

export function RealtimeActivityPanel() {
  const {
    state,
    selectedSubAgentId,
    selectSubAgent,
    locateSubAgentInChat,
  } = useRealtimeActivity();
  const [filter, setFilter] = useState<StatusFilter>("all");

  const allRuns = useMemo<CodexSubAgentRun[]>(() => {
    const legacyRuns: CodexSubAgentRun[] = state.subAgents.map((agent) => {
      const progress: CodexSubAgentProgressEvent[] = agent.steps.map((step) => {
        if (step.kind === "tool_call") {
          return {
            type: "tool_start",
            name: step.name,
            input: JSON.stringify(step.args),
          };
        }
        if (step.kind === "tool_result") {
          return {
            type: "tool_end",
            name: step.name,
            output: step.text,
          };
        }
        return {
          type: "child_message",
          name: "子 Agent 消息",
          output: step.text,
        };
      });
      return {
        id: agent.key,
        jobId: agent.key,
        agent: agent.name,
        task: lastTextOf(agent.steps).slice(0, 140),
        status: "running",
        state: "running",
        native: false,
        progress,
        resultText: "",
        error: "",
        toolCount: agent.steps.filter((s) => s.kind === "tool_call").length,
      };
    });

    const combined = [...state.subAgentRuns, ...legacyRuns];
    return combined
      .map((run, index) => ({ run, index }))
      .sort((a, b) => {
        const aRunning = a.run.status === "running" ? 1 : 0;
        const bRunning = b.run.status === "running" ? 1 : 0;
        if (aRunning !== bRunning) return bRunning - aRunning;
        const aTime = a.run.startedAtMs ?? 0;
        const bTime = b.run.startedAtMs ?? 0;
        if (aTime !== bTime) return bTime - aTime;
        return b.index - a.index;
      })
      .map((entry) => entry.run);
  }, [state.subAgentRuns, state.subAgents]);

  const selectedRun = useMemo(
    () =>
      selectedSubAgentId
        ? allRuns.find((run) => run.id === selectedSubAgentId) ?? null
        : null,
    [allRuns, selectedSubAgentId]
  );

  const counts = useMemo(() => {
    let running = 0;
    let completed = 0;
    let failed = 0;
    for (const run of allRuns) {
      if (run.status === "running") running += 1;
      else if (run.status === "completed") completed += 1;
      else if (run.status === "failed") failed += 1;
    }
    return { all: allRuns.length, running, completed, failed };
  }, [allRuns]);

  const filteredRuns = useMemo(() => {
    if (filter === "all") return allRuns;
    return allRuns.filter((run) => run.status === filter);
  }, [allRuns, filter]);

  return (
    <div className="flex h-full flex-col bg-[var(--canvas-bg)]">
      {selectedRun ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SubAgentDetailView
            run={selectedRun}
            onBack={() => selectSubAgent(null)}
            onLocate={() => locateSubAgentInChat(selectedRun.id)}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {counts.all > 0 && (
            <div role="group" aria-label="按任务状态筛选" className="flex shrink-0 flex-wrap items-center gap-1 px-3 pt-3 pb-1">
              {(
                [
                  { id: "all", label: "全部", count: counts.all },
                  { id: "running", label: "运行中", count: counts.running },
                  { id: "completed", label: "已完成", count: counts.completed },
                  { id: "failed", label: "失败", count: counts.failed },
                ] as const
              ).map((chip) => {
                if (chip.id !== "all" && chip.count === 0) return null;
                const active = filter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(chip.id)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                      active
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <span>{chip.label}</span>
                    <span className="font-mono tabular-nums opacity-70">{chip.count}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
            {filteredRuns.length > 0 ? (
              filteredRuns.map((run) => (
                <SubAgentListRow
                  key={run.id}
                  run={run}
                  onSelect={() => selectSubAgent(run.id)}
                />
              ))
            ) : (
              <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-4 text-center">
                <ClipboardCheck
                  className="size-5 text-muted-foreground/60"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-foreground/90">
                  {counts.all === 0
                    ? "当前会话暂无任务"
                    : "该状态下暂无任务"}
                </p>
                <p className="max-w-60 text-[11px] leading-relaxed text-muted-foreground">
                  {counts.all === 0
                    ? "金乌分派任务后，你可以在这里查看各位专家的进度和结果。"
                    : "切换上方筛选条件可查看其他任务。"}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
