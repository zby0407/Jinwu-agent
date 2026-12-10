"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";
import {
  fetchUsageStats,
  formatTokens,
  formatUsd,
  type UsageByModel,
  type UsageBySource,
  type UsageStatsResponse,
} from "@/lib/usageStats";

type Metric = "tokens" | "usd";

const RANGE_OPTIONS = [
  { days: 7, label: "最近 7 天" },
  { days: 30, label: "最近 30 天" },
] as const;

// Categorical palette in the same family as the solar dashboards' series
// colors; chosen to stay readable on the light research-page background.
const MODEL_COLORS = [
  "#145775",
  "#0ea5e9",
  "#15803d",
  "#c026d3",
  "#ea580c",
  "#1d4ed8",
  "#0d9488",
  "#a16207",
  "#be185d",
  "#4d7c0f",
];

const SOURCE_COLORS: Record<string, string> = {
  chat: "#145775",
  cron: "#ea580c",
  subagent: "#15803d",
};

const OTHERS_COLOR = "#94a3b8";

function modelColor(model: string, index: number): string {
  return MODEL_COLORS[index % MODEL_COLORS.length];
}

function sourceColor(source: UsageBySource): string {
  return SOURCE_COLORS[source.kind] ?? OTHERS_COLOR;
}

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}`;
}

function rangeLabel(hour: number | null): string {
  if (hour === null || !Number.isFinite(hour)) return "—";
  return `${hourLabel(hour)}:00–${hourLabel((hour + 1) % 24)}:00`;
}

function dateLabel(date: string): string {
  const [, month, day] = date.split("-");
  return `${Number(month)}月${Number(day)}日`;
}

function weekdayLabel(date: string): string {
  const weekday = new Date(`${date}T00:00:00`).getDay();
  return `周${["日", "一", "二", "三", "四", "五", "六"][weekday]}`;
}

function metricValue(
  metric: Metric,
  row: { totalTokens: number; costUsd: number | null },
): number | null {
  return metric === "tokens" ? row.totalTokens : row.costUsd;
}

function formatMetricValue(metric: Metric, value: number | null): string {
  if (value === null) return "—";
  return metric === "tokens" ? formatTokens(value) : formatUsd(value);
}

function metricUnitLabel(metric: Metric): string {
  return metric === "tokens" ? "Token" : "USD";
}

function StatTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="usage-stat-tile">
      <span className="usage-stat-label">{label}</span>
      <span className="usage-stat-value">{value}</span>
      {detail ? <span className="usage-stat-detail">{detail}</span> : null}
    </div>
  );
}

function Segment({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-md px-3 py-1.5 text-[13px] font-medium transition",
        active
          ? "bg-[#145775] text-white shadow-sm"
          : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
      )}
    >
      {label}
    </button>
  );
}

function piePath(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
): string {
  // Draw the arc forward (startAngle -> endAngle, clockwise), so largeArc
  // matches the real sweep. Swapping the endpoints here once flipped the arc
  // direction and rendered every wedge as a lens instead of a pie slice.
  const start = polar(cx, cy, radius, startAngle);
  const end = polar(cx, cy, radius, endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

function polar(cx: number, cy: number, r: number, angle: number) {
  return {
    x: cx + r * Math.sin(angle),
    y: cy - r * Math.cos(angle),
  };
}

function ModelDonut({
  rows,
  metric,
}: {
  rows: UsageByModel[];
  metric: Metric;
}) {
  const size = 200;
  const center = size / 2;
  const outer = 84;
  const inner = 57;
  const segments = rows
    .map((row, index) => ({
      row,
      color: modelColor(row.model, index),
      value: metricValue(metric, row),
    }))
    .filter((segment) => (segment.value ?? 0) > 0);
  const total = segments.reduce((sum, segment) => sum + (segment.value ?? 0), 0);
  const centerValue =
    metric === "tokens"
      ? rows.reduce((sum, row) => sum + row.totalTokens, 0)
      : rows.some((row) => row.priced)
        ? rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0)
        : null;
  const centerLabel = metric === "tokens" ? "总用量" : "预估费用";

  if (total <= 0) {
    return (
      <p className="usage-chart-empty">
        {metric === "usd"
          ? "所选范围内没有可计费用的用量（模型未配置单价）。"
          : "所选范围内没有模型调用。"}
      </p>
    );
  }
  let angle = 0;
  const gap = segments.length > 1 ? 0.03 : 0;
  const arcs = segments.map((segment) => {
    const sweep = ((segment.value ?? 0) / total) * Math.PI * 2;
    const isFull = sweep >= Math.PI * 2 - 0.02;
    const path = isFull
      ? ""
      : piePath(center, center, outer, angle + gap / 2, angle + sweep - gap / 2);
    angle += sweep;
    return { ...segment, path, isFull };
  });

  return (
    <div className="usage-donut">
      <svg viewBox={`0 0 ${size} ${size}`} className="usage-donut-svg" role="img" aria-label="按模型占比环形图">
        {arcs.map((arc) =>
          arc.isFull ? (
            <circle key={arc.row.model} cx={center} cy={center} r={outer} fill={arc.color}>
              <title>{`${arc.row.model} · ${formatMetricValue(metric, arc.value)}`}</title>
            </circle>
          ) : (
            <path key={arc.row.model} d={arc.path} fill={arc.color}>
              <title>
                {`${arc.row.model} · ${formatMetricValue(metric, arc.value)} · ${(((arc.value ?? 0) / total) * 100).toFixed(1)}%`}
              </title>
            </path>
          ),
        )}
        <circle cx={center} cy={center} r={inner} fill="hsl(var(--card))" />
        <circle cx={center} cy={center} r={inner} fill="none" stroke="currentColor" strokeOpacity={0.1} />
        <text x={center} y={center - 6} textAnchor="middle" className="usage-donut-center-value">
          {formatMetricValue(metric, centerValue)}
        </text>
        <text x={center} y={center + 14} textAnchor="middle" className="usage-donut-center-label">
          {centerLabel}（{metricUnitLabel(metric)}）
        </text>
      </svg>
      <ul className="usage-legend-list">
        {arcs.map((arc) => (
          <li key={arc.row.model}>
            <span className="usage-legend-swatch" style={{ background: arc.color }} aria-hidden="true" />
            <span className="usage-legend-name">{arc.row.model}</span>
            <span className="usage-legend-value">{formatMetricValue(metric, arc.value)}</span>
            <span className="usage-legend-share">{(((arc.value ?? 0) / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function UsageHeatmap({ rows }: { rows: UsageStatsResponse["heatmap"] }) {
  const hourCount = 24;
  // Wide enough for "周五 12月10日" at 10.5px with a comfortable gutter.
  const labelWidth = 96;
  const topAxisHeight = 20;
  const bottomAxisHeight = 20;
  const rowHeight = 26;
  const cellStep = 22;
  const width = labelWidth + hourCount * cellStep + 8;
  const height = topAxisHeight + rows.length * rowHeight + bottomAxisHeight;
  const max = rows.reduce(
    (best, row) => Math.max(best, ...row.hours.map((value) => value ?? 0)),
    0,
  );
  const maxRadius = 8.5;

  if (max <= 0) {
    return <p className="usage-chart-empty">所选范围内没有会话活动。</p>;
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="usage-heatmap-svg"
      role="img"
      aria-label="按天与小时的用量热力图"
    >
      {Array.from({ length: hourCount }, (_, hour) => (
        <text
          key={hour}
          x={labelWidth + hour * cellStep + cellStep / 2}
          y={12}
          textAnchor="middle"
          className="usage-heatmap-hour-label"
        >
          {hour % 3 === 0 ? hourLabel(hour) : ""}
        </text>
      ))}
      {rows.map((row, dayIndex) => {
        const y = topAxisHeight + dayIndex * rowHeight + rowHeight / 2;
        return (
          <g key={row.date}>
            <text x={labelWidth - 10} y={y + 4} textAnchor="end" className="usage-heatmap-day-label">
              {`${weekdayLabel(row.date)} ${dateLabel(row.date)}`}
            </text>
            {row.hours.map((_, hour) => (
              <rect
                key={`cell-${hour}`}
                x={labelWidth + hour * cellStep + 1.5}
                y={y - rowHeight / 2 + 2.5}
                width={cellStep - 3}
                height={rowHeight - 5}
                rx={4}
                fill="currentColor"
                fillOpacity={0.035}
              />
            ))}
            {row.hours.map((value, hour) => {
              if (value === null || value <= 0) return null;
              const radius = Math.max(2.4, Math.sqrt(value / max) * maxRadius);
              const opacity = 0.35 + 0.65 * Math.sqrt(value / max);
              return (
                <circle
                  key={hour}
                  cx={labelWidth + hour * cellStep + cellStep / 2}
                  cy={y}
                  r={radius}
                  fill="#0e7490"
                  fillOpacity={opacity}
                >
                  <title>{`${row.date} ${hourLabel(hour)}:00 · ${formatTokens(value)} token`}</title>
                </circle>
              );
            })}
          </g>
        );
      })}
      {Array.from({ length: hourCount }, (_, hour) => (
        <line
          key={`tick-${hour}`}
          x1={labelWidth + hour * cellStep}
          x2={labelWidth + hour * cellStep}
          y1={topAxisHeight - 4}
          y2={height - bottomAxisHeight + 2}
          stroke="currentColor"
          strokeOpacity={0.06}
        />
      ))}
    </svg>
  );
}

function ShareBarCard({
  title,
  metric,
  rows,
}: {
  title: string;
  metric: Metric;
  rows: Array<{
    id: string;
    label: string;
    color: string;
    totalTokens: number;
    costUsd: number | null;
    priced: boolean;
  }>;
}) {
  const segments = rows
    .map((row) => ({ ...row, value: metricValue(metric, row) }))
    .filter((row) => (row.value ?? 0) > 0);
  const total = segments.reduce((sum, segment) => sum + (segment.value ?? 0), 0);

  return (
    <div className="usage-share-card">
      <h4 className="usage-block-title">{title}</h4>
      {total > 0 ? (
        <div className="usage-share-track" role="img" aria-label={`${title}占比`}>
          {segments.map((segment) => (
            <span
              key={segment.id}
              className="usage-share-segment"
              style={{
                width: `${(((segment.value ?? 0) / total) * 100).toFixed(2)}%`,
                background: segment.color,
              }}
              title={`${segment.label} · ${formatMetricValue(metric, segment.value)} · ${(((segment.value ?? 0) / total) * 100).toFixed(1)}%`}
            />
          ))}
        </div>
      ) : (
        <p className="usage-chart-empty">
          {metric === "usd" ? "暂无已计费用的用量。" : "所选范围内没有模型调用。"}
        </p>
      )}
      <ul className="usage-legend-list">
        {rows.map((row) => {
          const value = metricValue(metric, row);
          const unpricedOnly =
            metric === "usd" && (row.costUsd === null || row.costUsd === undefined);
          const incomplete = metric === "usd" && !unpricedOnly && !row.priced;
          return (
            <li key={row.id}>
              <span className="usage-legend-swatch" style={{ background: row.color }} aria-hidden="true" />
              <span className="usage-legend-name">{row.label}</span>
              {unpricedOnly ? (
                <span className="usage-legend-unpriced">未配置单价</span>
              ) : (
                <>
                  <span className="usage-legend-value">
                    {formatMetricValue(metric, value)}
                    {incomplete ? " *" : ""}
                  </span>
                  <span className="usage-legend-share">
                    {total > 0 && value ? `${((value / total) * 100).toFixed(1)}%` : "—"}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {metric === "usd" && rows.some((row) => row.costUsd !== null && !row.priced) ? (
        <p className="usage-share-footnote">* 含未配置单价的模型，只统计已计价部分。</p>
      ) : null}
    </div>
  );
}

function niceCeiling(value: number): number {
  if (value <= 0) return 0;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  for (const multiple of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (multiple * base >= value) return multiple * base;
  }
  return 10 * base;
}

const TREND_MAX_LINES = 8;

function UsageTrendChart({
  daily,
  byModel,
  metric,
}: {
  daily: UsageStatsResponse["daily"];
  byModel: UsageByModel[];
  metric: Metric;
}) {
  const width = 720;
  const height = 240;
  const padL = 54;
  const padR = 14;
  const padT = 14;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const count = daily.length;

  const candidates = byModel
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => metric === "tokens" || row.priced)
    .slice(0, TREND_MAX_LINES);
  const lines = candidates.map(({ row, index }) => {
    const points = daily.map((day) =>
      metric === "tokens"
        ? (day.byModel[row.model] ?? 0)
        : (day.byModelCost[row.model] ?? 0),
    );
    return {
      row,
      color: modelColor(row.model, index),
      points,
      peak: Math.max(...points, 0),
    };
  });
  const hidden = byModel.length - candidates.length;
  const max = Math.max(...lines.map((line) => line.peak), 0);
  const ceil = niceCeiling(max);

  if (count === 0 || lines.length === 0 || ceil <= 0) {
    return (
      <p className="usage-chart-empty">
        {metric === "usd"
          ? "所选范围内没有可计费用的用量（模型未配置单价）。"
          : "所选范围内没有模型调用。"}
      </p>
    );
  }

  const x = (index: number) =>
    count === 1 ? padL + innerW / 2 : padL + (index * innerW) / (count - 1);
  const y = (value: number) => padT + innerH * (1 - value / ceil);
  const gridValues = [ceil, ceil / 2, 0];
  const labelStep = Math.max(1, Math.ceil(count / 8));

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="usage-trend-svg"
        role="img"
        aria-label="按模型随时间变化折线图"
      >
        {gridValues.map((value) => (
          <g key={value}>
            <line
              x1={padL}
              x2={width - padR}
              y1={y(value)}
              y2={y(value)}
              stroke="currentColor"
              strokeOpacity={value === 0 ? 0.18 : 0.07}
            />
            <text x={padL - 8} y={y(value) + 3.5} textAnchor="end" className="usage-heatmap-hour-label">
              {formatMetricValue(metric, value)}
            </text>
          </g>
        ))}
        {daily.map((day, index) =>
          index % labelStep === 0 || index === count - 1 ? (
            <text
              key={day.date}
              x={x(index)}
              y={height - 8}
              textAnchor="middle"
              className="usage-heatmap-hour-label"
            >
              {dateLabel(day.date)}
            </text>
          ) : null,
        )}
        {lines.map((line) => (
          <g key={line.row.model}>
            <polyline
              points={line.points.map((value, index) => `${x(index)},${y(value)}`).join(" ")}
              fill="none"
              stroke={line.color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {line.points.map((value, index) => (
              <circle key={index} cx={x(index)} cy={y(value)} r={2.4} fill={line.color}>
                <title>{`${line.row.model} · ${daily[index].date} · ${formatMetricValue(metric, value)}`}</title>
              </circle>
            ))}
            <circle
              cx={x(count - 1)}
              cy={y(line.points[count - 1])}
              r={3.6}
              fill={line.color}
              stroke="hsl(var(--card))"
              strokeWidth={1.5}
            >
              <title>{`${line.row.model} · ${daily[count - 1].date} · ${formatMetricValue(metric, line.points[count - 1])}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <ul className="usage-trend-legend">
        {lines.map((line) => (
          <li key={line.row.model}>
            <span className="usage-legend-swatch" style={{ background: line.color }} aria-hidden="true" />
            <span className="usage-legend-name">{line.row.model}</span>
            <span className="usage-legend-value">
              {formatMetricValue(
                metric,
                metric === "tokens" ? line.row.totalTokens : line.row.costUsd,
              )}
            </span>
          </li>
        ))}
        {hidden > 0 ? (
          <li className="usage-trend-hidden-note">另有 {hidden} 个模型未在图中显示</li>
        ) : null}
      </ul>
    </div>
  );
}

