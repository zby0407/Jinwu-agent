"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  LoaderCircle as Loader2,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { compact, formatElapsedDuration } from "@/components/trace/TraceCard";
import {
  formatSubAgentProgressDetail,
  formatSubAgentProgressLabel,
  type CodexSubAgentRun,
} from "@/lib/codexAssistantMessages";
import { cn } from "@/lib/utils";
import { useOptionalRealtimeActivity } from "@/providers/RealtimeActivityProvider";

function useLiveElapsedMs(
  status: CodexSubAgentRun["status"],
  startedAtMs?: number,
  completedAtMs?: number
): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (status !== "running" || !startedAtMs) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status, startedAtMs]);

  if (!startedAtMs || !Number.isFinite(startedAtMs)) return null;
  if (status === "running") return Math.max(0, now - startedAtMs);
  if (completedAtMs && Number.isFinite(completedAtMs) && completedAtMs >= startedAtMs) {
    return completedAtMs - startedAtMs;
  }
  return null;
}

export function SubAgentCallCard({
  run,
  defaultExpanded = false,
}: {
  run: CodexSubAgentRun;
  defaultExpanded?: boolean;
}) {
  const activity = useOptionalRealtimeActivity();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const running = run.status === "running";
  const failed = run.status === "failed";
  const highlighted = activity?.highlightedSubAgentId === run.id;
  const elapsedLabel = formatElapsedDuration(
    useLiveElapsedMs(run.status, run.startedAtMs, run.completedAtMs)
  );
  const latestEvent = run.progress[run.progress.length - 1];

  const inlineSummary = running && latestEvent
    ? formatSubAgentProgressLabel(latestEvent)
    : failed && run.error
      ? compact(run.error.replace(/\s+/g, " ").trim(), 90)
      : run.task
        ? compact(run.task.replace(/\s+/g, " ").trim(), 90)
        : "";

  const metaParts = [
    run.toolCount > 0 ? `${run.toolCount} 工具` : null,
    elapsedLabel,
  ].filter(Boolean);

  const handleOpenInspector = (event: React.MouseEvent) => {
    event.stopPropagation();
    activity?.openSubAgentInInspector(run.id);
  };

  return (
    <div
      id={`subagent-card-${run.id}`}
      data-testid="subagent-call-card"
      data-subagent-status={run.status}
      className={cn(
        "transition-colors",
        highlighted && "bg-muted/60 ring-1 ring-inset ring-foreground/25"
      )}
    >
      {/* Quiet single-line row — Claude Code / Cursor / Capy style */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
        className="group/subrow flex cursor-pointer items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {/* Bare monochrome status icon */}
        <span className="flex size-4 shrink-0 items-center justify-center">
          {running ? (
            <Loader2
              className="size-3.5 animate-spin text-foreground/75 motion-reduce:animate-none"
              aria-label="运行中"
            />
          ) : failed ? (
            <CircleAlert
              className="size-3.5 text-red-500/90 dark:text-red-400/90"
              aria-label="失败"
            />
          ) : (
            <Check
              className="size-3.5 text-muted-foreground/75"
              aria-label="已完成"
            />
          )}
        </span>

        {/* Agent name */}
        <span className="shrink-0 text-[13px] font-medium leading-5 text-foreground/95">
          {run.agent}
        </span>

        {/* Inline muted summary / live step */}
        {inlineSummary && (
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[12px] leading-4",
              failed
                ? "text-red-500/90 dark:text-red-400/90"
                : running
                  ? "text-foreground/70"
                  : "text-muted-foreground/75"
            )}
            title={run.task || inlineSummary}
          >
            {inlineSummary}
          </span>
        )}
        {!inlineSummary && <span className="min-w-0 flex-1" />}

        {/* Quiet mono telemetry */}
        {metaParts.length > 0 && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums leading-4 text-muted-foreground/65">
            {metaParts.join(" · ")}
          </span>
        )}

        {/* Quiet open-in-sidebar icon button */}
        {activity && (
          <button
            type="button"
            onClick={handleOpenInspector}
            aria-label="查看详情"
            title="在右侧栏查看详情"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </button>
        )}

        {/* Inline chevron */}
        <ChevronDown
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/55 transition-transform duration-150 motion-reduce:transition-none group-hover/subrow:text-foreground/80",
            !expanded && "-rotate-90"
          )}
          aria-hidden="true"
        />
      </div>

      {/* Expanded panel — flat, quiet, no nested boxes */}
      {expanded && (
        <div className="space-y-3 border-t border-border/45 bg-muted/25 px-3.5 py-3 dark:border-white/[0.06] dark:bg-[#11151c]">
          {run.task && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium tracking-wide text-muted-foreground/80">
                任务指令
              </div>
              <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground/90">
                {run.task}
              </p>
            </div>
          )}

          {run.progress.length > 0 && (
            <div>
              <div className="mb-1.5 text-[10.5px] font-medium tracking-wide text-muted-foreground/80">
                执行步骤 ({run.progress.length})
              </div>
              <div className="max-h-48 space-y-2 overflow-y-auto border-l border-border/60 pl-3 dark:border-white/[0.08]">
                {run.progress.map((event, index) => {
                  const detail = formatSubAgentProgressDetail(event).trim();
                  return (
                    <div key={index} className="text-[11.5px] leading-5">
                      <div className="font-medium text-foreground/85">
                        {formatSubAgentProgressLabel(event)}
                      </div>
                      {detail && (
                        <pre className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted-foreground/80">
                          {compact(detail, 320)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {run.resultText && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium tracking-wide text-muted-foreground/80">
                返回结果
              </div>
              <div className="max-h-60 overflow-y-auto">
                <MarkdownContent
                  content={run.resultText}
                  className="prose-sm max-w-none text-[12.5px] leading-5 text-foreground/90"
                />
              </div>
            </div>
          )}

          {run.error && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium tracking-wide text-red-500/90 dark:text-red-400/90">
                错误
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-red-600/90 dark:text-red-400/90">
                {run.error}
              </pre>
            </div>
          )}

          {activity && (
            <div className="flex justify-end pt-0.5">
              <button
                type="button"
                onClick={handleOpenInspector}
                className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>在右侧栏查看完整记录</span>
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SubAgentCallGroup({ runs }: { runs: CodexSubAgentRun[] }) {
  const [showAll, setShowAll] = useState(false);
  if (runs.length === 0) return null;

  const runningCount = runs.filter((r) => r.status === "running").length;
  const failedCount = runs.filter((r) => r.status === "failed").length;
  const visibleRuns = showAll ? runs : runs.slice(0, 4);
  const hiddenCount = runs.length - visibleRuns.length;

  const statusNote = [
    runningCount > 0 ? `${runningCount} 运行中` : null,
    failedCount > 0 ? `${failedCount} 失败` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="my-2 overflow-hidden rounded-lg border border-border/55 bg-muted/20 dark:border-white/[0.08] dark:bg-white/[0.02]"
      data-testid="subagent-call-group"
    >
      {/* Subtle monochrome header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/45 px-3 py-1.5 text-[11.5px] text-muted-foreground dark:border-white/[0.06]">
        <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
          <Bot className="size-3.5 opacity-75" aria-hidden="true" />
          <span>{runs.length === 1 ? "子 Agent" : `子 Agent · ${runs.length}`}</span>
        </span>
        {statusNote && (
          <span className="text-[11px] text-muted-foreground/80">
            {statusNote}
          </span>
        )}
      </div>

      {/* Hairline-divided rows */}
      <div className="divide-y divide-border/45 dark:divide-white/[0.06]">
        {visibleRuns.map((run) => (
          <SubAgentCallCard key={run.id} run={run} />
        ))}
      </div>

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="flex w-full items-center justify-center gap-1 border-t border-border/45 py-1.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground dark:border-white/[0.06]"
        >
          <ChevronDown className="size-3.5" aria-hidden="true" />
          展开其余 {hiddenCount} 个子 Agent
        </button>
      )}
    </div>
  );
}
