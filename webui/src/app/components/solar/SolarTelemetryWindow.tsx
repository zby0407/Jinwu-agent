"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import {
  formatTelemetryRange,
  type TelemetryRange,
} from "@/lib/solarCollections";
import {
  fetchSolarMonitorTelemetry,
  type SolarTelemetryResponse,
  type SolarTimeZone,
  type TelemetryInstrument,
} from "@/lib/solarMonitor";
import { useTelemetrySelection } from "./SolarTelemetrySelection";

type Live = NonNullable<SolarTelemetryResponse["live"]>;
const HOUR = 3_600_000;
const SWR_OPTIONS = { revalidateOnFocus: false, shouldRetryOnError: false };

// SWPC channels are sorted, but they do not always begin and end together.
function extent(live?: Live | null): TelemetryRange | null {
  let start = Infinity;
  let end = -Infinity;
  for (const { points } of live?.series ?? []) {
    if (!points.length) continue;
    start = Math.min(start, points[0][0]);
    end = Math.max(end, points[points.length - 1][0]);
  }
  return start < end ? { start, end } : null;
}

function includes(bounds: TelemetryRange | null, range: TelemetryRange) {
  return bounds && bounds.start <= range.start && range.end <= bounds.end;
}

function slice(live: Live, range: TelemetryRange) {
  const series = live.series.map((s) => ({
    ...s,
    points: s.points.filter(([t]) => range.start <= t && t <= range.end),
  }));
  for (const channel of series) {
    if (channel.axis === "secondary") continue;
    let count = 0;
    for (const [, value] of channel.points) {
      if (value !== null && ++count === 2) return { ...live, series };
    }
  }
  return null;
}

