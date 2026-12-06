"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, Gauge, RotateCw as RefreshCw } from "@/components/kubai-icons";
import { getConfig } from "@/lib/config";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";
import { cn } from "@/lib/utils";
import {
  formatCompactNumber,
  formatPercent,
  formatResetCountdown,
  formatWindowAmounts,
  quotaTone,
  summarizeCodingPlan,
  visibleCodingPlans,
  windowUsedPercent,
  type CodingPlanUsagePlan,
  type CodingPlanUsageResponse,
} from "@/lib/codingPlanUsage";

const POLL_INTERVAL_MS = 120_000;

function apiBase(): string {
  return (getConfig()?.deploymentUrl || "http://127.0.0.1:6174").replace(/\/+$/, "");
}

function metadataText(plan: CodingPlanUsagePlan): string[] {
  const rows: string[] = [];
  const metadata = plan.metadata || {};
  if (typeof metadata.creditsBalance === "string" && metadata.creditsBalance) {
    rows.push(`credits 余额 ${metadata.creditsBalance}`);
  }
  if (typeof metadata.lifetimeTokens === "number" && Number.isFinite(metadata.lifetimeTokens)) {
    rows.push(`累计 tokens ${formatCompactNumber(metadata.lifetimeTokens)}`);
  }
  if (typeof metadata.parallelLimit === "number" && Number.isFinite(metadata.parallelLimit)) {
    rows.push(`并发上限 ${metadata.parallelLimit}`);
  }
  return rows;
}

