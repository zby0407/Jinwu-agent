"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";
import {
  fetchUsageStats,
  formatTokens,
  formatUsd,
  type UsageStatsResponse,
} from "@/lib/usageStats";

type Metric = "tokens" | "usd";

const RANGE_OPTIONS = [
  { days: 7, label: "7 天" },
  { days: 30, label: "30 天" },
] as const;

// Model palette: one cohesive cool-to-warm set that reads on light and dark.
const MODEL_COLORS = ["#4f7de0", "#1f9d6b", "#c4a33a", "#9b6ad6", "#e07a4f", "#3fb3c4", "#d0558b", "#7a8899"];
const SOURCE_COLORS: Record<string, string> = { chat: "#4f7de0", cron: "#c4a33a", subagent: "#1f9d6b" };
const OTHER_COLOR = "#a3acb9";
const MAX_TREND_LINES = 6;

const modelColor = (index: number) => MODEL_COLORS[index % MODEL_COLORS.length];

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function shortDate(date: string) {
  const [, month, day] = date.split("-");
  return `${Number(month)}月${Number(day)}日`;
}

function weekday(date: string) {
  return `周${"日一二三四五六"[new Date(`${date}T00:00:00`).getDay()]}`;
}

function formatValue(metric: Metric, value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return metric === "tokens" ? formatTokens(value) : formatUsd(value);
}

function formatAxisUsd(value: number) {
  if (value === 0) return "$0";
  return `$${parseFloat(value.toFixed(value >= 100 ? 0 : value >= 1 ? 1 : 3))}`;
}

function percent(value: number, total: number) {
  if (total <= 0) return "0%";
  const share = (value / total) * 100;
  return share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="usage-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={value === option.value}
          className={cn("usage-segmented-item", value === option.value && "is-active")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

type Slice = { id: string; label: string; color: string; value: number; unpriced?: boolean };

function sliceMeta(slice: Slice, total: number) {
  return slice.unpriced ? "未计价" : percent(slice.value, total);
}

function Donut({ slices, center, unit }: { slices: Slice[]; center: string; unit: string }) {
  const size = 200;
  const c = size / 2;
  const radius = 76;
  const stroke = 24;
  const circumference = 2 * Math.PI * radius;
  const visible = slices.filter((slice) => slice.value > 0);
  const total = visible.reduce((sum, slice) => sum + slice.value, 0);
  // A visible gap between slices; tiny slices keep a minimum sliver so they show.
  const gap = visible.length > 1 ? 2.5 : 0;
  let offset = 0;

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="usage-donut" role="img" aria-label="按模型占比环形图">
      <circle cx={c} cy={c} r={radius} fill="none" className="usage-donut-track" strokeWidth={stroke} />
      {total <= 0 ? (
        <text x={c} y={c + 4} textAnchor="middle" className="usage-donut-unit">
          暂无可计价数据
        </text>
      ) : null}
      {total > 0 &&
        visible.map((slice) => {
          const length = (slice.value / total) * circumference;
          const dash = Math.max(length - gap, 1.5);
          const node = (
            <circle
              key={slice.id}
              cx={c}
              cy={c}
              r={radius}
              fill="none"
              stroke={slice.color}
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={-(offset + gap / 2)}
              transform={`rotate(-90 ${c} ${c})`}
            >
              <title>{`${slice.label} · ${percent(slice.value, total)}`}</title>
            </circle>
          );
          offset += length;
          return node;
        })}
      <text x={c} y={c + 4} textAnchor="middle" className="usage-donut-value" style={{ fontSize: center.length > 6 ? 22 : 28 }}>
        {total > 0 ? center : ""}
      </text>
      <text x={c} y={c + 28} textAnchor="middle" className="usage-donut-unit">
        {total > 0 ? unit : ""}
      </text>
    </svg>
  );
}

function Heatmap({ rows }: { rows: UsageStatsResponse["heatmap"] }) {
  const max = Math.max(0, ...rows.flatMap((row) => row.hours.map((value) => value ?? 0)));
  const dense = rows.length > 14;
  const rowHeight = dense ? 16 : 34;
  const step = 26;
  const labelWidth = 62;
  const width = labelWidth + 24 * step;
  const height = rows.length * rowHeight + 26;
  const maxRadius = dense ? 6.5 : 11;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="usage-heatmap" role="img" aria-label="按天与小时的用量气泡图">
      {rows.map((row, rowIndex) => {
        const y = rowIndex * rowHeight + rowHeight / 2;
        const showLabel = !dense || rowIndex % 3 === 0 || rowIndex === rows.length - 1;
        return (
          <g key={row.date}>
            {showLabel ? (
              <text x={labelWidth - 12} y={y + 4} textAnchor="end" className="usage-axis-label">
                <tspan className="usage-axis-strong">{weekday(row.date)}</tspan>
                {` ${Number(row.date.slice(8))}日`}
              </text>
            ) : null}
            {row.hours.map((value, hour) => {
              const cx = labelWidth + hour * step + step / 2;
              const amount = value ?? 0;
              if (amount <= 0) {
                return <circle key={hour} cx={cx} cy={y} r={1.6} className="usage-heat-empty" />;
              }
              const ratio = Math.sqrt(amount / max);
              return (
                <circle
                  key={hour}
                  cx={cx}
                  cy={y}
                  r={Math.max(3, ratio * maxRadius)}
                  fill="#4f7de0"
                  fillOpacity={0.3 + 0.7 * ratio}
                >
                  <title>{`${shortDate(row.date)} ${pad(hour)}:00 · ${formatTokens(amount)} token`}</title>
                </circle>
              );
            })}
          </g>
        );
      })}
      {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => (
        <text
          key={hour}
          x={labelWidth + hour * step + step / 2}
          y={height - 6}
          textAnchor="middle"
          className="usage-axis-label"
        >
          {pad(hour)}
        </text>
      ))}
    </svg>
  );
}