export function useTelemetryWindow(
  instrument: TelemetryInstrument,
  date: string,
  today: string,
  zone: SolarTimeZone,
  initialRange: TelemetryRange | null
) {
  const base = useSWR(
    `sm-telemetry:${instrument}:${date}`,
    () => fetchSolarMonitorTelemetry(instrument, date),
    SWR_OPTIONS
  );
  const normal = extent(base.data?.live);
  const goes = instrument.startsWith("goes-");
  const defaultHours = goes ? (instrument === "goes-xray" ? 24 : 72) : 0;
  const [view, setView] = useState<number | TelemetryRange>();
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");

  // A saved observation can still be in the rolling feed after its page became an archive.
  const archived = Boolean(initialRange && !base.isLoading && !normal);
  const restore =
    view === undefined &&
    initialRange &&
    !base.isLoading &&
    !includes(normal, initialRange);
  const active = view ?? (restore && goes ? 168 : defaultHours);
  const expanded =
    goes &&
    (typeof active === "number"
      ? active > defaultHours
      : !includes(normal, active));
  const needsFeed = expanded || (goes && editing) || archived;
  const extra = useSWR(
    needsFeed
      ? `sm-telemetry:${instrument}:${today}:${goes ? "7d" : "live"}`
      : null,
    () =>
      fetchSolarMonitorTelemetry(instrument, today, goes ? "7d" : undefined),
    SWR_OPTIONS
  );
  const extraExtent = extent(extra.data?.live);
  const available = extraExtent ?? normal;
  const useExtra = Boolean(extraExtent && (expanded || archived));
  const source = useExtra ? extra.data?.live : base.data?.live;
  const bounds = useExtra ? extraExtent : normal;
  const pending = Boolean(needsFeed && extra.isLoading);
  const unavailable = goes && needsFeed && !pending && !extraExtent;
  // Frame a short bookmark with neighbouring data, rather than a hairline on a week-long plot.
  let preset = expanded && unavailable ? defaultHours : active;
  if (
    view === undefined &&
    initialRange &&
    bounds &&
    includes(bounds, initialRange)
  ) {
    const padding = initialRange.end - initialRange.start;
    preset = {
      start: Math.max(bounds.start, initialRange.start - padding),
      end: Math.min(bounds.end, initialRange.end + padding),
    };
  }
  const domain =
    typeof preset === "object"
      ? preset
      : bounds && {
          start: preset
            ? Math.max(bounds.start, bounds.end - preset * HOUR)
            : bounds.start,
          end: bounds.end,
        };
  const start = domain?.start;
  const end = domain?.end;
  const live = useMemo(() => {
    if (
      !source ||
      start === undefined ||
      end === undefined ||
      (expanded && pending)
    )
      return null;
    return slice(source, { start, end });
  }, [source, start, end, expanded, pending]);
  const selection = useTelemetrySelection(live?.series, domain, initialRange);
  const change = (next: number | TelemetryRange) => {
    selection.clear();
    setEditing(false);
    setMessage("");
    setView(next);
  };

  const offset = zone === "UTC" ? 0 : 8 * HOUR;
  const local = (time: number) =>
    new Date(time + offset).toISOString().slice(0, 16);
  const draft = selection.range ?? domain;
  const controls = available && draft && (
    <div className="mb-3 space-y-2 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="sm-well sm-segmented flex-wrap max-sm:[&>button]:!px-2"
          role="group"
          aria-label="时间窗口"
        >
          {(goes ? [1, 6, 24, 72, 168] : [1, 6, 24, 72, 168, 0]).map(
            (hours) => (
              <button
                key={hours}
                type="button"
                className="sm-segmented-btn"
                aria-selected={preset === hours}
                onClick={() => change(hours)}
              >
                {!hours
                  ? "全部"
                  : hours < 24
                  ? `${hours} 小时`
                  : `${hours / 24} 天`}
              </button>
            )
          )}
          <button
            type="button"
            className="sm-segmented-btn"
            aria-expanded={editing}
            aria-selected={typeof preset === "object"}
            onClick={() => {
              setMessage("");
              setEditing(!editing);
            }}
          >
            自定义
          </button>
        </div>
        {preset !== defaultHours && (
          <button
            type="button"
            className="sm-key"
            onClick={() => change(defaultHours)}
          >
            恢复默认
          </button>
        )}
      </div>
      {editing && (
        <form
          className="space-y-2"
          noValidate
          onChange={() => setMessage("")}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const start = Date.parse(`${form.get("start")}Z`) - offset;
            const end = Date.parse(`${form.get("end")}Z`) - offset;
            if (!Number.isFinite(start) || !Number.isFinite(end))
              return setMessage("请填写完整的起止时间。");
            if (start >= end) return setMessage("结束时间须晚于开始时间。");
            if (!includes(available, { start, end }))
              return setMessage("起止时间超出可用范围。");
            const feed = includes(normal, { start, end })
              ? base.data?.live
              : extra.data?.live;
            if (!feed || !slice(feed, { start, end }))
              return setMessage("有效采样点不足，请扩大时间窗口。");
            change({ start, end });
          }}
        >
          <div className="flex flex-wrap items-center gap-2 max-sm:grid">
            {(["start", "end"] as const).map((key) => (
              <label
                key={key}
                className="flex items-center gap-1.5"
              >
                {key === "start" ? "开始" : "结束"}
                <input
                  type="datetime-local"
                  name={key}
                  className="sm-input min-w-0 px-2 max-sm:flex-1"
                  required
                  min={local(available.start)}
                  max={local(available.end)}
                  defaultValue={local(draft[key])}
                />
              </label>
            ))}
            <div className="flex gap-2 max-sm:justify-end">
              <button
                type="submit"
                className="sm-key sm-key-primary"
                disabled={pending}
              >
                应用窗口
              </button>
              <button
                type="button"
                className="sm-key"
                onClick={() => setEditing(false)}
              >
                取消
              </button>
            </div>
          </div>
          <p className="text-balance tabular-nums [word-break:keep-all]">
            可用范围：{formatTelemetryRange(available, zone)}
          </p>
          {message && (
            <p
              role="alert"
              className="text-red-600 dark:text-red-400"
            >
              {message}
            </p>
          )}
        </form>
      )}
      {pending && (
        <p
          role="status"
          className={expanded ? "py-28 text-center" : undefined}
        >
          正在读取近 7 天的遥测数据…
        </p>
      )}
      {unavailable && (
        <p role="status">
          暂时无法读取 7 天数据，仍可查看默认范围。
          <button
            type="button"
            className="underline"
            onClick={() => void extra.mutate()}
          >
            重试
          </button>
        </p>
      )}
      {!live && !pending && (
        <p role="status">有效采样点不足，请扩大时间窗口。</p>
      )}
    </div>
  );
  return {
    data: base.data,
    error: base.error,
    isLoading: base.isLoading || (restore && pending),
    live,
    selection,
    controls,
    hasLive: Boolean(bounds),
    windowRange: live && preset !== defaultHours ? domain : null,
    reset: () => change(defaultHours),
    zoom: () => {
      if (selection.range) change(selection.range);
    },
    editing,
    setEditing,
  };
}