function PlanRows({ plan }: { plan: CodingPlanUsagePlan }) {
  if (plan.status !== "ok") {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-xs leading-5 text-amber-900 dark:text-amber-100">
        <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <div>
          <div className="font-medium">
            {plan.status === "no-plan" ? "未找到套餐额度" : "暂时无法读取额度"}
          </div>
          <div className="mt-0.5 text-amber-800/90 dark:text-amber-100/80">
            {plan.error || "该服务未返回可用额度。"}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {plan.windows.map((window) => {
        const percent = windowUsedPercent(window);
        const tone = quotaTone(percent, plan.status);
        const amounts = formatWindowAmounts(window);
        const reset = formatResetCountdown(window.resetAt);
        return (
          <div key={window.id} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0 text-xs font-medium text-foreground">
                <span className="truncate">{window.label}</span>
                {reset && <span className="ml-2 font-normal text-muted-foreground">{reset}</span>}
              </div>
              <div className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {formatPercent(percent)}
              </div>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-[width]",
                  tone === "critical"
                    ? "bg-red-500"
                    : tone === "warning"
                      ? "bg-amber-500"
                      : "bg-[var(--brand)]"
                )}
                style={{ width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }}
              />
            </div>
            {(window.display || amounts) && (
              <div className="text-[11px] tabular-nums text-muted-foreground">
                {window.display || `已用 ${amounts}`}
              </div>
            )}
          </div>
        );
      })}
      {metadataText(plan).length > 0 && (
        <div className="border-t border-border/60 pt-2 text-[11px] leading-5 text-muted-foreground">
          {metadataText(plan).map((row) => (
            <div key={row}>{row}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CodingPlanUsageIndicator({ activeProvider, activeModel }: { activeProvider?: string | null; activeModel?: string | null }) {
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<CodingPlanUsageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [supported, setSupported] = useState(true);
  const [fetchFailed, setFetchFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);
  const queuedLoadRef = useRef<{ force: boolean; silent: boolean } | null>(null);
  const loadRef = useRef<(options?: { force?: boolean; silent?: boolean }) => Promise<void>>(async () => {});

  const load = useCallback(
    async ({ force = false, silent = false }: { force?: boolean; silent?: boolean } = {}) => {
      if (inFlightRef.current) {
        const previous = queuedLoadRef.current;
        queuedLoadRef.current = {
          force: force || Boolean(previous?.force),
          silent: silent && (previous?.silent ?? true),
        };
        return;
      }
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (activeProvider) params.set("provider", activeProvider);
        if (activeModel) params.set("model", activeModel);
        if (force) params.set("refresh", "1");
        const query = params.toString();
        const response = await fetch(`${apiBase()}/api/coding-plan-usage${query ? `?${query}` : ""}`, {
          cache: "no-store",
        });
        if (response.status === 404) {
          setSupported(false);
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as CodingPlanUsageResponse;
        setSupported(true);
        setFetchFailed(false);
        setPayload(body);
      } catch {
        // Quota is ambient information; a broken local endpoint should never
        // block or noisy-toast the composer. Keep stale data visible if we have it.
        setFetchFailed(true);
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
        const queued = queuedLoadRef.current;
        queuedLoadRef.current = null;
        if (queued) void loadRef.current(queued);
      }
    },
    [activeProvider, activeModel]
  );

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load({ silent: true }), POLL_INTERVAL_MS);
    const onModelManagementChanged = () => void load({ force: true, silent: true });
    window.addEventListener(MODEL_MANAGEMENT_CHANGED_EVENT, onModelManagementChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(MODEL_MANAGEMENT_CHANGED_EVENT, onModelManagementChanged);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    void load({ force: true, silent: true });
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const plans = useMemo(() => visibleCodingPlans(payload?.plans), [payload?.plans]);
  const primaryPlan = plans.find((plan) => plan.active) || plans[0] || null;
  const summary = primaryPlan ? summarizeCodingPlan(primaryPlan) : null;
  const percent = primaryPlan?.status === "ok" ? summary?.percent ?? null : null;
  const tone = quotaTone(percent, primaryPlan?.status);

  if (!supported || plans.length === 0 || !primaryPlan) return null;

  const labelDetail =
    primaryPlan.status === "ok"
      ? percent !== null
        ? `已用 ${formatPercent(percent)}`
        : "已连接"
      : primaryPlan.status === "no-plan"
        ? "未找到套餐额度"
        : "读取失败";
  const title = `${primaryPlan.label}：${labelDetail}。点击查看各时间窗口额度。`;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((value) => !value)}
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium shadow-sm backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          tone === "critical"
            ? "border-red-500/50 bg-red-500/12 text-red-700 hover:bg-red-500/20 dark:text-red-300"
            : tone === "warning"
              ? "border-amber-500/50 bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              : tone === "error"
                ? "border-amber-500/40 bg-background/60 text-amber-700 hover:bg-accent/80 dark:text-amber-300"
                : "border-border/70 bg-background/60 text-muted-foreground hover:bg-accent/80 hover:text-foreground"
        )}
      >
        <Gauge
          className={cn(
            "size-3.5 shrink-0",
            tone === "critical" ? "text-red-600 dark:text-red-400" : tone === "warning" || tone === "error" ? "text-amber-600 dark:text-amber-400" : "text-[var(--brand)]"
          )}
          aria-hidden="true"
        />
        {percent !== null && <span className="tabular-nums">{formatPercent(percent)}</span>}
        {percent === null && <CircleAlert className="size-3" aria-hidden="true" />}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Coding Plan 用量"
          className="absolute bottom-full left-0 z-50 mb-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-white/50 bg-background/90 shadow-2xl shadow-black/10 backdrop-blur-2xl dark:border-white/10 dark:shadow-black/40"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border/60 px-3 py-2.5">
            <div>
              <div className="text-sm font-semibold text-foreground">Coding Plan 用量</div>
              {payload?.generatedAt && (
                <div className="text-[11px] text-muted-foreground">
                  更新于 {new Date(payload.generatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label="刷新额度"
              title="刷新额度"
              disabled={loading}
              onClick={() => void load({ force: true })}
              className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            </button>
          </div>
          {fetchFailed && (
            <div className="border-b border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-100">
              本地服务暂时不可达，显示的是最近一次读取结果。
            </div>
          )}
          <div className="max-h-[24rem] space-y-3 overflow-y-auto p-3">
            {plans.map((plan) => (
              <section key={plan.id} className="space-y-2">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <h3 className="truncate text-sm font-medium text-foreground">{plan.label}</h3>
                    {plan.active && (
                      <span className="shrink-0 rounded-full bg-[var(--brand)]/10 px-1.5 py-0.5 text-[10px] font-medium text-[var(--brand)]">
                        当前
                      </span>
                    )}
                  </div>
                  {plan.planType && <div className="shrink-0 text-[11px] text-muted-foreground">{plan.planType}</div>}
                </div>
                <PlanRows plan={plan} />
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
