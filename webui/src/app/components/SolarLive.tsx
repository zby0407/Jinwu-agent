"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { CalendarDays, CircleDot, Orbit, Radiation, RotateCw as RefreshCw, Sun, X, Zap } from "@/components/kubai-icons";
import { HistoryControls, nearestFrame, useHistoryTimes, type HistorySelection } from "@/app/components/SolarHistory";
import { SolarSourceLink as SourceLink } from "@/app/components/SolarSourceLink";
import { observationTime } from "@/lib/todaySun";
import {
  fetchSolarLive,
  flareColor,
  flareTone,
  liveImageUrl,
  magneticLabel,
  projectDisk,
  solarLiveKey,
  solarLiveOptions,
  type LiveImageKey,
  type LivePoint,
  type LiveRegion,
  type LiveSolarTarget,
  type SolarLiveOverview,
} from "@/lib/solarLive";
import { formatHistoryTime, historyImageUrl, type HistoryChannelKey } from "@/lib/solarLive";
import { cn } from "@/lib/utils";

// SDO 1024 px browse images put the limb at 47.0 % of the width from centre.
const HMI_DISK = 0.47;
const HOUR = 3_600_000;

type ImageSection = SolarLiveOverview["images"][LiveImageKey];

function Section({ id, icon, title, aside, toolbar, children, note }: {
  id: string;
  icon: ReactNode;
  title: string;
  aside?: ReactNode;
  toolbar?: ReactNode;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="solar-stage-section min-w-0">
      <header className="solar-stage-header">
        <div className="solar-stage-title-row">
          <h3 id={id} className="solar-stage-title">
            <span className="solar-stage-icon" aria-hidden="true">{icon}</span>
            {title}
          </h3>
          {toolbar}
        </div>
        {aside && <div className="solar-stage-aside">{aside}</div>}
      </header>
      <div className="solar-stage-body">{children}</div>
      {note && <p className="solar-stage-note">{note}</p>}
    </section>
  );
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p role="status" className="solar-unavailable">{children}</p>;
}

function SolarImage({ imageKey, section, alt, zone, overlay, wide, large, history }: {
  imageKey: LiveImageKey;
  section: ImageSection;
  alt: string;
  zone: string;
  overlay?: ReactNode;
  wide?: boolean;
  large?: boolean;
  history?: { src: string; caption: string } | null;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!history && section.status !== "ok") {
    return <div className="solar-disk-frame grid aspect-square place-items-center text-sm text-tertiary">图像暂不可用</div>;
  }
  const meta = section.status === "ok" ? section : null;
  const src = history ? history.src : meta ? liveImageUrl(imageKey, meta) : "";
  return (
    <figure className={cn("min-w-0", wide ? "max-w-2xl" : large ? "max-w-xl" : "max-w-lg")}>
      <div className={cn("solar-disk-frame relative", wide ? "aspect-[1024/960]" : "aspect-square")}>
        <div className="absolute inset-0 overflow-hidden rounded-[11px]">
          {failed === src ? (
            <div className="grid h-full place-items-center text-sm text-tertiary">图像暂不可用</div>
          ) : (
            <img src={src} alt={alt} className="absolute inset-0 h-full w-full object-contain" onError={() => setFailed(src)} />
          )}
        </div>
        {failed !== src && overlay}
      </div>
      <figcaption className="solar-disk-caption">
        {history ? (
          <>
            <span>{meta?.instrument ?? "SDO"} · {meta?.label ?? ""} · {history.caption}</span>
            <span>图像 <SourceLink href="https://sdo.gsfc.nasa.gov/assets/img/browse/">NASA SDO 快视图档案</SourceLink></span>
          </>
        ) : (
          <>
            <span>{meta?.instrument} · {meta?.label}{meta?.observed_at && ` · ${observationTime(meta.observed_at, zone)}`}</span>
            {meta && <span>图像 <SourceLink href={meta.source_url}>{meta.credit}</SourceLink></span>}
          </>
        )}
      </figcaption>
    </figure>
  );
}

function regionTone(mag: string | null) {
  const value = mag?.toUpperCase() ?? "";
  if (value.includes("D")) return "bg-red-600";
  if (value.includes("G")) return "bg-amber-600";
  return "bg-emerald-700";
}

