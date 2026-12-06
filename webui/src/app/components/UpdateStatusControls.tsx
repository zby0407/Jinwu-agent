"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarClock, LoaderCircle as Loader2, RotateCw as RefreshCw, ShieldCheck } from "@/components/kubai-icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  fetchUpdateCenterStatus,
  startUpdateCenterRefresh,
  type UpdateCenterRun,
  type UpdateCenterServiceState,
  type UpdateKind,
} from "@/lib/updateCenter";
import { cn } from "@/lib/utils";

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusLabel(status: string | undefined): string {
  switch (status) {
    case "ok":
      return "完成";
    case "partial":
      return "部分完成";
    case "busy":
      return "占用中";
    case "error":
      return "失败";
    default:
      return status || "未知";
  }
}

function itemStatusLabel(status: string | undefined): string {
  switch (status) {
    case "updated":
      return "已更新";
    case "unchanged":
      return "未变化";
    case "ok":
      return "完成";
    case "partial":
      return "部分完成";
    case "failed":
      return "失败";
    case "skipped":
      return "跳过";
    case "running":
      return "进行中";
    default:
      return "等待";
  }
}

function runResultText(kind: UpdateKind, run: UpdateCenterRun | null): string {
  if (!run) return "尚无更新记录";
  const summary = run.summary ?? {};
  if (kind === "data") {
    return `更新 ${summary.updated_count ?? 0} 项 · 未变化 ${
      summary.unchanged_count ?? 0
    } 项 · 失败 ${summary.failed_count ?? 0} 项`;
  }
  return `候选 ${summary.result_count ?? 0} 篇 · 新增来源 ${
    summary.new_source_count ?? 0
  } 篇 · 失败 ${summary.failed_count ?? 0} 项`;
}

function autoText(service: UpdateCenterServiceState | null | undefined): string {
  if (!service) return "正在读取自动更新状态…";
  if (!service.auto_update.enabled) return "自动更新已在后端配置中停用";
  if (!service.auto_update.scheduler_enabled) {
    return "自动更新调度器未在当前后端运行";
  }
  const hour = String(service.auto_update.hour_utc).padStart(2, "0");
  const next = service.auto_update.next_due_at
    ? `，下次 ${formatDateTime(service.auto_update.next_due_at)}`
    : "";
  return `每天 ${hour}:00 UTC 自动检查${next}`;
}

/** Shared manual-update control with live progress and last-run receipt. */
export function UpdateStatusControls({
  kind,
  title,
  description,
  className,
  onSettled,
}: {
  kind: UpdateKind;
  title?: string;
  description?: string;
  className?: string;
  onSettled?: () => void;
}) {
  const [service, setService] = useState<UpdateCenterServiceState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const lastRunId = useRef<string | null>(null);
  const sawInitialStatus = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  const load = useCallback(async () => {
    try {
      const status = await fetchUpdateCenterStatus();
      setService(status[kind]);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取更新状态。");
    }
  }, [kind]);

  const running = Boolean(service?.is_running);
  useEffect(() => {
    void load();
    const interval = running || starting ? 2000 : 15000;
    const timer = window.setInterval(() => void load(), interval);
    return () => window.clearInterval(timer);
  }, [load, running, starting]);

  useEffect(() => {
    if (!service) return;
    const currentRunId = service.last_run?.run_id ?? null;
    if (!sawInitialStatus.current) {
      sawInitialStatus.current = true;
      lastRunId.current = currentRunId;
      return;
    }
    if (currentRunId && currentRunId !== lastRunId.current) {
      lastRunId.current = currentRunId;
      onSettledRef.current?.();
    }
  }, [service]);

  async function start() {
    setStarting(true);
    try {
      const result = await startUpdateCenterRefresh(kind);
      await load();
      if (result.outcome === "already_running") {
        toast.info("更新已经在进行中。");
      } else {
        toast.success(kind === "data" ? "已开始更新内置数据。" : "已开始更新文献订阅。");
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "无法启动更新。");
    } finally {
      setStarting(false);
    }
  }

  const active = service?.running ?? null;
  const lastRun = service?.last_run ?? null;
  const currentItem = active?.items.find((item) => item.id === active.current_item);
  const progress = active
    ? Math.min(100, Math.round(((active.completed_items ?? 0) / Math.max(active.total_items ?? 1, 1)) * 100))
    : 0;
  const heading = title ?? (kind === "data" ? "内置数据更新" : "文献库更新");
  const actionLabel = kind === "data" ? "立即更新数据" : "立即更新文献";

  return (
    <section
      aria-label={`${heading}状态`}
      className={cn(
        "rounded-xl border border-border bg-card/90 px-3 py-2.5 shadow-sm",
        className
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 text-[var(--brand)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
            {active ? (
              <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground">
                正在更新 {active.completed_items}/{active.total_items}
              </span>
            ) : lastRun ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                  lastRun.status === "ok" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200",
                  lastRun.status === "partial" && "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-200",
                  (lastRun.status === "error" || lastRun.status === "busy") &&
                    "bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-200"
                )}
              >
                上次{statusLabel(lastRun.status)}
              </span>
            ) : (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                尚未更新
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {active
              ? `${active.message ?? "正在更新"}${
                  currentItem?.title ? `：${currentItem.title}` : ""
                }`
              : lastRun
              ? `${formatDateTime(lastRun.finished_at ?? lastRun.started_at)} · ${runResultText(
                  kind,
                  lastRun
                )}${lastRun.summary?.message ? ` · ${lastRun.summary.message}` : ""}`
              : description ??
                (kind === "data"
                  ? "从权威源重新校验并登记内置观测数据。"
                  : "按订阅方向检索最新文献候选。")}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] leading-4 text-muted-foreground">
            <CalendarClock className="size-3" aria-hidden="true" />
            {autoText(service)}
            {error ? ` · 状态读取失败：${error}` : ""}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={starting || running}
          onClick={() => void start()}
          aria-label={actionLabel}
          className="shrink-0 bg-card"
        >
          {starting || running ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="size-4" aria-hidden="true" />
          )}
          {running ? "更新中" : actionLabel}
        </Button>
      </div>
      {active && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-accent" aria-hidden="true">
          <div
            className="h-full rounded-full bg-[var(--brand)] transition-all duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
      {(active || lastRun?.items?.length) && (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none text-[11px] font-medium">
            查看本次更新明细
          </summary>
          <ul className="mt-1.5 space-y-1">
            {(active?.items ?? lastRun?.items ?? []).map((item) => (
              <li key={item.id} className="flex min-w-0 items-start gap-2">
                <span
                  className={cn(
                    "mt-1 size-1.5 shrink-0 rounded-full",
                    item.status === "running" && "animate-pulse bg-sky-500",
                    ["updated", "unchanged", "ok"].includes(item.status) &&
                      "bg-emerald-500",
                    item.status === "partial" && "bg-amber-500",
                    item.status === "failed" && "bg-rose-500",
                    ["pending", "skipped"].includes(item.status) && "bg-slate-300"
                  )}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate" title={item.message}>
                  <span className="font-medium text-foreground">
                    {item.title ?? item.id}
                  </span>
                  <span className="mx-1.5 text-tertiary">·</span>
                  {itemStatusLabel(item.status)}
                  {item.message ? ` · ${item.message}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