function activeRangeLabel(summary: UsageStatsResponse["summary"]): string {
  const from = summary.activeHourFrom;
  const to = summary.activeHourTo;
  if (from === null || to === null) return "—";
  return `${hourLabel(from)}:00–${hourLabel(to)}:59`;
}

function generatedAtLabel(value: string | undefined): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString("zh-Hans-CN", { hour12: false });
}

export function UsageStatistics() {
  const [days, setDays] = useState<number>(7);
  const [metric, setMetric] = useState<Metric>("tokens");
  const [data, setData] = useState<UsageStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchUsageStats(days, controller.signal);
      if (controller.signal.aborted) return;
      setData(payload);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "用量数据加载失败。");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const totals = data?.totals;
  const summary = data?.summary;
  const unpriced = totals?.unpricedModels ?? [];
  const hasUsage = (totals?.totalTokens ?? 0) > 0;
  // Cost basis shown everywhere (tiles, donut center, trend): the priced
  // subtotal, so an unpriced model degrades the numbers instead of blanking
  // them — the donut and trend already exclude unpriced models the same way.
  const effectiveCostUsd = useMemo(() => {
    if (!data) return null;
    if (totals?.costUsd !== null && totals?.costUsd !== undefined) return totals.costUsd;
    const pricedSum = data.byModel.reduce(
      (sum, row) => sum + (row.priced ? (row.costUsd ?? 0) : 0),
      0,
    );
    return pricedSum > 0 ? pricedSum : null;
  }, [data, totals?.costUsd]);

  const statTiles = useMemo(() => {
    if (!totals || !summary) return [];
    const turns = summary.turns;
    const costPerTurn =
      metric === "usd"
        ? effectiveCostUsd !== null && turns > 0
          ? effectiveCostUsd / turns
          : null
        : summary.avgTokensPerTurn;
    return [
      {
        label: "总计",
        value: formatMetricValue(
          metric,
          metric === "tokens" ? totals.totalTokens : effectiveCostUsd,
        ),
        detail:
          metric === "tokens"
            ? `${totals.requests} 次请求 · ${totals.threads} 个会话`
            : unpriced.length > 0
              ? `${unpriced.length} 个模型未计价`
              : `共 ${turns} 轮`,
      },
      {
        label: "每轮平均",
        value: `${formatMetricValue(metric, costPerTurn)} / 轮`,
        detail: `共 ${turns} 轮对话`,
      },
      {
        label: "峰值时段",
        value: rangeLabel(summary.peakHour),
        detail:
          summary.peakHourTokens !== null
            ? `${formatTokens(summary.peakHourTokens)} token`
            : undefined,
      },
      {
        label: "活跃时段",
        value: activeRangeLabel(summary),
        detail: `${summary.activeHours} 个小时有活动`,
      },
      {
        label: "最长连续",
        value: `${summary.longestStreakDays} 天`,
        detail: `${summary.activeDays}/${data?.days ?? days} 天有活动`,
      },
    ];
  }, [totals, summary, metric, unpriced.length, data?.days, days, effectiveCostUsd]);

  return (
    <section className="usage-page" aria-label="用量统计">
      <header className="research-page-header">
        <div>
          <h2>用量统计</h2>
        </div>
        <div className="research-page-actions">
          <div className="usage-metric-toggle" role="group" aria-label="统计范围">
            {RANGE_OPTIONS.map((option) => (
              <Segment
                key={option.days}
                active={days === option.days}
                label={option.label}
                onClick={() => setDays(option.days)}
              />
            ))}
          </div>
          <button
            type="button"
            className="research-action research-action-secondary"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-4" aria-hidden="true" />
            )}
            {loading ? "正在刷新" : "刷新数据"}
          </button>
        </div>
      </header>

      {loading && !data ? (
        <div className="research-loading">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          正在读取本机会话记录…
        </div>
      ) : error && !data ? (
        <div className="usage-card">
          <p className="usage-error-text">用量数据加载失败：{error}</p>
          <button
            type="button"
            className="research-action research-action-secondary"
            onClick={() => void load()}
          >
            重试
          </button>
        </div>
      ) : !data || !totals ? null : !hasUsage ? (
        <div className="usage-card">
          <p className="usage-chart-empty">
            最近 {data.days} 天没有模型调用记录。发起一次会话后刷新即可看到统计。
          </p>
        </div>
      ) : (
        <>
          <section className="usage-card" aria-label="用量天际线">
            <div className="usage-card-head">
              <div>
                <h3 className="usage-card-title">用量天际线</h3>
                <p className="usage-card-sub">
                  {data.rangeStart} – {data.rangeEnd} · 时区 {data.tz}
                  {generatedAtLabel(data.generatedAt) ? ` · 生成于 ${generatedAtLabel(data.generatedAt)}` : ""}
                </p>
              </div>
              <div className="usage-metric-toggle" role="group" aria-label="统计口径">
                <Segment active={metric === "tokens"} label="Token" onClick={() => setMetric("tokens")} />
                <Segment
                  active={metric === "usd"}
                  label="预估费用（USD）"
                  onClick={() => setMetric("usd")}
                />
              </div>
            </div>

            {unpriced.length > 0 ? (
              <p className="usage-price-note">
                {unpriced.length} 个模型未配置单价，预估费用不含它们：
                <span className="usage-price-models">{unpriced.join("、")}</span>。在
                <code>{data.prices.file}</code> 中按模型配置
                <code>{`{"inputUsdPerMTokens":1,"outputUsdPerMTokens":4}`}</code>
                格式的单价后刷新即可估算费用。
              </p>
            ) : null}
            {(data.skippedCompressedRollouts ?? 0) > 0 ? (
              <p className="usage-price-note">
                有 {data.skippedCompressedRollouts} 个压缩的会话记录（.jsonl.zst）无法解码，统计未包含它们。
              </p>
            ) : null}

            <div className="usage-stat-strip">
              {statTiles.map((tile) => (
                <StatTile key={tile.label} {...tile} />
              ))}
            </div>
            <p className="usage-io-note">
              Token 构成：输入 {formatTokens(totals.inputTokens)}
              {totals.cachedInputTokens > 0
                ? `（其中缓存命中 ${formatTokens(totals.cachedInputTokens)}，占 ${((totals.cachedInputTokens / Math.max(totals.inputTokens, 1)) * 100).toFixed(1)}%）`
                : ""}
              {" · "}输出 {formatTokens(totals.outputTokens)}
            </p>

            <div className="usage-donut-grid">
              <div>
                <h4 className="usage-block-title">按模型</h4>
                <ModelDonut rows={data.byModel} metric={metric} />
              </div>
              <div>
                <h4 className="usage-block-title">按天 × 小时（Token）</h4>
                <UsageHeatmap rows={data.heatmap} />
              </div>
            </div>

            <div className="usage-share-grid">
              <ShareBarCard
                title="按模型"
                metric={metric}
                rows={data.byModel.map((row, index) => ({
                  id: row.model,
                  label: row.model,
                  color: modelColor(row.model, index),
                  totalTokens: row.totalTokens,
                  costUsd: row.costUsd,
                  priced: row.priced,
                }))}
              />
              <ShareBarCard
                title="按来源"
                metric={metric}
                rows={data.bySource.map((row) => ({
                  id: row.id,
                  label: row.label,
                  color: sourceColor(row),
                  totalTokens: row.totalTokens,
                  costUsd: row.costUsd,
                  priced: row.priced,
                }))}
              />
            </div>
          </section>

          <section className="usage-card" aria-label="按模型趋势">
            <div className="usage-card-head">
              <div>
                <h3 className="usage-card-title">按模型趋势</h3>
                <p className="usage-card-sub">
                  按天汇总的{metric === "tokens" ? "Token 用量" : "预估费用"}随时间变化
                </p>
              </div>
            </div>
            <UsageTrendChart daily={data.daily} byModel={data.byModel} metric={metric} />
          </section>
        </>
      )}
    </section>
  );
}