function DiskGrid({ b0 }: { b0: number }) {
  const lines = useMemo(() => {
    const trace = (samples: [number, number][]) => samples
      .map(([lat, lon]) => projectDisk(lat, lon, b0))
      .filter((point) => point.visible)
      .map((point) => `${point.x.toFixed(4)},${(-point.y).toFixed(4)}`)
      .join(" ");
    const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);
    return [
      ...range(-75, 75, 15).map((lat) => ({ key: `lat${lat}`, strong: lat === 0, points: trace(range(-90, 90, 3).map((lon) => [lat, lon])) })),
      ...range(-90, 90, 15).map((lon) => ({ key: `lon${lon}`, strong: lon === 0, points: trace(range(-90, 90, 3).map((lat) => [lat, lon])) })),
    ];
  }, [b0]);
  return (
    <svg viewBox="-1 -1 2 2" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
      {lines.map((line) => <polyline key={line.key} points={line.points} fill="none" stroke={line.strong ? "#0369a1" : "#0ea5e9"} strokeOpacity={line.strong ? 0.75 : 0.45} strokeWidth={line.strong ? 1.2 : 0.8} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}

function RegionOverlay({ rows, b0, labels, grid }: { rows: LiveRegion[]; b0: number; labels: boolean; grid: boolean }) {
  const inset = `${(0.5 - HMI_DISK) * 100}%`;
  return (
    <div className="pointer-events-none absolute" style={{ left: inset, top: inset, right: inset, bottom: inset }}>
      {grid && <DiskGrid b0={b0} />}
      {labels && rows.filter((row) => row.disk.visible).map((row) => (
        <span key={row.number} className="absolute" style={{ left: `${(row.disk.x + 1) * 50}%`, top: `${(1 - row.disk.y) * 50}%` }}>
          <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/90 bg-black/30" />
          <span className={cn("absolute -translate-x-1/2 -translate-y-[155%] rounded px-1.5 py-px font-mono text-[11px] font-semibold text-white shadow ring-1 ring-white/70", regionTone(row.mag_class))}>
            {row.number}
          </span>
        </span>
      ))}
    </div>
  );
}

function Toggle({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:border-input hover:text-foreground aria-pressed:border-primary/40 aria-pressed:bg-accent aria-pressed:text-accent-foreground">
      <span className={cn("size-1.5 rounded-full", pressed ? "bg-sky-600" : "bg-slate-300")} aria-hidden="true" />
      {children}
    </button>
  );
}

function SunspotSection({ data, zone, hist, region }: {
  data: SolarLiveOverview;
  zone: string;
  hist?: { src: string; caption: string } | null;
  region?: number;
}) {
  const selectedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [region]);
  const [labels, setLabels] = useState(true);
  const [grid, setGrid] = useState(false);
  const regions = data.regions;
  const visible = regions.status === "ok" ? regions.rows.filter((row) => row.disk.visible) : [];
  const totalSpots = visible.reduce((sum, row) => sum + (row.spots ?? 0), 0);
  const maxC = visible.reduce((best, row) => Math.max(best, row.c_probability ?? 0), 0);
  const maxM = visible.reduce((best, row) => Math.max(best, row.m_probability ?? 0), 0);
  return (
    <Section id="live-sunspots" icon={<Sun className="size-4 text-amber-500" aria-hidden="true" />} title="太阳黑子区域"
      aside={!hist && regions.status === "ok" && `NOAA 报告 ${regions.report_date}`}
      toolbar={!hist && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="日面叠加">
          <Toggle pressed={labels} onClick={() => setLabels(!labels)}>活动区编号</Toggle>
          <Toggle pressed={grid} onClick={() => setGrid(!grid)}>日面经纬网</Toggle>
        </div>
      )}
      note={!hist && regions.status === "ok" && <>位置按较差自转推算到图像时刻 · 数据 <SourceLink href={regions.source_url}>NOAA SWPC Solar Region Summary</SourceLink></>}>
      <div className="solar-split-stage">
        <SolarImage imageKey="hmi" section={data.images.hmi} zone={zone} large alt="SDO/HMI 连续谱太阳圆面与活动区标注" history={hist}
          overlay={!hist && regions.status === "ok" && <RegionOverlay rows={regions.rows} b0={regions.b0_deg} labels={labels} grid={grid} />} />
        <div className="solar-split-data min-w-0">
          {hist ? (
            <Unavailable>历史活动区报告（NOAA SRS 档案）接入中，当前仅展示历史图像。</Unavailable>
          ) : regions.status !== "ok" ? (
            <Unavailable>活动区报告暂不可读取。</Unavailable>
          ) : (
            <>
              <dl className="solar-kpi-strip">
                <div>
                  <dt>可见活动区</dt>
                  <dd className="font-mono">{visible.length}</dd>
                </div>
                <div>
                  <dt>黑子总数</dt>
                  <dd className="font-mono">{totalSpots}</dd>
                </div>
                <div>
                  <dt>日面倾角 B₀</dt>
                  <dd className="font-mono">{regions.b0_deg >= 0 ? "+" : ""}{regions.b0_deg.toFixed(1)}°</dd>
                </div>
                <div>
                  <dt>最高 C / M 概率</dt>
                  <dd className="font-mono">{maxC}% / {maxM}%</dd>
                </div>
              </dl>
              <div className="solar-table-box">
                <div className="solar-table-box-head">
                  <h4>日面可见活动区</h4>
                  <span className="font-mono">{visible.length} 组</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full whitespace-nowrap text-left text-xs sm:text-[13px]">
                    <caption className="sr-only">日面可见活动区</caption>
                    <thead className="bg-background/80 text-[11px] text-muted-foreground">
                      <tr>{["活动区", "黑子数", "磁类型", "McIntosh", "位置", "C / M / X 概率"].map((label) => <th key={label} scope="col" className="border-b border-border/70 px-3 py-2 font-medium">{label}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {visible.map((row) => (
                        <tr key={row.number} ref={row.number === region ? selectedRow : undefined}
                          aria-current={row.number === region ? true : undefined} className="hover:bg-accent/40 aria-current:bg-accent">
                          <th scope="row" className="px-3 py-2.5">
                            <span className={cn("rounded px-1.5 py-0.5 font-mono text-xs font-semibold text-white", regionTone(row.mag_class))}>{row.number}</span>
                          </th>
                          <td className="px-3 py-2.5 font-mono">{row.spots ?? "—"}</td>
                          <td className="px-3 py-2.5 font-medium text-foreground">{magneticLabel(row.mag_class) ?? "—"}</td>
                          <td className="px-3 py-2.5 font-mono text-foreground">{row.spot_class ?? "—"}</td>
                          <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{row.location}</td>
                          <td className="px-3 py-2.5 font-mono text-muted-foreground">{[row.c_probability, row.m_probability, row.x_probability].map((value) => value === null ? "—" : `${value}%`).join(" / ")}</td>
                        </tr>
                      ))}
                      {!visible.length && <tr><td colSpan={6} className="px-3 py-5 text-muted-foreground">当前日面无编号活动区。</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="solar-side-tip">
                <strong>磁类型判读</strong>
                α（单极）与 β（双极）通常对应较低耀斑风险；若出现 βγ 或 δ 结构，磁剪切增强，M/X 级耀斑概率显著升高。
              </p>
            </>
          )}
        </div>
      </div>
    </Section>
  );
}

type ChartSeries = { label: string; color: string; points: LivePoint[]; colorAt?: (value: number) => string };

function LogTimeChart({ title, series, start, end, floor, ceiling, yLabel, ticks, tickLabel, bands, formatValue, zone, maxGap }: {
  title: string;
  series: ChartSeries[];
  start: number;
  end: number;
  floor: number;
  ceiling: number;
  yLabel: (power: number) => string;
  ticks: number[];
  tickLabel: (time: number) => string;
  bands?: { from: number; to: number; fill: string; label: string }[];
  formatValue: (value: number) => string;
  zone: string;
  maxGap: number;
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [left, right, top, bottom] = [46, bands ? 570 : 588, 10, 196];
  const x = (time: number) => left + (time - start) / Math.max(end - start, 1) * (right - left);
  const y = (power: number) => bottom - (power - floor) / (ceiling - floor) * (bottom - top);
  const clampLog = (value: number) => Math.min(ceiling, Math.max(floor, Math.log10(value)));
  const paths = series.flatMap((item) => {
    const runs: { d: string; color: string }[] = [];
    let previous: LivePoint | null = null;
    let current: { d: string; color: string } | null = null;
    for (const point of item.points) {
      const [time, value] = point;
      if (time < start || time > end) continue;
      if (value === null) { previous = null; current = null; continue; }
      const color = item.colorAt?.(value) ?? item.color;
      const coord = `${x(time).toFixed(1)} ${y(clampLog(value)).toFixed(1)}`;
      const joined = previous && previous[1] !== null && time - previous[0] <= maxGap;
      if (!current || !joined || current.color !== color) {
        current = { d: joined && previous ? `M${x(previous[0]).toFixed(1)} ${y(clampLog(previous[1] as number)).toFixed(1)} L${coord}` : `M${coord}`, color };
        runs.push(current);
      } else current.d += ` L${coord}`;
      previous = point;
    }
    return runs.map((run, index) => ({ ...run, key: `${item.label}-${index}` }));
  });
  const nearest = (points: LivePoint[], at: number) => {
    let best: LivePoint | undefined;
    for (const point of points) if (point[1] !== null && (!best || Math.abs(point[0] - at) < Math.abs(best[0] - at))) best = point;
    return best && Math.abs(best[0] - at) <= maxGap ? best : undefined;
  };
  const readout = cursor === null ? null : series.map((item) => ({ item, point: nearest(item.points, cursor) }));
  return (
    <figure>
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
        <figcaption className="font-medium text-foreground">{title}</figcaption>
        {readout ? <span className="tabular-nums">{observationTime(cursor as number, zone)}{readout.map(({ item, point }) => <span key={item.label} className="ml-2" style={{ color: item.color }}>{item.label} {point ? formatValue(point[1] as number) : "—"}</span>)}</span> : null}
      </div>
      <svg viewBox="0 0 600 222" className="mt-1 block w-full touch-none select-none text-muted-foreground" role="img" aria-label={title}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const svgX = (event.clientX - rect.left) / rect.width * 600;
          setCursor(svgX < left || svgX > right ? null : start + (svgX - left) / (right - left) * (end - start));
        }}
        onPointerLeave={() => setCursor(null)}>
        {bands?.map((band) => (
          <g key={band.label}>
            <rect x={left} width={right - left} y={y(Math.min(band.to, ceiling))} height={y(band.from) - y(Math.min(band.to, ceiling))} fill={band.fill} />
            <text x={right + 4} y={(y(band.from) + y(Math.min(band.to, ceiling))) / 2 + 4} fontSize="11" fontWeight="600" fill="#9a3412">{band.label}</text>
          </g>
        ))}
        {Array.from({ length: ceiling - floor }, (_, index) => floor + index).flatMap((power) =>
          [2, 3, 4, 5, 6, 7, 8, 9].map((step) => <line key={`${power}-${step}`} x1={left} x2={right} y1={y(power + Math.log10(step))} y2={y(power + Math.log10(step))} stroke="var(--color-border-light)" strokeWidth="0.6" />))}
        {Array.from({ length: ceiling - floor + 1 }, (_, index) => floor + index).map((power) => (
          <g key={power}>
            <line x1={left} x2={right} y1={y(power)} y2={y(power)} stroke="var(--color-border)" />
            <text x={left - 7} y={y(power) + 4} textAnchor="end" fontSize="11" fill="currentColor">{yLabel(power)}</text>
          </g>
        ))}
        {ticks.map((time) => (
          <g key={time}>
            <line x1={x(time)} x2={x(time)} y1={bottom} y2={bottom + 4} stroke="#94a3b8" />
            <text x={x(time)} y={bottom + 18} textAnchor="middle" fontSize="11" fill="currentColor">{tickLabel(time)}</text>
          </g>
        ))}
        <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="#94a3b8" />
        {paths.map((path) => <path key={path.key} d={path.d} fill="none" stroke={path.color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />)}
        {cursor !== null && <line x1={x(cursor)} x2={x(cursor)} y1={top} y2={bottom} stroke="var(--color-text-primary)" strokeOpacity="0.35" strokeDasharray="3 3" />}
      </svg>
      {series.length > 1 && (
        <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {series.map((item) => <span key={item.label} className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: item.color }} />{item.label}</span>)}
        </div>
      )}
    </figure>
  );
}

function alignedTicks(start: number, end: number, step: number, zone: string) {
  const offset = zone === "UTC" ? 0 : 8 * HOUR;
  const ticks: number[] = [];
  for (let time = Math.ceil((start + offset) / step) * step - offset; time <= end; time += step) ticks.push(time);
  return ticks;
}

const flareLetter = (power: number) => "ABCMX"[power + 8] ?? "";

function FlareSection({ data, zone, hist, daily, onRange }: {
  data: SolarLiveOverview;
  zone: string;
  hist?: { src: string; caption: string } | null;
  daily: boolean;
  onRange: (daily: boolean) => void;
}) {
  const { xray, flares } = data;
  const chart = useMemo(() => {
    if (xray.status !== "ok") return null;
    const end = Date.parse(xray.latest_at);
    const start = end - (daily ? 24 : 2) * HOUR;
    const values = xray.points.flatMap(([time, value]) => value !== null && time >= start ? [Math.log10(value)] : []);
    return {
      start,
      end,
      floor: Math.min(-7, Math.floor(Math.min(...values, -7))),
      ceiling: Math.min(-3, Math.max(-5, Math.ceil(Math.max(...values, -5)))),
    };
  }, [daily, xray]);
  return (
    <Section id="live-flares" icon={<Zap className="size-4 text-red-500" aria-hidden="true" />} title="太阳耀斑"
      aside={xray.status === "ok" && `GOES 更新 ${observationTime(xray.latest_at, zone)}`}
      note={xray.status === "ok" && <>0.1–0.8 nm 软 X 射线 · 数据 <SourceLink href={xray.source_url}>NOAA SWPC / GOES XRS</SourceLink></>}>
      <div className="solar-split-stage solar-split-stage-flare">
        <SolarImage imageKey="aia131" section={data.images.aia131} zone={zone} alt="SDO/AIA 131 Å 太阳圆面" history={hist} />
        <div className="solar-split-data min-w-0">
          {hist ? (
            <Unavailable>历史 X 射线流量曲线与耀斑清单（NOAA NCEI 档案）接入中，当前仅展示历史图像。</Unavailable>
          ) : xray.status !== "ok" || !chart ? (
            <Unavailable>GOES X 射线数据暂不可读取。</Unavailable>
          ) : (
            <>
              <dl className="solar-kpi-strip solar-kpi-strip-3">
                {([["当前值", xray.current], ["2 小时最大值", xray.max_2h], ["24 小时最大值", xray.max_24h]] as const).map(([label, level]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd className={cn("font-mono", flareTone(level.class))}>{level.class ?? "—"}</dd>
                  </div>
                ))}
              </dl>
              <div className="solar-chart-well">
                <div role="group" aria-label="X 射线通量时间窗" className="mb-2 flex gap-2">
                  <Toggle pressed={!daily} onClick={() => onRange(false)}>2 小时</Toggle>
                  <Toggle pressed={daily} onClick={() => onRange(true)}>24 小时</Toggle>
                </div>
                <LogTimeChart title={daily ? "过去24小时的太阳活动" : "过去两小时的太阳活动"} zone={zone} maxGap={3 * 60_000}
                  series={[{ label: "0.1–0.8 nm", color: flareColor.B, points: xray.points, colorAt: (value) => flareColor[flareLetter(Math.floor(Math.log10(value)))] ?? flareColor.B }]}
                  start={chart.start} end={chart.end} floor={chart.floor} ceiling={chart.ceiling} yLabel={flareLetter}
                  ticks={alignedTicks(chart.start, chart.end, daily ? 4 * HOUR : HOUR / 2, zone)} tickLabel={(time) => observationTime(time, zone, false)}
                  formatValue={(value) => `${value.toExponential(2)} W/m²`} />
              </div>
              {flares.status === "ok" && flares.events.length > 0 && (
                <div className="solar-table-box">
                  <div className="solar-table-box-head">
                    <h4>最近耀斑（7 天）</h4>
                    <span className="font-mono">{flares.events.length} 次记录</span>
                  </div>
                  <ul className="divide-y divide-slate-100 text-xs sm:text-[13px]">
                    {flares.events.slice(0, 6).map((event) => (
                      <li key={event.begin_at} className="flex items-center justify-between gap-3 px-3 py-2 tabular-nums hover:bg-accent/40">
                        <span className={cn("w-12 font-mono font-semibold", flareTone(event.class))}>{event.class}</span>
                        <span className="text-muted-foreground">峰值 {event.peak_at ? observationTime(event.peak_at, zone) : "—"}</span>
                        <span className="font-mono text-xs text-muted-foreground">{observationTime(event.begin_at, zone, false)} – {event.end_at ? observationTime(event.end_at, zone, false) : "进行中"}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Section>
  );
}

function CoronalHoleSection({ data, zone, hist }: { data: SolarLiveOverview; zone: string; hist?: { src: string; caption: string } | null }) {
  const meta = data.images.aia193.status === "ok" ? data.images.aia193 : null;
  const xrayClass = data.xray.status === "ok" ? data.xray.current.class : null;
  return (
    <Section id="live-coronal-holes" icon={<CircleDot className="size-4 text-sky-500" aria-hidden="true" />} title="日冕洞"
      aside={!hist && meta?.observed_at && `观测时刻 ${observationTime(meta.observed_at, zone)}`}
      note="AIA 193 Å 图像中的大片暗区通常对应冕洞，是高速太阳风的源区。">
      <div className="solar-split-stage">
        <SolarImage imageKey="aia193" section={data.images.aia193} zone={zone} alt="SDO/AIA 193 Å 太阳圆面" history={hist} />
        <div className="solar-split-data min-w-0">
          <dl className="solar-kpi-strip solar-kpi-strip-3">
            <div>
              <dt>观测波段</dt>
              <dd className="font-mono text-[var(--brand)]">193 Å</dd>
            </div>
            <div>
              <dt>特征温度</dt>
              <dd className="font-mono">1.2 MK</dd>
            </div>
            <div>
              <dt>当前背景 X 射线</dt>
              <dd className={cn("font-mono", flareTone(xrayClass))}>{xrayClass ?? "—"}</dd>
            </div>
          </dl>
          <div className="solar-brief-box">
            <h4>波段与观测说明</h4>
            <dl className="solar-meta-rows">
              <div><dt>主发射线</dt><dd>Fe XII（1.2 MK）与耀斑态 Fe XXIV（20 MK）</dd></div>
              <div><dt>探测仪器</dt><dd>{meta?.instrument ?? "SDO/AIA"}</dd></div>
              <div><dt>空间天气意义</dt><dd>跨赤道或中低纬开放磁场冕洞过日面中心经线后，高速太阳风流通常在 2–4 天后抵达地球轨道，可能触发 G1–G2 级地磁扰动。</dd></div>
            </dl>
          </div>
          <p className="solar-side-tip">
            <strong>判读提示</strong>
            暗区边界稳定且持续数日旋转的为冕洞；短时间变暗多与爆发后的日冕物质抛射（CME）相关，可切换至「日冕物质抛射」交叉核对。
          </p>
        </div>
      </div>
    </Section>
  );
}

const coronagraphs = [
  { key: "ccor1", label: "CCOR-1", desc: "GOES-19 业务化紧凑日冕仪" },
  { key: "ccor2", label: "CCOR-2", desc: "SOLAR-1 业务化日冕仪" },
  { key: "lasco", label: "LASCO C2", desc: "SOHO 广角日冕仪（2–6 R☉）" },
] as const;

function CmeSection({ data, zone, hist }: { data: SolarLiveOverview; zone: string; hist?: boolean }) {
  const [active, setActive] = useState<(typeof coronagraphs)[number]["key"]>("ccor1");
  return (
    <Section id="live-cme" icon={<Orbit className="size-4 text-rose-500" aria-hidden="true" />} title="日冕物质抛射"
      toolbar={!hist && (
        <div role="tablist" aria-label="日冕仪" className="solar-segmented solar-segmented-compact">
          {coronagraphs.map(({ key, label }) => (
            <button key={key} type="button" role="tab" aria-selected={active === key} onClick={() => setActive(key)}
              disabled={data.images[key].status !== "ok"}
              className="solar-segmented-btn disabled:opacity-40">
              {label}
            </button>
          ))}
        </div>
      )}
      note="日冕仪遮挡日面，用于观察向外抛射的日冕物质；CCOR 为 NOAA 业务化日冕仪。">
      {hist ? <Unavailable>SOHO/LASCO 历史日冕仪图像接入中（CCOR 系列 2024 年后才有观测）。</Unavailable> : (
        <div className="solar-split-stage solar-split-stage-cme">
          <SolarImage key={active} imageKey={active} section={data.images[active]} zone={zone} wide={active !== "lasco"} alt={`${coronagraphs.find((item) => item.key === active)?.label} 日冕仪图像`} />
          <div className="solar-split-data min-w-0">
            <div className="solar-table-box">
              <div className="solar-table-box-head">
                <h4>日冕仪通道状态</h4>
                <span className="font-mono">{coronagraphs.filter(({ key }) => data.images[key].status === "ok").length} / {coronagraphs.length} 在线</span>
              </div>
              <ul className="divide-y divide-slate-100 text-xs sm:text-[13px]">
                {coronagraphs.map(({ key, label, desc }) => {
                  const section = data.images[key];
                  const ok = section.status === "ok";
                  return (
                    <li key={key} className={cn("flex items-center justify-between gap-3 px-3 py-2.5", active === key && "bg-accent/55")}>
                      <div className="min-w-0">
                        <strong className="font-semibold text-foreground">{label}</strong>
                        <p className="text-[11px] text-muted-foreground">{desc}</p>
                      </div>
                      <span className={cn("shrink-0 font-mono text-[11px]", ok ? "text-emerald-700" : "text-tertiary")}>
                        {ok ? (section.observed_at ? observationTime(section.observed_at, zone) : "在线") : "暂不可用"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <p className="solar-side-tip">
              <strong>观测要点</strong>
              重点留意围绕遮日盘四周扩展的全晕（Halo）或偏晕（Partial Halo）抛射结构；结合前两小时「太阳耀斑」峰值与「太阳黑子区域」位置，可初步判断是否为朝向地球的日面爆发。
            </p>
          </div>
        </div>
      )}
    </Section>
  );
}

const protonBands = [
  { from: 1, to: 2, fill: "#fef9c3", label: "S1" },
  { from: 2, to: 3, fill: "#fef08a", label: "S2" },
  { from: 3, to: 4, fill: "#fed7aa", label: "S3" },
  { from: 4, to: 5, fill: "#fecaca", label: "S4" },
  { from: 5, to: 6, fill: "#fca5a5", label: "S5" },
];
const powerLabel = (power: number) => ({ [-2]: "0.01", [-1]: "0.1", 0: "1", 1: "10", 2: "100", 3: "1k", 4: "10k", 5: "100k", 6: "1M" } as Record<number, string>)[power] ?? `1e${power}`;

function ProtonSection({ data, zone, hist }: { data: SolarLiveOverview; zone: string; hist?: boolean }) {
  const { protons } = data;
  const chart = useMemo(() => {
    if (protons.status !== "ok") return null;
    const all = Object.values(protons.series).flat();
    const times = all.map(([time]) => time);
    const values = all.flatMap(([, value]) => value === null ? [] : [Math.log10(value)]);
    return { start: Math.min(...times), end: Math.max(...times), floor: Math.min(-1, Math.floor(Math.min(...values))) };
  }, [protons]);
  const dayLabel = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, month: "numeric", day: "numeric" });
  return (
    <Section id="live-protons" icon={<Radiation className="size-4 text-red-500" aria-hidden="true" />} title="高能太阳质子"
      aside={protons.status === "ok" && (protons.s_scale > 0 ? <span className="font-semibold text-red-600">太阳辐射风暴 S{protons.s_scale}</span> : "未达 S1 阈值")}
      note={protons.status === "ok" && <>积分通量 粒子 · cm⁻² · s⁻¹ · sr⁻¹ · S 级按 ≥10 MeV 判定 · 数据 <SourceLink href={protons.source_url}>NOAA SWPC / GOES</SourceLink></>}>
      {hist ? <Unavailable>历史质子通量曲线（NOAA NCEI 档案）接入中。</Unavailable> : protons.status !== "ok" || !chart ? <Unavailable>GOES 质子通量暂不可读取。</Unavailable> : (
        <div className="space-y-3">
          <dl className="solar-kpi-strip solar-kpi-strip-3">
            <div>
              <dt>≥10 MeV 最新通量</dt>
              <dd className="font-mono">{protons.latest_gte10 == null ? "—" : Number(protons.latest_gte10.toPrecision(3))} <span className="text-xs font-normal text-muted-foreground">pfu</span></dd>
            </div>
            <div>
              <dt>NOAA 辐射风暴等级</dt>
              <dd className={cn("font-mono", protons.s_scale > 0 ? "text-red-600" : "text-emerald-700")}>
                {protons.s_scale > 0 ? `S${protons.s_scale}` : "平静（< S1）"}
              </dd>
            </div>
            <div>
              <dt>监测通道与窗口</dt>
              <dd className="font-mono text-foreground">≥10 / 50 / 100 MeV · 3 天</dd>
            </div>
          </dl>
          <div className="solar-chart-well">
            <LogTimeChart title="过去三天积分质子通量" zone={zone} maxGap={15 * 60_000}
              series={[
                { label: "≥10 MeV", color: "#15803d", points: protons.series.gte10 },
                { label: "≥50 MeV", color: "#1d4ed8", points: protons.series.gte50 },
                { label: "≥100 MeV", color: "#c026d3", points: protons.series.gte100 },
              ]}
              start={chart.start} end={chart.end} floor={chart.floor} ceiling={6} yLabel={powerLabel} bands={protonBands}
              ticks={alignedTicks(chart.start, chart.end, 24 * HOUR, zone)} tickLabel={(time) => dayLabel.format(time)}
              formatValue={(value) => value.toPrecision(3)} />
          </div>
        </div>
      )}
    </Section>
  );
}

const liveSections = [
  { id: "sunspots", text: "太阳黑子区域", icon: Sun },
  { id: "coronal-holes", text: "日冕洞", icon: CircleDot },
  { id: "cme", text: "日冕物质抛射", icon: Orbit },
  { id: "flares", text: "太阳耀斑", icon: Zap },
  { id: "protons", text: "高能太阳质子", icon: Radiation },
] as const;
type LiveSectionId = (typeof liveSections)[number]["id"];

export function SolarLive({ zone, target, onSelect }: {
  zone: string;
  target: LiveSolarTarget;
  onSelect: (target: LiveSolarTarget) => void;
}) {
  const { data, error, isLoading, isValidating, mutate } = useSWR(solarLiveKey, fetchSolarLive, solarLiveOptions);
  const active = target.section ?? "sunspots";
  const setActive = (section: LiveSectionId) => onSelect({ section });
  const [history, setHistory] = useState<HistorySelection | null>(null);
  const [editing, setEditing] = useState(false);
  const listing = useHistoryTimes(history?.date ?? null);
  const frameFor = (key: HistoryChannelKey) => {
    if (!history || !listing.data) return null;
    const frame = nearestFrame(listing.data.channels[key]?.times ?? [], history.minutes);
    if (!frame) return null;
    return { src: historyImageUrl(key, history.date, frame.stamp), caption: `${history.date} ${formatHistoryTime(frame.stamp)}` };
  };
  const sectionIndex = (id: LiveSectionId) => liveSections.findIndex((section) => section.id === id);
  const panels: Record<LiveSectionId, (data: SolarLiveOverview) => ReactNode> = {
    sunspots: (overview) => <SunspotSection data={overview} zone={zone} hist={history ? frameFor("hmi") : null} region={target.region} />,
    "coronal-holes": (overview) => <CoronalHoleSection data={overview} zone={zone} hist={history ? frameFor("aia193") : null} />,
    cme: (overview) => <CmeSection data={overview} zone={zone} hist={Boolean(history)} />,
    flares: (overview) => <FlareSection data={overview} zone={zone} hist={history ? frameFor("aia131") : null}
      daily={target.range === "24h"} onRange={daily => onSelect({ section: "flares", range: daily ? "24h" : undefined })} />,
    protons: (overview) => <ProtonSection data={overview} zone={zone} hist={Boolean(history)} />,
  };
  const visibleCount = data?.regions.status === "ok" ? data.regions.rows.filter((row) => row.disk.visible).length : null;
  const currentXray = data?.xray.status === "ok" ? data.xray.current.class : null;
  const peak24h = data?.xray.status === "ok" ? data.xray.max_24h.class : null;
  const protonVal = data?.protons.status === "ok" ? data.protons.latest_gte10 : null;
  const sScale = data?.protons.status === "ok" ? data.protons.s_scale : null;

  const railBadge = (id: LiveSectionId): { text: string; className?: string } | null => {
    if (!data || history) return null;
    if (id === "sunspots" && visibleCount != null) return { text: `${visibleCount} 区` };
    if (id === "flares" && currentXray) return { text: currentXray, className: flareTone(currentXray) };
    if (id === "protons" && sScale != null) return { text: sScale > 0 ? `S${sScale}` : "平静", className: sScale > 0 ? "text-red-600" : undefined };
    return null;
  };

  return (
    <div className="solar-live-root">
      <div className="solar-live-bar">
        <div className="solar-live-bar-meta">
          <span className="solar-live-pill">
            <span className="workbench-live-dot" aria-hidden="true" />
            NOAA SWPC · NASA SDO 实时观测
          </span>
          <span className="solar-live-updated">
            每分钟自动更新{data && ` · 最近读取 ${observationTime(data.generated_at, zone)}`}
          </span>
          {!history && data && (
            <div className="solar-live-summary" aria-label="实时概览指标">
              {visibleCount != null && <span>活动区 <strong className="font-mono">{visibleCount}</strong></span>}
              {currentXray && <span>GOES <strong className={cn("font-mono", flareTone(currentXray))}>{currentXray}</strong></span>}
              {peak24h && <span>24h 峰值 <strong className={cn("font-mono", flareTone(peak24h))}>{peak24h}</strong></span>}
              {protonVal != null && <span>质子 <strong className="font-mono">{Number(protonVal.toPrecision(3))} pfu</strong></span>}
            </div>
          )}
        </div>
        <div className="solar-live-bar-actions">
          {history ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-100/90 px-2.5 py-1 text-xs font-semibold text-amber-900">
                <CalendarDays className="size-3.5" aria-hidden="true" />
                历史模式 · {history.date}
              </span>
              <button type="button" onClick={() => setEditing(!editing)}
                className="solar-chip-btn">
                {editing ? "收起时间选择" : "调整日期时刻"}
              </button>
              <button type="button" onClick={() => { setHistory(null); setEditing(false); }}
                className="solar-chip-btn solar-chip-btn-accent">
                <X className="size-3.5" aria-hidden="true" />
                返回实时观测
              </button>
            </>
          ) : (
            <button type="button"
              onClick={() => {
                setHistory({ date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), minutes: 12 * 60 });
                setEditing(true);
              }}
              className="solar-chip-btn">
              <CalendarDays className="size-3.5" aria-hidden="true" />
              查看历史观测
            </button>
          )}
          <button type="button" onClick={() => void mutate()} disabled={isValidating} aria-label="刷新实时观测"
            className="research-icon-action dc-refresh" title="刷新实时观测">
            <RefreshCw className={cn("size-3.5", isValidating && "animate-spin")} aria-hidden="true" />
          </button>
        </div>
      </div>

      {history && editing && (
        <div className="solar-history-drawer">
          <HistoryControls selection={history} onChange={setHistory}
            listing={listing.data} loading={listing.isLoading} loadError={listing.error} />
        </div>
      )}

      <div className="solar-console">
        <div role="tablist" aria-label="实时观测" aria-orientation="vertical" className="solar-console-rail">
          {liveSections.map(({ id, text, icon: Icon }) => {
            const badge = railBadge(id);
            return (
              <button key={id} type="button" role="tab" id={`live-tab-${id}`} aria-controls={`live-panel-${id}`} aria-selected={active === id}
                tabIndex={active === id ? 0 : -1} onClick={() => setActive(id)}
                onKeyDown={(event) => {
                  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const index = sectionIndex(id);
                  const next = event.key === "Home" ? liveSections[0].id : event.key === "End" ? liveSections[liveSections.length - 1].id
                    : liveSections[(index + (["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : liveSections.length - 1)) % liveSections.length].id;
                  setActive(next);
                  document.getElementById(`live-tab-${next}`)?.focus();
                }}
                className="solar-rail-tab">
                <Icon className="solar-rail-icon size-4 shrink-0" aria-hidden="true" />
                <span className="solar-rail-label">{text}</span>
                {badge && (
                  <span aria-hidden="true" className={cn("solar-rail-badge font-mono", badge.className)}>
                    {badge.text}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div key={active} id={`live-panel-${active}`} role="tabpanel" aria-labelledby={`live-tab-${active}`} className="solar-console-stage min-w-0">
          {data ? panels[active](data) : (
            <p role="status" className="solar-unavailable">
              {isLoading ? "正在读取实时观测…" : error ? `实时观测暂不可读取：${error instanceof Error ? error.message : "未知错误"}` : "暂无实时观测。"}
            </p>
          )}
        </div>
      </div>

      <footer className="solar-console-footer">
        栏目参考 <SourceLink href="https://www.spaceweatherlive.com/zh-cn/tai-yang-huo-dong.html">SpaceWeatherLive</SourceLink> · 数据与图像直接来自 NOAA SWPC、NASA SDO 与 ESA/NASA SOHO
      </footer>
    </div>
  );
}
