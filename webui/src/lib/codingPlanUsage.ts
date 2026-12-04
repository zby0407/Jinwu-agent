export interface CodingPlanUsageWindow {
  id: string;
  label: string;
  used?: number | null;
  limit?: number | null;
  remaining?: number | null;
  percent?: number | null;
  resetAt?: string | null;
  unit?: string;
  display?: string;
}

export interface CodingPlanUsagePlan {
  id: string;
  label: string;
  connected: boolean;
  active: boolean;
  status: "ok" | "error" | "no-plan" | string;
  planType?: string | null;
  windows: CodingPlanUsageWindow[];
  metadata?: Record<string, unknown>;
  error?: string | null;
  errorKind?: string | null;
}

export interface CodingPlanUsageResponse {
  ok: boolean;
  generatedAt?: string;
  activeProvider?: string;
  plans?: CodingPlanUsagePlan[];
}

const CORE_WINDOW_IDS = new Set([
  "fiveHour",
  "weekly",
  "monthly",
  "monthlyTotal",
  "monthlyCode",
]);

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Percentage already consumed. Provider responses are normalized that way. */
export function windowUsedPercent(window: CodingPlanUsageWindow): number | null {
  const direct = finiteNumber(window.percent);
  if (direct !== null) return Math.max(0, direct);
  const used = finiteNumber(window.used);
  const limit = finiteNumber(window.limit);
  if (used !== null && limit !== null && limit > 0) {
    return Math.max(0, (used / limit) * 100);
  }
  const remaining = finiteNumber(window.remaining);
  if (remaining !== null && limit !== null && limit > 0) {
    return Math.max(0, ((limit - remaining) / limit) * 100);
  }
  return null;
}

/**
 * Plans worth surfacing in the composer. The active plan is shown even when
 * its quota read failed because it explains the currently selected connection;
 * inactive subscriptions only appear when they returned useful data.
 */
export function visibleCodingPlans(plans: CodingPlanUsagePlan[] | undefined): CodingPlanUsagePlan[] {
  if (!Array.isArray(plans)) return [];
  const active = plans.filter((plan) => plan.active);
  const inactiveUseful = plans.filter((plan) => !plan.active && plan.status === "ok" && plan.windows.length > 0);
  if (active.length > 0) return [...active, ...inactiveUseful];
  return plans.filter((plan) => plan.status === "ok" && plan.windows.length > 0);
}

export interface CodingPlanSummary {
  percent: number;
  window: CodingPlanUsageWindow;
}

/** The compact pill summarizes the most constraining core quota window. */
export function summarizeCodingPlan(plan: CodingPlanUsagePlan): CodingPlanSummary | null {
  let best: CodingPlanSummary | null = null;
  for (const window of plan.windows) {
    if (!CORE_WINDOW_IDS.has(window.id)) continue;
    const percent = windowUsedPercent(window);
    if (percent === null) continue;
    if (!best || percent > best.percent) best = { percent, window };
  }
  if (best) return best;
  for (const window of plan.windows) {
    const percent = windowUsedPercent(window);
    if (percent === null) continue;
    if (!best || percent > best.percent) best = { percent, window };
  }
  return best;
}

export function quotaTone(percent: number | null, status?: string): "normal" | "warning" | "critical" | "error" {
  if (status && status !== "ok") return "error";
  if (percent === null) return "normal";
  if (percent >= 90) return "critical";
  if (percent >= 70) return "warning";
  return "normal";
}

export function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded}%`;
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("zh-CN", {
    notation: "compact",
    maximumFractionDigits: value >= 1000 ? 1 : 0,
  }).format(value);
}

function unitSuffix(unit: string | undefined): string {
  switch (unit) {
    case "requests":
      return " 次";
    case "tokens":
      return " tokens";
    case "credits":
      return " credits";
    default:
      return "";
  }
}

export function formatWindowAmounts(window: CodingPlanUsageWindow): string {
  const used = finiteNumber(window.used);
  const limit = finiteNumber(window.limit);
  const suffix = unitSuffix(window.unit);
  if (used !== null && limit !== null) {
    return `${formatCompactNumber(used)} / ${formatCompactNumber(limit)}${suffix}`;
  }
  if (limit !== null) return `限额 ${formatCompactNumber(limit)}${suffix}`;
  const remaining = finiteNumber(window.remaining);
  if (remaining !== null) return `剩余 ${formatCompactNumber(remaining)}${suffix}`;
  return "";
}

export function formatResetCountdown(resetAt: string | null | undefined, nowMs = Date.now()): string {
  if (!resetAt) return "";
  const resetMs = Date.parse(resetAt);
  if (!Number.isFinite(resetMs)) return "";
  const diff = resetMs - nowMs;
  if (diff <= 60_000) return "即将重置";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟后重置`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    const rest = minutes % 60;
    return rest >= 20 ? `${hours} 小时 ${rest} 分钟后重置` : `${hours} 小时后重置`;
  }
  return `${Math.floor(hours / 24)} 天后重置`;
}
