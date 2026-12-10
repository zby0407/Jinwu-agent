import { getConfig } from "@/lib/config";

export interface UsageTotals {
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  turns: number;
  threads: number;
  costUsd: number | null;
  unpricedModels: string[];
}

export interface UsageSummary {
  totalTokens: number;
  requests: number;
  turns: number;
  threads: number;
  avgTokensPerTurn: number;
  peakHour: number | null;
  peakHourTokens: number | null;
  activeHourFrom: number | null;
  activeHourTo: number | null;
  activeHours: number;
  activeDays: number;
  longestStreakDays: number;
}

export interface UsageByModel {
  model: string;
  requests: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  priced: boolean;
}

export interface UsageBySource {
  id: string;
  label: string;
  kind: "chat" | "cron" | "subagent" | string;
  requests: number;
  turns: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  priced: boolean;
}

export interface UsageDaily {
  date: string;
  requests: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  priced: boolean;
  byModel: Record<string, number>;
  byModelCost: Record<string, number>;
}

export interface UsageHeatmapRow {
  date: string;
  hours: Array<number | null>;
}

export interface UsageStatsResponse {
  ok: boolean;
  generatedAt?: string;
  days: number;
  tz: string;
  rangeStart: string;
  rangeEnd: string;
  totals: UsageTotals;
  summary: UsageSummary;
  byModel: UsageByModel[];
  bySource: UsageBySource[];
  daily: UsageDaily[];
  heatmap: UsageHeatmapRow[];
  prices: { file: string; configuredModels: string[] };
  skippedCompressedRollouts?: number;
}

function apiBase(): string {
  const cfg = getConfig();
  return (cfg?.deploymentUrl || "/be").replace(/\/+$/, "");
}

export async function fetchUsageStats(
  days: number,
  signal?: AbortSignal,
): Promise<UsageStatsResponse> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const res = await fetch(
    `${apiBase()}/api/codex/usage/stats?days=${days}&tz=${encodeURIComponent(tz)}`,
    { headers: { Accept: "application/json" }, cache: "no-store", signal },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as UsageStatsResponse;
  if (!payload?.ok) throw new Error("用量数据返回异常。");
  return payload;
}

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens)) return "—";
  // Trim trailing zeros so tiles read 144K instead of 144.0K.
  const trim = (value: number, digits: number) => String(parseFloat(value.toFixed(digits)));
  if (tokens >= 1_000_000_000) return `${trim(tokens / 1_000_000_000, 2)}B`;
  if (tokens >= 1_000_000) return `${trim(tokens / 1_000_000, 2)}M`;
  if (tokens >= 10_000) return `${trim(tokens / 1_000, 1)}K`;
  return tokens.toLocaleString("zh-Hans-CN");
}

export function formatUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return "—";
  if (usd >= 1000) return `$${usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(4)}`;
}
