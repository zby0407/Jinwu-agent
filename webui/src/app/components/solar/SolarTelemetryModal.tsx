"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { useTelemetryWindow } from "./SolarTelemetryWindow";
import { solarDraft, type ResearchDraft } from "@/lib/solarData";
import {
  Activity,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  MessageSquareText,
  PencilLine,
  Search,
  Star,
  X,
} from "@/components/kubai-icons";
import {
  buildTelemetryBookmarkInput,
  formatTelemetryRange,
  makeRecordKey,
  type CreateBookmarkInput,
  type SolarObservationBookmark,
  type TelemetryRange,
} from "@/lib/solarCollections";
import {
  MIN_SM_DATE,
  SWPC_EVENT_TYPE_ZH,
  dateToYmd,
  fetchSolarMonitorEvents,
  formatChineseDate,
  plotImageSrc,
  safeExternalUrl,
  shiftYmd,
  ymdToIso,
  type SolarTelemetryResponse,
  type SolarTimeZone,
  type SwpcEventRow,
  type TelemetryInstrument,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

const TELEMETRY_GROUPS: {
  group: string;
  items: { id: TelemetryInstrument; label: string }[];
}[] = [
  {
    group: "GOES",
    items: [
      { id: "goes-xray", label: "X 射线" },
      { id: "goes-proton", label: "质子" },
      { id: "goes-electron", label: "电子" },
    ],
  },
  {
    group: "ACE",
    items: [
      { id: "ace-plasma", label: "等离子体" },
      { id: "ace-mag", label: "行星际磁场" },
    ],
  },
  {
    group: "SDO/EVE",
    items: [
      { id: "eve-3day", label: "3 日光变" },
      { id: "eve-6hr", label: "6 小时" },
    ],
  },
];

function InteractiveTelemetryChart({
  data,
  zone,
  selection,
}: {
  data: NonNullable<SolarTelemetryResponse["live"]>;
  zone: SolarTimeZone;
  selection: ReturnType<typeof useTelemetryWindow>["selection"];
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(720);
  const [cursor, setCursor] = useState<number | null>(null);
  const isLog = data.scale === "log";
  const secondarySeries = data.series.filter((s) => s.axis === "secondary");
  const compact = width < 620;
  const height = Math.round(Math.max(240, Math.min(320, width * 0.4)));
  const [left, right, top, bottom] = [48, width - (secondarySeries.length ? 42 : 28), 14, height - 44];
  const zoneLabel = zone === "UTC" ? "UTC" : "北京时间 (UTC+8)";
  const offset = zone === "UTC" ? 0 : 8 * 3_600_000;

  const start = selection.domain?.start;
  const end = selection.domain?.end;
  const bounds = useMemo(() => {
    const primaryVals: number[] = [];
    const secondaryVals: number[] = [];
    for (const s of data.series) {
      for (const [, v] of s.points) {
        if (v !== null && Number.isFinite(v)) {
          if (s.axis === "secondary") secondaryVals.push(v);
          else primaryVals.push(isLog ? Math.log10(v) : v);
        }
      }
    }
    if (start === undefined || end === undefined || primaryVals.length === 0) return null;
    let pMin = Math.min(...primaryVals);
    let pMax = Math.max(...primaryVals);
    if (isLog) {
      pMin = Math.floor(pMin);
      pMax = Math.max(pMin + 2, Math.ceil(pMax));
    } else {
      const pad = Math.max(1, (pMax - pMin) * 0.12);
      pMin = Math.floor(pMin - pad);
      pMax = Math.ceil(pMax + pad);
    }
    let sMin = 0;
    let sMax = 10;
    if (secondaryVals.length > 0) {
      sMin = 0;
      sMax = Math.max(5, Math.ceil(Math.max(...secondaryVals) * 1.15));
    }
    return { start, end, pMin, pMax, sMin, sMax };
  }, [data.series, isLog, start, end]);

  useEffect(() => {
    if (!bounds || !svgRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(svgRef.current);
    return () => observer.disconnect();
  }, [bounds]);

  const yTicks = useMemo(() => {
    if (!bounds) return [];
    if (isLog) {
      const count = Math.min(8, Math.round(bounds.pMax - bounds.pMin) + 1);
      return Array.from({ length: count }, (_, i) => bounds.pMin + i);
    }
    const step = (bounds.pMax - bounds.pMin) / 4;
    return Array.from({ length: 5 }, (_, i) => bounds.pMin + i * step);
  }, [bounds, isLog]);

  // A week of minute samples should not rebuild 20,000 SVG segments per pointer event.
  const geometry = useMemo(() => {
    if (!bounds) return null;
    const x = (t: number) =>
      left + ((t - bounds.start) / (bounds.end - bounds.start)) * (right - left);
    const yPrimary = (v: number) => {
      const val = isLog ? Math.log10(v) : v;
      const clamped = Math.min(bounds.pMax, Math.max(bounds.pMin, val));
      return bottom - ((clamped - bounds.pMin) / Math.max(0.1, bounds.pMax - bounds.pMin)) * (bottom - top);
    };
    const ySecondary = (v: number) => {
      const clamped = Math.min(bounds.sMax, Math.max(bounds.sMin, v));
      return bottom - ((clamped - bounds.sMin) / Math.max(0.1, bounds.sMax - bounds.sMin)) * (bottom - top);
    };
    const paths = data.series.map((s) => {
      const secondary = s.axis === "secondary";
      const mapY = secondary ? ySecondary : yPrimary;
      let d = "";
      let prevT: number | null = null;
      for (const [t, v] of s.points) {
        if (v === null) {
          prevT = null;
          continue;
        }
        const cmd = prevT !== null && t - prevT <= 3 * 3_600_000 ? "L" : "M";
        d += `${cmd}${x(t).toFixed(1)} ${mapY(v).toFixed(1)} `;
        prevT = t;
      }
      return (
        <path key={s.id} d={d.trim()} fill="none" stroke={s.color} strokeLinejoin="round"
          strokeWidth={secondary ? 1.5 : 1.8} strokeDasharray={secondary ? "4 2" : undefined}
          strokeLinecap={secondary ? undefined : "round"} />
      );
    });
    return { x, yPrimary, ySecondary, paths };
  }, [bounds, data.series, isLog, left, right, top, bottom]);

  if (!bounds || !geometry) {
    return (
      <p className="rounded-lg bg-muted/50 px-4 py-8 text-center text-xs text-muted-foreground">
        实时遥测数据点不足，请切换查看归档曲线图。
      </p>
    );
  }

  const { x, yPrimary, ySecondary, paths } = geometry;
  const stamp = (t: number) => {
    const iso = new Date(t + offset).toISOString();
    return { date: iso.slice(5, 10).replace("-", "/"), time: iso.slice(11, 16) };
  };
  // Reserve space for each centered label, even for month-long hourly feeds.
  const slots = Math.max(1, Math.min(9, Math.floor((right - left) / 54)));
  const minMinutes = (bounds.end - bounds.start) / 60_000 / slots;
  const minutes = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720];
  const clockStep = minutes.find((m) => m >= minMinutes);
  const step = clockStep ? clockStep * 60_000 : Math.ceil(minMinutes / 1440) * 86_400_000;
  const first = Math.ceil((bounds.start + offset) / step) * step - offset;
  const xTicks = [];
  for (let t = first; t <= bounds.end; t += step) {
    const { date, time } = stamp(t);
    const midnight = clockStep !== undefined && time === "00:00";
    xTicks.push({
      t, xx: x(t), midnight,
      label: clockStep ? time : date,
      date: clockStep && (t === first || midnight) ? date : null,
    });
  }

  const pointerTime = (ev: React.PointerEvent<SVGSVGElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const svgX = ((ev.clientX - rect.left) / rect.width) * width;
    if (svgX < left || svgX > right) return null;
    return bounds.start + ((svgX - left) / (right - left)) * (bounds.end - bounds.start);
  };

  const formatYLabel = (val: number) => {
    if (isLog) {
      if (val >= -8 && val <= -4 && data.unit === "W/m²") {
        return "ABCMX"[val + 8] ?? `1e${val}`;
      }
      return val >= 0 && val <= 3 ? String(Math.pow(10, val)) : `1e${val}`;
    }
    return String(Math.round(val));
  };

  // Use one sample time for every channel. A missing value must not borrow a neighbouring reading.
  const hover = cursor === null ? null : { x: x(cursor), ...stamp(cursor) };
  const tipPosition = !hover || compact ? undefined
    : hover.x < width / 2 ? { left: hover.x + 28 } : { right: width - hover.x + 28 };
  const readings = data.series.map((s) => {
    const secondary = s.axis === "secondary";
    const unit = secondary ? data.secondary_unit : data.unit;
    const label = s.label.replace(` (${unit})`, "");
    const value = cursor === null ? null : (s.points.find(([t]) => t === cursor)?.[1] ?? null);
    const y = value === null ? null : secondary ? ySecondary(value) : yPrimary(value);
    const display = value === null ? "—" : isLog && !secondary ? value.toExponential(2) : value;
    return { id: s.id, color: s.color, label, unit, display, y };
  });

  return (
    <div className="sm-well relative p-3">
      {!compact && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground">
          {data.series.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="ml-auto text-[12px] text-muted-foreground">
            {zoneLabel}{!secondarySeries.length && ` · ${data.unit}`} · 悬停查看读数
          </span>
        </div>
      )}
      {(compact || hover) && (
        <div
          role={hover ? "tooltip" : undefined}
          className={cn(
            "pointer-events-none space-y-1 text-[12px] leading-5 text-foreground",
            compact
              ? "mb-2"
              : "absolute top-1/2 z-10 max-w-[47%] -translate-y-1/2 rounded-lg border border-border bg-popover px-3 py-2 shadow-md"
          )}
          style={tipPosition}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border pb-1 tabular-nums">
            <strong>{hover ? `${hover.date} ${hover.time}` : "悬停查看读数"}</strong>
            <span className="text-muted-foreground">{zoneLabel}</span>
          </div>
          {readings.map(({ id, color, label, unit, display, y }) => (
            <div key={id} className="flex flex-wrap items-center gap-x-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-full" style={{ background: color }} />
                {label}
              </span>
              <span className="ml-auto text-right font-mono font-semibold">
                {hover && y === null ? "暂无数据" : (
                  <><span className="inline-block min-w-[7ch]">{display}</span> {unit}</>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="block w-full select-none text-muted-foreground"
        role="img"
        aria-label="空间天气交互式实时监测曲线"
        onPointerMove={(ev) => {
          if (selection.blocksHover()) return;
          const time = pointerTime(ev);
          setCursor(time === null ? null : selection.nearest(time));
        }}
        onPointerLeave={() => setCursor(null)}
        onPointerCancel={() => setCursor(null)}
      >
        {yTicks.map((tick) => {
          const yy = bottom - ((tick - bounds.pMin) / Math.max(0.1, bounds.pMax - bounds.pMin)) * (bottom - top);
          return (
            <g key={tick}>
              <line x1={left} x2={right} y1={yy} y2={yy} stroke="var(--color-border)" strokeDasharray="2 3" />
              <text x={left - 8} y={yy + 4} textAnchor="end" fontSize="11" fill="currentColor" fontFamily="monospace">
                {formatYLabel(tick)}
              </text>
            </g>
          );
        })}

        {!isLog && bounds.pMin < 0 && bounds.pMax > 0 && (
          <line
            x1={left}
            x2={right}
            y1={yPrimary(0)}
            y2={yPrimary(0)}
            stroke="var(--color-text-tertiary)"
            strokeOpacity="0.45"
          />
        )}

        {secondarySeries.length > 0 && (
          <g>
            {[0, 0.5, 1].map((frac) => {
              const v = bounds.sMin + (bounds.sMax - bounds.sMin) * frac;
              const yy = ySecondary(v);
              return (
                <text
                  key={frac}
                  x={right + 8}
                  y={yy + 4}
                  textAnchor="start"
                  fontSize="10.5"
                  fill={secondarySeries[0].color}
                  fontFamily="monospace"
                >
                  {Math.round(v)}
                </text>
              );
            })}
          </g>
        )}

        {xTicks.map(({ t, xx, date, label, midnight }) => (
          <g key={t} transform={`translate(${xx} 0)`} textAnchor="middle" fontFamily="monospace" fontSize="12">
            <line
              y1={top} y2={bottom}
              stroke={midnight ? "var(--color-text-tertiary)" : "var(--color-border)"}
              strokeOpacity={midnight ? 0.55 : 1}
              strokeDasharray={midnight ? "4 3" : "2 4"}
            />
            <line y1={bottom} y2={bottom + 4} stroke="var(--color-text-tertiary)" />
            {(!hover || Math.abs(hover.x - xx) > 48) && (
              <>
                <text y={bottom + 19} fill="var(--color-text-secondary)">{label}</text>
                {date && <text y={bottom + 36} fill="var(--color-text-primary)" fontWeight="600">{date}</text>}
              </>
            )}
          </g>
        ))}

        <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="var(--color-text-tertiary)" />

        {paths}

        {hover && (
          <g pointerEvents="none" textAnchor="middle" fontFamily="monospace" fontSize="12" fontWeight="600">
            <line x1={hover.x} x2={hover.x} y1={top} y2={bottom + 5} stroke="var(--color-text-primary)" strokeWidth="1.5" />
            {readings.map(({ id, color, y }) => y !== null && (
              <circle key={id} cx={hover.x} cy={y} r="4.5" fill={color} stroke="var(--color-background)" strokeWidth="2" />
            ))}
            <rect x={hover.x - 26} y={bottom + 4} width="52" height="20" rx="5" fill="var(--color-text-primary)" />
            <text x={hover.x} y={bottom + 19} fill="var(--color-background)">{hover.time}</text>
            <text x={hover.x} y={bottom + 36} fill="var(--color-text-primary)">{hover.date}</text>
          </g>
        )}
        {selection.renderBrush({ left, right, top, bottom, x, clearHover: () => setCursor(null) })}
      </svg>
    </div>
  );
}

export function TelemetryModal({
  instrument,
  date,
  today,
  zone,
  initialRange,
  bookmarksByKey,
  onChangeInstrument,
  onDateChange,
  onToggleBookmark,
  onOpenAnnotation,
  onAskJinwu,
  onClose,
}: {
  instrument: TelemetryInstrument;
  date: string;
  today: string;
  zone: SolarTimeZone;
  initialRange: TelemetryRange | null;
  bookmarksByKey: ReadonlyMap<string, SolarObservationBookmark>;
  onChangeInstrument: (next: TelemetryInstrument) => void;
  onDateChange: (ymd: string) => void;
  onToggleBookmark: (input: CreateBookmarkInput) => void;
  onOpenAnnotation: (input: CreateBookmarkInput, live?: SolarTelemetryResponse["live"]) => void;
  onAskJinwu?: (draft: ResearchDraft) => void;
  onClose: () => void;
}) {
  const {
    data, isLoading, error, live, hasLive, controls, selection, windowRange,
    reset, zoom, editing, setEditing,
  } = useTelemetryWindow(instrument, date, today, zone, initialRange);
  const [preferArchive, setPreferArchive] = useState(false);
  const [plotFailed, setPlotFailed] = useState<string | null>(null);
  const { range: selected, covered, clear } = selection;
  const range = selected ?? (preferArchive ? null : windowRange);
  const summaryOnly = selected && !covered;
  const selectedLive = range && !summaryOnly ? live : null;
  // The same interval can be reached from different days of the rolling feed.
  const observationDate = range ? dateToYmd(new Date(range.start)) : date;
  const bookmark = bookmarksByKey.get(
    makeRecordKey({ record_type: "telemetry", date: observationDate, instrument, range })
  );
  const observation = () =>
    bookmark ?? buildTelemetryBookmarkInput({
      date: observationDate, instrument, telemetry: data && range ? { ...data, live } : data, range, zone,
    });

  useEffect(() => {
    // Run after the drawer's capture handler and before the page closes this modal.
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (editing) setEditing(false);
      else if (!clear()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", cancel);
    return () => document.removeEventListener("keydown", cancel);
  }, [clear, editing, setEditing]);

  const showInteractive = hasLive && !preferArchive;
  // Reserve room for wrapped range actions so the centered chart stays put during a drag.
  const rangeBar = "mt-3 flex min-h-8 items-center gap-2 max-[880px]:min-h-[66px] max-sm:min-h-[74px]";
  const compactActions = "max-[375px]:[&>button]:!px-1 max-[375px]:[&>button]:!text-[11px]";
  const archiveUrl = plotImageSrc(instrument, date);
  const isPlotBroken = plotFailed === archiveUrl;

  const actions = (
    <>
      <button
        type="button"
        onClick={() => onToggleBookmark(observation())}
        aria-pressed={Boolean(bookmark)}
        disabled={Boolean(range && bookmark)}
        title={range && bookmark ? "在收藏与数据集中管理此时段" : undefined}
        className="sm-key disabled:!cursor-default disabled:!opacity-100"
      >
        <Star className={cn("hidden size-3.5 sm:block", bookmark && "fill-amber-400 text-amber-500")} aria-hidden="true" />
        {range ? (bookmark ? "已收藏时段" : "收藏时段") : (bookmark ? "已收藏" : "收藏光变")}
      </button>
      <button type="button" onClick={() => onOpenAnnotation(observation(), selectedLive)} className="sm-key">
        <PencilLine className="hidden size-3.5 sm:block" aria-hidden="true" />
        {range ? "批注时段" : "批注"}
        {bookmark && bookmark.annotations.length > 0 && (
          <span className="sm-dock-count">{bookmark.annotations.length}</span>
        )}
      </button>
      {range && onAskJinwu && (
        <button
          type="button"
          className="sm-key sm-key-primary"
          onClick={() => onAskJinwu(solarDraft(observation(), range, bookmark?.annotations, selectedLive, zone))}
        >
          <MessageSquareText className="hidden size-3.5 sm:block" aria-hidden="true" />
          询问 Agent
        </button>
      )}
    </>
  );

  return (
    <div
      className="sm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="空间天气光变曲线监测"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-modal !max-h-[min(calc(100dvh-32px),840px)] max-sm:!overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 max-sm:py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="size-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <h3 className="truncate text-sm font-bold text-foreground">
              {data?.label ?? "空间天气光变曲线"}
            </h3>
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {showInteractive ? `归档日 ${ymdToIso(date)}` : formatChineseDate(date)}
            </span>
          </div>
          <div className={cn(
            "ml-auto flex flex-wrap items-center gap-1.5",
            showInteractive && "max-md:basis-full max-md:justify-end",
            showInteractive && compactActions
          )}>
            {!range && (!showInteractive || live) && actions}
            <div className="sm-well sm-stepper-group">
              <button
                type="button"
                disabled={shiftYmd(date, -1) < MIN_SM_DATE}
                onClick={() => onDateChange(shiftYmd(date, -1))}
                className="sm-stepper-btn px-2"
                title="前一日"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDateChange(today)}
                className="sm-stepper-btn px-2"
              >
                今日
              </button>
              <button
                type="button"
                disabled={shiftYmd(date, 1) > today}
                onClick={() => onDateChange(shiftYmd(date, 1))}
                className="sm-stepper-btn px-2"
                title="后一日"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭窗口"
              className="sm-key px-2"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-4 py-2 [&_button]:!px-2 max-sm:[&_button]:!px-1.5 max-sm:[&_button]:!text-[11px]">
          <div className="flex flex-wrap items-center gap-2 max-sm:contents">
            {TELEMETRY_GROUPS.map((grp) => (
              <div key={grp.group} className="flex items-center gap-1">
                <span className="font-mono text-[10.5px] font-semibold text-muted-foreground">
                  {grp.group}
                </span>
                <div className="sm-well sm-segmented">
                  {grp.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-selected={instrument === item.id}
                      onClick={() => onChangeInstrument(item.id)}
                      className="sm-segmented-btn"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {hasLive && (
            <div className="sm-well sm-segmented" role="group" aria-label="曲线显示来源">
              <button
                type="button"
                aria-selected={!preferArchive}
                onClick={() => setPreferArchive(false)}
                className="sm-segmented-btn"
                aria-label="交互式实时曲线"
              >
                <span className="max-sm:hidden">交互式</span>实时曲线
              </button>
              <button
                type="button"
                aria-selected={preferArchive}
                onClick={() => {
                  reset();
                  setPreferArchive(true);
                }}
                className="sm-segmented-btn"
                aria-label="SolarMonitor 归档图"
              >
                <span className="max-sm:hidden">SolarMonitor</span>归档图
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 max-sm:overflow-visible">
          {isLoading ? (
            <p className="py-12 text-center text-xs text-muted-foreground">
              正在读取 {date} 空间天气光变数据…
            </p>
          ) : summaryOnly ? (
            <div className="sm-well space-y-2 p-4 text-xs">
              <p>当前实时曲线未覆盖所选时段，以下为收藏时的读数摘要。</p>
              <p className="whitespace-pre-line leading-6 text-muted-foreground">
                {String(bookmark?.metadata.summary ?? "暂无读数摘要")}
              </p>
            </div>
          ) : error ? (
            <p className="py-10 text-center text-xs text-red-600 dark:text-red-400">
              读取失败：{error instanceof Error ? error.message : "上游暂不可用"}
            </p>
          ) : showInteractive ? (
            <>
              {controls}
              {live && <InteractiveTelemetryChart data={live} zone={zone} selection={selection} />}
            </>
          ) : (
            <div className="sm-well flex flex-col items-center justify-center p-4">
              {!isPlotBroken ? (
                <img
                  src={archiveUrl}
                  alt={`${data?.label ?? instrument} ${date}`}
                  onError={() => setPlotFailed(archiveUrl)}
                  className="max-h-[460px] w-auto rounded-lg bg-white object-contain shadow-sm"
                />
              ) : (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">
                    SolarMonitor 在 {date} 未存档该通道的静态曲线图
                  </p>
                  <p className="mt-1">
                    {data?.is_recent
                      ? "您可以直接打开 NOAA SWPC / LASP 官方实时页面查看该通道。"
                      : "部分历史日期未归档 GOES 质子/电子或 SDO/EVE 曲线图，可尝试切换相近日期。"}
                  </p>
                </div>
              )}
              {data?.caption && (
                <p className="mt-2 text-[11px] text-muted-foreground">{data.caption}</p>
              )}
            </div>
          )}
          {range ? (
            <div
              role="group"
              aria-label={selected ? "已选时段" : "当前窗口"}
              className={cn(rangeBar, "flex-wrap justify-between")}
            >
              <div className="flex items-center gap-2 text-xs font-semibold tabular-nums text-sky-800 dark:text-sky-300">
                <Clock className="size-4 shrink-0" aria-hidden="true" />
                <span>{!selected && "窗口："}{formatTelemetryRange(range, zone)}</span>
                {selected && (
                  <button
                    type="button"
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={clear}
                    aria-label="取消选择"
                    title="取消选择 (Esc)"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className={cn("flex flex-wrap items-center gap-1.5 max-sm:[&>button]:!px-2", compactActions)}>
                {selected && covered && <button type="button" className="sm-key" onClick={zoom}>放大选区</button>}
                {actions}
              </div>
            </div>
          ) : showInteractive && live && (
            <div className={cn(rangeBar, "text-xs text-muted-foreground")}>
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              在曲线上横向拖动选择时段，可收藏、批注或询问 Agent
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-2.5 text-[11.5px] text-muted-foreground">
          <span>
            {summaryOnly
              ? "收藏时段 · NOAA SWPC 遥测摘要"
              : showInteractive
                ? "实时交互数据来自 NOAA SWPC JSON 接口"
                : "历史归档曲线来自 SolarMonitor.org 数据仓库"}
          </span>
          <div className="flex items-center gap-3">
            {data?.archive_source_url && (
              <a
                href={data.archive_source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-300"
              >
                原站归档图 <ExternalLink className="size-3" />
              </a>
            )}
            {data?.external_live_url && (
              <a
                href={data.external_live_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-300"
              >
                官方实时源 <ExternalLink className="size-3" />
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SwpcEventsModal({
  date,
  today,
  getEventBookmark,
  onDateChange,
  onSelectRegion,
  onToggleBookmark,
  onOpenAnnotation,
  onClose,
}: {
  date: string;
  today: string;
  getEventBookmark?: (event: SwpcEventRow) => { bookmarked: boolean; annotationCount: number } | undefined;
  onDateChange: (ymd: string) => void;
  onSelectRegion: (regionNumber: string) => void;
  onToggleBookmark?: (event: SwpcEventRow) => void;
  onOpenAnnotation?: (event: SwpcEventRow) => void;
  onClose: () => void;
}) {
  const { data, isLoading, error } = useSWR(
    `sm-events:${date}`,
    () => fetchSolarMonitorEvents(date),
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [rawView, setRawView] = useState(false);
  const [copied, setCopied] = useState(false);

  const eventTypes = useMemo(() => {
    const set = new Set((data?.events ?? []).map((e) => e.type));
    return ["ALL", ...Array.from(set)];
  }, [data?.events]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (data?.events ?? []).filter((row) => {
      if (typeFilter !== "ALL" && row.type !== typeFilter) return false;
      if (!q) return true;
      return (
        row.type.toLowerCase().includes(q) ||
        row.particulars.toLowerCase().includes(q) ||
        row.loc_frq.toLowerCase().includes(q) ||
        (row.region ?? "").includes(q) ||
        row.obs.toLowerCase().includes(q)
      );
    });
  }, [data?.events, filter, typeFilter]);

  const copyRaw = async () => {
    if (!data?.raw) return;
    try {
      await navigator.clipboard.writeText(data.raw);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="sm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="NOAA SWPC 当日太阳爆发事件表"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-modal">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="size-4 text-amber-500" aria-hidden="true" />
            <h3 className="truncate text-sm font-bold text-foreground">
              NOAA SWPC 太阳爆发事件表
            </h3>
            <span className="font-mono text-xs text-muted-foreground">
              {formatChineseDate(date)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="sm-well sm-stepper-group">
              <button
                type="button"
                disabled={shiftYmd(date, -1) < MIN_SM_DATE}
                onClick={() => onDateChange(shiftYmd(date, -1))}
                className="sm-stepper-btn px-2"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button type="button" onClick={() => onDateChange(today)} className="sm-stepper-btn px-2">
                今日
              </button>
              <button
                type="button"
                disabled={shiftYmd(date, 1) > today}
                onClick={() => onDateChange(shiftYmd(date, 1))}
                className="sm-stepper-btn px-2"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
            <button type="button" onClick={onClose} aria-label="关闭窗口" className="sm-key px-2">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="筛选级别、位置、活动区…"
                className="sm-input w-48 pl-8 pr-2.5"
              />
            </div>
            <div className="sm-well sm-segmented flex-wrap">
              {eventTypes.slice(0, 7).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-selected={typeFilter === t}
                  onClick={() => setTypeFilter(t)}
                  className="sm-segmented-btn px-2 text-[11px]"
                >
                  {t === "ALL" ? "全部" : `${t} ${SWPC_EVENT_TYPE_ZH[t] ? `· ${SWPC_EVENT_TYPE_ZH[t]}` : ""}`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-pressed={rawView}
              onClick={() => setRawView((v) => !v)}
              className="sm-key text-xs"
            >
              {rawView ? "结构化表格" : "原始报文"}
            </button>
            {data?.raw && (
              <button type="button" onClick={copyRaw} className="sm-key text-xs">
                {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                <span>{copied ? "已复制" : "复制报文"}</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <p className="py-10 text-center text-xs text-muted-foreground">正在读取 SWPC 事件报文…</p>
          ) : error ? (
            <p className="py-10 text-center text-xs text-red-600 dark:text-red-400">
              读取失败：{error instanceof Error ? error.message : "未知错误"}
            </p>
          ) : !data?.available ? (
            <p className="py-10 text-center text-xs text-muted-foreground">
              当日暂无 SWPC 事件报文归档（noaa_events_raw_{date}.txt）。
            </p>
          ) : rawView ? (
            <pre className="sm-well overflow-x-auto p-3.5 font-mono text-[11.5px] leading-5 text-foreground">
              {data.raw}
            </pre>
          ) : (
            <div className="sm-chassis sm-table-wrap">
              <div className="overflow-x-auto">
                <table className="sm-table">
                  <thead>
                    <tr>
                      <th>编号</th>
                      <th>开始 / 峰值 / 结束 (UT)</th>
                      <th>站台</th>
                      <th>类型</th>
                      <th>位置 / 频段</th>
                      <th>特征参数</th>
                      <th>活动区</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                          没有符合筛选条件的爆发事件。
                        </td>
                      </tr>
                    ) : (
                      filtered.map((ev, i) => {
                        const bm = getEventBookmark?.(ev);
                        const bookmarked = bm?.bookmarked ?? false;
                        const annotationCount = bm?.annotationCount ?? 0;
                        return (
                        <tr key={`${ev.event_id}-${ev.begin}-${i}`}>
                          <td className="font-mono text-xs">
                            {ev.event_id}
                            {ev.marker && <span className="ml-0.5 text-amber-600">{ev.marker}</span>}
                          </td>
                          <td className="font-mono text-xs">
                            {ev.begin} / <strong className="text-foreground">{ev.max}</strong> / {ev.end}
                          </td>
                          <td className="font-mono text-xs text-muted-foreground">{ev.obs}</td>
                          <td>
                            <span className="font-mono text-xs font-semibold">{ev.type}</span>
                            {SWPC_EVENT_TYPE_ZH[ev.type] && (
                              <span className="ml-1.5 text-[11px] text-muted-foreground">
                                {SWPC_EVENT_TYPE_ZH[ev.type]}
                              </span>
                            )}
                          </td>
                          <td className="font-mono text-xs">{ev.loc_frq || "—"}</td>
                          <td className="font-mono text-xs font-medium">{ev.particulars || "—"}</td>
                          <td>
                            {ev.region ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectRegion(ev.region as string);
                                  onClose();
                                }}
                                className="sm-ar-pill"
                              >
                                {ev.region}
                              </button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td>
                            <div className="flex items-center gap-1">
                              {onToggleBookmark && (
                                <button
                                  type="button"
                                  onClick={() => onToggleBookmark(ev)}
                                  aria-pressed={bookmarked}
                                  aria-label={bookmarked ? `取消收藏事件 ${ev.event_id}` : `收藏事件 ${ev.event_id}`}
                                  data-active={bookmarked ? "true" : undefined}
                                  title={bookmarked ? `取消收藏事件 #${ev.event_id}` : `收藏事件 #${ev.event_id}`}
                                  className="sm-icon-action"
                                >
                                  <Star
                                    className={cn("size-3", bookmarked && "fill-amber-400 text-amber-500")}
                                    aria-hidden="true"
                                  />
                                </button>
                              )}
                              {onOpenAnnotation && (
                                <button
                                  type="button"
                                  onClick={() => onOpenAnnotation(ev)}
                                  aria-label={`批注事件 ${ev.event_id}`}
                                  title={`批注事件 #${ev.event_id}`}
                                  className="sm-icon-action"
                                >
                                  <PencilLine className="size-3" aria-hidden="true" />
                                  {annotationCount > 0 && (
                                    <span className="font-mono text-[10px]">{annotationCount}</span>
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-2.5 text-[11.5px] text-muted-foreground">
          <span>{data?.created ? `报文生成时刻：${data.created}` : "NOAA SWPC Edited Events"}</span>
          {data?.source_url && (
            <a
              href={data.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-300"
            >
              查看原站文本 <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function LinkedBulletinText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 whitespace-pre-wrap font-mono text-xs leading-6 text-foreground">
      {lines.map((line, i) => {
        const parts: React.ReactNode[] = [];
        const re = /https?:\/\/[A-Za-z0-9._~:/?#@!$&;=%+,*()-]+/g;
        let last = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line)) !== null) {
          if (m.index > last) parts.push(line.slice(last, m.index));
          const safe = safeExternalUrl(m[0]);
          if (safe) {
            parts.push(
              <a
                key={`${i}-${m.index}`}
                href={safe}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-700 underline dark:text-sky-300"
              >
                {m[0]}
              </a>
            );
          } else {
            parts.push(m[0]);
          }
          last = m.index + m[0].length;
        }
        if (last < line.length) parts.push(line.slice(last));
        return <p key={i}>{parts.length ? parts : "\u00A0"}</p>;
      })}
    </div>
  );
}

export function MotdModal({
  date,
  today,
  motd,
  onDateChange,
  onClose,
}: {
  date: string;
  today: string;
  motd: string | null;
  onDateChange: (ymd: string) => void;
  onClose: () => void;
}) {
  const hasContent = Boolean(motd && motd.trim());
  return (
    <div
      className="sm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Max Millennium 每日观测简报"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-modal max-w-[700px]">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <MessageSquareText className="size-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-sm font-bold text-foreground">
              Max Millennium 每日简报（MM MotD）
            </h3>
            <span className="font-mono text-xs text-muted-foreground">{formatChineseDate(date)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="sm-well sm-stepper-group">
              <button
                type="button"
                disabled={shiftYmd(date, -1) < MIN_SM_DATE}
                onClick={() => onDateChange(shiftYmd(date, -1))}
                className="sm-stepper-btn px-2"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button type="button" onClick={() => onDateChange(today)} className="sm-stepper-btn px-2">
                今日
              </button>
              <button
                type="button"
                disabled={shiftYmd(date, 1) > today}
                onClick={() => onDateChange(shiftYmd(date, 1))}
                className="sm-stepper-btn px-2"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
            <button type="button" onClick={onClose} aria-label="关闭窗口" className="sm-key px-2">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {hasContent && motd ? (
            <div className="sm-well p-4">
              <LinkedBulletinText text={motd} />
            </div>
          ) : (
            <div className="sm-well py-10 text-center text-xs text-muted-foreground">
              <p className="font-medium text-foreground">
                {formatChineseDate(date)} 暂无 Max Millennium 每日简报（No Message of the Day）
              </p>
              <p className="mt-1.5">
                Max Millennium 协调观测中心（MMCO）通常在出现强耀斑活动区（如 Major Flare Watch，例 2024-05-10）时发布每日目标区观测通报。
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SolarHelpModal({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="sm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="太阳活动监测使用说明与专业术语"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-modal max-w-[740px]">
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-bold text-foreground">
              太阳活动监测 · 使用说明与太阳物理术语速查
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭窗口" className="sm-key px-2">
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs leading-6 text-muted-foreground">
          <section className="sm-well space-y-1.5 p-3.5">
            <h4 className="font-bold text-foreground">快捷键与交互技巧</h4>
            <ul className="grid gap-1 sm:grid-cols-2">
              <li><code className="font-mono font-semibold text-foreground">,</code>：向前切换 1 天</li>
              <li><code className="font-mono font-semibold text-foreground">.</code>：向后切换 1 天</li>
              <li><code className="font-mono font-semibold text-foreground">Z</code>：在全日面 / 特写页切换光学放大镜</li>
              <li><code className="font-mono font-semibold text-foreground">Esc</code>：关闭当前弹窗</li>
            </ul>
            <p className="pt-1">
              顶部「自转周（±27 天）」对应一个太阳卡林顿会合自转周期，便于追踪长寿命活动区与重现性冕洞的跨周演化。
            </p>
          </section>

          <section className="space-y-1.5">
            <h4 className="font-bold text-foreground">Hale（威尔逊山）磁场分类</h4>
            <p>
              <strong className="text-emerald-600 dark:text-emerald-400">α（Alpha）</strong>：单极黑子群，耀斑活动通常较弱；
              <strong className="ml-2 text-sky-600 dark:text-sky-400">β（Beta）</strong>：明显正负极分离的双极黑子群；
              <strong className="ml-2 text-amber-600 dark:text-amber-400">βγ（Beta-Gamma）</strong>：双极分布复杂，难以划出单一磁中性线；
              <strong className="ml-2 text-red-600 dark:text-red-400">βγδ（Beta-Gamma-Delta）</strong>：同一半影内存在异极本影（δ 结构），磁剪切极强，是 M/X 级大耀斑的主要产区。
            </p>
          </section>

          <section className="space-y-1.5">
            <h4 className="font-bold text-foreground">McIntosh 黑子群分类（Z-p-c）与面积单位</h4>
            <p>
              首位字母 <code className="font-mono text-foreground">Z</code> 表示改进型 Zurich 演化类别（A–H）；次位{" "}
              <code className="font-mono text-foreground">p</code> 表示最大黑子半影形态（x/r/s/a/h/k）；末位{" "}
              <code className="font-mono text-foreground">c</code> 表示群内黑子分布致密程度（x/o/i/c）。
              黑子面积单位 <code className="font-mono text-foreground">μHem</code> 为百万分之一太阳可见半球面积（1 μHem ≈ 3.04×10⁶ km²）。
            </p>
          </section>

          <section className="space-y-1.5">
            <h4 className="font-bold text-foreground">数据来源与学术致谢</h4>
            <p>
              本页面功能完整对接国际太阳物理通用监测站{" "}
              <a
                href="https://solarmonitor.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-sky-700 underline dark:text-sky-300"
              >
                SolarMonitor.org
              </a>
              （由诺森比亚大学、都柏林圣三一学院与都柏林高等研究院联合维护），整合 NASA SDO（HMI/AIA/EVE）、SOHO、PROBA2/SWAP、Hinode/XRT、GONG+、STEREO 与 NOAA SWPC 空间天气业务数据。
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <a
                href="https://solarmonitor.org/generated/rss.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
              >
                SolarMonitor RSS 订阅 <ExternalLink className="size-3" />
              </a>
              <a
                href="https://solarmonitor.org/about.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
              >
                关于 SolarMonitor <ExternalLink className="size-3" />
              </a>
              <a
                href="https://solarmonitor.org/news.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
              >
                站点更新日志 <ExternalLink className="size-3" />
              </a>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