function ShareBar({ title, slices, total, metric }: { title: string; slices: Slice[]; total: number; metric: Metric }) {
  const visible = slices.filter((slice) => slice.value > 0);
  return (
    <div className="usage-share">
      <div className="usage-section-label">{title}</div>
      <div className="usage-share-bar" role="img" aria-label={`${title}占比`}>
        {visible.map((slice) => (
          <span
            key={slice.id}
            style={{ flexGrow: slice.value, background: slice.color }}
            title={`${slice.label} · ${formatValue(metric, slice.value)} · ${percent(slice.value, total)}`}
          />
        ))}
      </div>
      <ul className="usage-legend">
        {slices.map((slice) => (
          <li key={slice.id} title={`${slice.label} · ${formatValue(metric, slice.value)}`}>
            <span className="usage-dot" style={{ background: slice.color }} />
            <span className="usage-legend-name">{slice.label}</span>
            <span className="usage-legend-meta">{sliceMeta(slice, total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Monotone cubic interpolation: smooth like the reference, never overshoots below 0.
function smoothPath(points: Array<[number, number]>) {
  if (points.length < 2) return "";
  const n = points.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1][0] - points[i][0]);
    slope.push((points[i + 1][1] - points[i][1]) / dx[i]);
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    tangent.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  }
  tangent.push(slope[n - 2]);
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = dx[i] / 3;
    d += ` C ${x0 + h} ${y0 + tangent[i] * h} ${x1 - h} ${y1 - tangent[i + 1] * h} ${x1} ${y1}`;
  }
  return d;
}

function niceMax(value: number) {
  if (value <= 0) return 1;
  // Steps divisible by 4 so the quarter gridlines land on round numbers.
  const base = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 6, 8, 10]) {
    if (step * base >= value) return step * base;
  }
  return 10 * base;
}

type TrendSeries = { id: string; label: string; color: string; values: number[]; total: number };

function TrendChart({
  buckets,
  series,
  metric,
}: {
  buckets: Array<{ date: string; hour: number }>;
  series: TrendSeries[];
  metric: Metric;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState(960);
  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setMeasured(Math.max(320, Math.round(entry.contentRect.width))));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Draw at the container's real pixel width so axis text stays 11px at any size.
  const width = measured;
  const height = measured < 640 ? 220 : 280;
  const pad = { top: 16, right: 16, bottom: 30, left: 60 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const peak = Math.max(0, ...series.flatMap((line) => line.values));
  const top = niceMax(peak);
  const x = (index: number) => pad.left + (buckets.length <= 1 ? innerW / 2 : (index * innerW) / (buckets.length - 1));
  const y = (value: number) => pad.top + innerH * (1 - value / top);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * top);
  // One label per day, centred on that day's noon; thinned for long ranges.
  const dayNoons = buckets.map((bucket, index) => ({ ...bucket, index })).filter((bucket) => bucket.hour === 12);
  const labelEvery = Math.max(1, Math.ceil(dayNoons.length / Math.max(2, Math.floor(innerW / 90))));
  const xLabels = dayNoons.filter((_, i) => i % labelEvery === 0);
  const dayBounds = buckets.map((bucket, index) => ({ ...bucket, index })).filter((bucket) => bucket.hour === 0 && bucket.index > 0);

  return (
    <div ref={wrapRef}>
    <svg viewBox={`0 0 ${width} ${height}`} className="usage-trend" role="img" aria-label="按模型随时间变化折线图">
      <defs>
        {series.map((line) => (
          <linearGradient key={line.id} id={`usage-fill-${line.id.replace(/[^a-z0-9]/gi, "")}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={line.color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={line.color} stopOpacity={0} />
          </linearGradient>
        ))}
      </defs>
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="usage-grid" />
          <text x={pad.left - 10} y={y(tick) + 4} textAnchor="end" className="usage-axis-label">
            {metric === "usd" ? formatAxisUsd(tick) : formatTokens(tick)}
          </text>
        </g>
      ))}
      {dayBounds.length <= 31 &&
        dayBounds.map((bucket) => (
          <line
            key={`day-${bucket.index}`}
            x1={x(bucket.index)}
            x2={x(bucket.index)}
            y1={pad.top}
            y2={y(0)}
            className="usage-grid usage-grid-day"
          />
        ))}
      {xLabels.map((bucket) => (
        <text key={bucket.index} x={x(bucket.index)} y={height - 8} textAnchor="middle" className="usage-axis-label">
          {shortDate(bucket.date)}
        </text>
      ))}
      {/* Largest series last so the dominant line sits on top of thin ones. */}
      {[...series].reverse().map((line) => {
        const points = line.values.map((value, index) => [x(index), y(value)] as [number, number]);
        const path = smoothPath(points);
        const area = `${path} L ${x(points.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`;
        return (
          <g key={line.id}>
            <path d={area} fill={`url(#usage-fill-${line.id.replace(/[^a-z0-9]/gi, "")})`} />
            <path d={path} fill="none" stroke={line.color} strokeWidth={1.75} strokeLinejoin="round" />
          </g>
        );
      })}
    </svg>
    </div>
  );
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
      if (!controller.signal.aborted) setData(payload);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "用量数据加载失败。");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const view = useMemo(() => {
    if (!data) return null;
    const pick = (tokens: number, cost: number | null) => (metric === "tokens" ? tokens : (cost ?? 0));
    const usd = metric === "usd";
    const models: Slice[] = data.byModel.map((row, index) => ({
      id: row.model,
      label: row.model,
      color: modelColor(index),
      value: pick(row.totalTokens, row.costUsd),
      unpriced: usd && row.costUsd === null,
    }));
    const sources: Slice[] = data.bySource.map((row) => ({
      id: row.id,
      label: row.label,
      color: SOURCE_COLORS[row.kind] ?? OTHER_COLOR,
      value: pick(row.totalTokens, row.costUsd),
      unpriced: usd && row.costUsd === null,
    }));
    const modelTotal = models.reduce((sum, slice) => sum + slice.value, 0);
    const sourceTotal = sources.reduce((sum, slice) => sum + slice.value, 0);
    const series: TrendSeries[] = data.byModel
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => !usd || row.costUsd !== null)
      .slice(0, MAX_TREND_LINES)
      .map(({ row, index }) => ({
        id: row.model,
        label: row.model,
        color: modelColor(index),
        values: data.hourly.map((bucket) =>
          usd ? (bucket.byModelCost[row.model] ?? 0) : (bucket.byModel[row.model] ?? 0),
        ),
        total: pick(row.totalTokens, row.costUsd),
      }));
    const hiddenSeries = data.byModel.length - series.length;
    return { models, sources, modelTotal, sourceTotal, series, hiddenSeries };
  }, [data, metric]);

  const summary = data?.summary;
  const totals = data?.totals;
  const hasUsage = (totals?.totalTokens ?? 0) > 0;
  const unpriced = totals?.unpricedModels ?? [];
  const totalValue = metric === "tokens" ? (totals?.totalTokens ?? 0) : (totals?.costUsd ?? null);
  const perSlot =
    metric === "tokens"
      ? (summary?.avgTokensPerActiveSlot ?? 0)
      : totals?.costUsd !== null && totals?.costUsd !== undefined && summary?.activeSlots
        ? totals.costUsd / summary.activeSlots
        : null;
  const peak = summary?.peakSlot;
  const rangeText = data ? `${shortDate(data.rangeStart)} – ${shortDate(data.rangeEnd)}` : "";

  return (
    <div className="usage-page">
      <header className="usage-header">
        <div>
          <h2 className="usage-title">用量统计</h2>
          {data ? <p className="usage-subtitle">{rangeText} · {data.tz}</p> : null}
        </div>
        <div className="usage-header-actions">
          <Segmented
            label="统计范围"
            value={days}
            options={RANGE_OPTIONS.map((option) => ({ value: option.days, label: option.label }))}
            onChange={setDays}
          />
          <button type="button" className="usage-icon-button" onClick={() => void load()} disabled={loading} aria-label="刷新数据" title="刷新数据">
            {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          </button>
        </div>
      </header>

      {loading && !data ? (
        <div className="usage-card usage-state">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> 正在读取本机会话记录…
        </div>
      ) : error && !data ? (
        <div className="usage-card usage-state">
          用量数据加载失败：{error}
          <button type="button" className="usage-link-button" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : !data || !view || !summary || !totals ? null : !hasUsage ? (
        <div className="usage-card usage-state">最近 {data.days} 天没有模型调用记录。</div>
      ) : (
        <>
          <section className="usage-card" aria-label="用量天际线">
            <div className="usage-card-main">
              <div className="usage-card-head">
                <div>
                  <h3 className="usage-card-title">用量天际线</h3>
                  <p className="usage-card-hint">最近 {data.days} 天</p>
                </div>
                <Segmented
                  label="统计口径"
                  value={metric}
                  options={[
                    { value: "tokens", label: "Token" },
                    { value: "usd", label: "预估费用（USD）" },
                  ]}
                  onChange={setMetric}
                />
              </div>

              {metric === "usd" && unpriced.length > 0 ? (
                <p className="usage-note">
                  {unpriced.length === data.byModel.length ? "所有模型都" : `${unpriced.length} 个模型`}
                  未配置单价，费用只含已计价部分。在 <code>{data.prices.file}</code> 中配置后刷新。
                </p>
              ) : null}
              {(data.skippedCompressedRollouts ?? 0) > 0 ? (
                <p className="usage-note">{data.skippedCompressedRollouts} 个压缩会话记录无法解码，未计入。</p>
              ) : null}

              <div className="usage-skyline">
                <div className="usage-skyline-donut">
                  <Donut
                    slices={view.models}
                    center={formatValue(metric, totalValue)}
                    unit={metric === "tokens" ? "TOKEN" : "USD"}
                  />
                  <div className="usage-section-label">按模型</div>
                  <ul className="usage-legend usage-legend-compact">
                    {view.models.map((slice) => (
                      <li key={slice.id} title={slice.label}>
                        <span className="usage-dot" style={{ background: slice.color }} />
                        <span className="usage-legend-name">{slice.label}</span>
                        <span className="usage-legend-meta">{sliceMeta(slice, view.modelTotal)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="usage-skyline-heat">
                  <div className="usage-heat-caption">
                    <span>
                      活跃时段 <b>{summary.activeSlots}</b>/{summary.totalSlots}
                    </span>
                    {peak ? (
                      <span>
                        峰值 <b>{formatTokens(peak.tokens)}</b> token · {shortDate(peak.date)} {pad(peak.hour)}:00
                      </span>
                    ) : null}
                    <span className="usage-scale" aria-hidden="true">
                      少<i />多
                    </span>
                  </div>
                  <Heatmap rows={data.heatmap} />
                </div>
              </div>
            </div>

            <div className="usage-card-foot">
              <div className="usage-shares">
                <ShareBar title="按模型" slices={view.models} total={view.modelTotal} metric={metric} />
                <ShareBar title="按来源" slices={view.sources} total={view.sourceTotal} metric={metric} />
              </div>
              <dl className="usage-figures">
                <div>
                  <dt>总计</dt>
                  <dd>{formatValue(metric, totalValue)}</dd>
                  <span>{totals.requests} 次请求 · {totals.threads} 个会话</span>
                </div>
                <div>
                  <dt>每段平均</dt>
                  <dd>{formatValue(metric, perSlot)}</dd>
                  <span>按活跃时段平均</span>
                </div>
                <div>
                  <dt>峰值时段</dt>
                  <dd>{peak ? formatTokens(peak.tokens) : "—"}</dd>
                  <span>{peak ? `${shortDate(peak.date)} ${pad(peak.hour)}:00${metric === "usd" ? " · Token" : ""}` : ""}</span>
                </div>
                <div>
                  <dt>活跃时段</dt>
                  <dd>{summary.activeSlots}</dd>
                  <span>最长连续 {summary.longestStreakSlots} 个时段</span>
                </div>
                <div>
                  <dt>最长连续</dt>
                  <dd>{summary.longestStreakDays} 天</dd>
                  <span>{summary.activeDays}/{data.days} 天有用量</span>
                </div>
              </dl>
            </div>
          </section>

          <section className="usage-card" aria-label="按模型趋势">
            <div className="usage-card-bar">按模型</div>
            <div className="usage-trend-body">
              {view.series.length > 0 ? (
                <TrendChart buckets={data.hourly} series={view.series} metric={metric} />
              ) : (
                <p className="usage-empty">所选范围内没有已计价的模型。</p>
              )}
            </div>
            <ul className="usage-trend-legend">
              {view.series.map((line) => (
                <li key={line.id}>
                  <span className="usage-swatch" style={{ background: line.color }} />
                  <span className="usage-legend-name">{line.label}</span>
                  <b>{formatValue(metric, line.total)}</b>
                </li>
              ))}
              {view.hiddenSeries > 0 ? (
                <li className="usage-trend-more">
                  {metric === "usd" && view.series.length + view.hiddenSeries <= MAX_TREND_LINES
                    ? `${view.hiddenSeries} 个模型未计价`
                    : `另有 ${view.hiddenSeries} 个模型未显示`}
                </li>
              ) : null}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
