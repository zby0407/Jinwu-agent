"use client";

import React, { useEffect, useRef, useState } from "react";
import { Layers, TriangleAlert as AlertTriangle } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";
import {
  contextUsageTone,
  formatContextPercent,
  formatTokenCount,
  type ContextUsageSnapshot,
} from "@/lib/contextUsage";

interface ContextUsageIndicatorProps {
  usage: ContextUsageSnapshot;
  onCompact?: () => void;
  canCompact?: boolean;
  className?: string;
}

const RING_RADIUS = 7;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function ContextUsageIndicator({
  usage,
  onCompact,
  canCompact = false,
  className,
}: ContextUsageIndicatorProps) {
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const open = pinnedOpen || hovered;
  const tone = contextUsageTone(usage.percent);
  const clampedPercent = Number.isFinite(usage.percent)
    ? Math.max(0, Math.min(100, usage.percent))
    : 0;
  const dashOffset =
    RING_CIRCUMFERENCE * (1 - clampedPercent / 100);

  useEffect(() => {
    if (!pinnedOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setPinnedOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinnedOpen(false);
        setHovered(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pinnedOpen]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    },
    []
  );

  const handleMouseEnter = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setHovered(true);
  };

  const handleMouseLeave = () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => setHovered(false), 120);
  };

  const strokeClass =
    tone === "critical"
      ? "stroke-red-500 dark:stroke-red-400"
      : tone === "warning"
        ? "stroke-amber-500 dark:stroke-amber-400"
        : "stroke-[var(--brand)]";

  const textToneClass =
    tone === "critical"
      ? "text-red-600 dark:text-red-400"
      : tone === "warning"
        ? "text-amber-600 dark:text-amber-400"
        : "text-muted-foreground";

  const percentText = formatContextPercent(clampedPercent);
  const summaryLabel = `上下文占用 ${percentText}${usage.estimated ? "（估算）" : ""}`;

  const hasBreakdown =
    usage.inputTokens !== undefined ||
    usage.outputTokens !== undefined ||
    usage.cachedInputTokens !== undefined ||
    usage.reasoningOutputTokens !== undefined;

  return (
    <div
      ref={containerRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={cn("relative", className)}
    >
      <button
        type="button"
        onClick={() => setPinnedOpen((prev) => !prev)}
        aria-label={summaryLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`${summaryLabel} · ${formatTokenCount(usage.usedTokens)} / ${formatTokenCount(usage.contextWindow)}`}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2 text-xs font-medium shadow-sm backdrop-blur-md transition-colors hover:bg-accent/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          textToneClass,
          tone === "warning" && "border-amber-500/40",
          tone === "critical" && "border-red-500/45"
        )}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          className="-rotate-90 shrink-0"
          aria-hidden="true"
        >
          <circle
            cx="9"
            cy="9"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="2"
            className="stroke-border/80"
          />
          <circle
            cx="9"
            cy="9"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            className={cn("transition-[stroke-dashoffset] duration-300", strokeClass)}
          />
        </svg>
        <span className="tabular-nums text-[11.5px]">{percentText}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="上下文占用详情"
          className="absolute bottom-full right-0 z-50 mb-2 w-[min(19.5rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border/80 bg-popover/95 p-3.5 text-popover-foreground shadow-xl shadow-black/15 backdrop-blur-xl dark:shadow-black/45"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">
                上下文窗口占用
              </span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none",
                  usage.estimated
                    ? "bg-muted text-muted-foreground"
                    : "bg-[var(--brand)]/12 text-[var(--brand)]"
                )}
              >
                {usage.estimated ? "估算" : "实时"}
              </span>
            </div>
            <span
              className={cn(
                "font-mono text-xs font-semibold tabular-nums",
                tone === "critical"
                  ? "text-red-500 dark:text-red-400"
                  : tone === "warning"
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-foreground"
              )}
            >
              {percentText}
            </span>
          </div>

          <div className="mt-2.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-300",
                  tone === "critical"
                    ? "bg-red-500"
                    : tone === "warning"
                      ? "bg-amber-500"
                      : "bg-[var(--brand)]"
                )}
                style={{ width: `${Math.max(clampedPercent, usage.usedTokens > 0 ? 2 : 0)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11.5px] tabular-nums text-muted-foreground">
              <span>
                已用{" "}
                <strong className="font-medium text-foreground">
                  {formatTokenCount(usage.usedTokens)}
                </strong>
              </span>
              <span>
                上限 {formatTokenCount(usage.contextWindow)} tokens
              </span>
            </div>
          </div>

          {hasBreakdown ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/60 pt-2.5 text-[11.5px]">
              {usage.inputTokens !== undefined && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">输入</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {formatTokenCount(usage.inputTokens)}
                  </dd>
                </div>
              )}
              {usage.outputTokens !== undefined && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">输出</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {formatTokenCount(usage.outputTokens)}
                  </dd>
                </div>
              )}
              {usage.cachedInputTokens !== undefined &&
                usage.cachedInputTokens > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">缓存命中</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {formatTokenCount(usage.cachedInputTokens)}
                    </dd>
                  </div>
                )}
              {usage.reasoningOutputTokens !== undefined &&
                usage.reasoningOutputTokens > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">推理</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {formatTokenCount(usage.reasoningOutputTokens)}
                    </dd>
                  </div>
                )}
              {usage.cumulativeTotalTokens !== undefined &&
                usage.cumulativeTotalTokens > usage.usedTokens && (
                  <div className="col-span-2 flex items-center justify-between gap-2 border-t border-border/40 pt-1.5">
                    <dt className="text-muted-foreground">本会话累计消耗</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {formatTokenCount(usage.cumulativeTotalTokens)}
                    </dd>
                  </div>
                )}
            </dl>
          ) : (
            <p className="mt-2.5 border-t border-border/60 pt-2 text-[11px] leading-relaxed text-muted-foreground">
              当前模型未返回实时 token 统计，以上为基于会话内容的本地估算值（不含系统提示词与工具定义）。
            </p>
          )}

          {usage.compacted && (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Layers className="size-3 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>较早轮次已压缩以释放上下文空间</span>
            </div>
          )}

          {tone !== "normal" && (
            <div
              className={cn(
                "mt-2.5 flex items-start gap-2 rounded-xl border px-2.5 py-2 text-[11.5px] leading-relaxed",
                tone === "critical"
                  ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200"
              )}
            >
              <AlertTriangle
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <p>
                  {tone === "critical"
                    ? "上下文即将触及上限，建议立即压缩上下文或开启新对话，避免信息截断。"
                    : "上下文占用已达高水位，建议适时压缩上下文（/compact）或开启新对话。"}
                </p>
                {canCompact && onCompact && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedOpen(false);
                      setHovered(false);
                      onCompact();
                    }}
                    className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-current/25 px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-current/10"
                  >
                    立即压缩上下文
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
