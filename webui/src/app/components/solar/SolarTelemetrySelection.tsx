"use client";

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import type { TelemetryRange } from "@/lib/solarCollections";
import type { TelemetrySeries } from "@/lib/solarMonitor";

export function useTelemetrySelection(
  series: TelemetrySeries[] | undefined,
  domain: TelemetryRange | null,
  initial: TelemetryRange | null
) {
  const [range, setRange] = useState(initial);
  const drag = useRef<{
    id: number;
    clientX: number;
    clientY: number;
    timeAt: (clientX: number) => number;
    time: number;
    times: number[];
    index: number;
    lastIndex?: number;
  } | null>(null);

  // Channels can have different sample times, especially on dual-axis charts.
  const times = useMemo(() => {
    const all = new Set<number>();
    for (const channel of series ?? []) {
      for (const [time] of channel.points) all.add(time);
    }
    return [...all].sort((a, b) => a - b);
  }, [series]);
  const covered =
    range &&
    times.length > 1 &&
    domain &&
    domain.start <= range.start &&
    range.end <= domain.end;

  const selected = Boolean(range);
  const blocksHover = () => selected || drag.current !== null;
  const clear = useCallback(() => {
    if (!drag.current && !selected) return false;
    drag.current = null;
    setRange(null);
    return true;
  }, [selected]);

  function nearestIndex(time: number) {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (times[mid] < time) lo = mid + 1;
      else hi = mid;
    }
    return lo && time - times[lo - 1] <= times[lo] - time ? lo - 1 : lo;
  }

  function nearest(time: number) {
    return times[nearestIndex(time)];
  }

  function update(ev: PointerEvent<SVGRectElement>) {
    const anchor = drag.current;
    if (!anchor || anchor.id !== ev.pointerId || anchor.times !== times) return;
    const distance = Math.abs(ev.clientX - anchor.clientX);
    // A tap, vertical scroll or jitter at release must not erase the last valid range.
    if (distance < 2) return;
    if (
      ev.pointerType === "touch" &&
      anchor.lastIndex === undefined &&
      (distance < 5 || distance < Math.abs(ev.clientY - anchor.clientY))
    ) {
      return;
    }

    const time = anchor.timeAt(ev.clientX);
    let index = nearestIndex(time);
    if (index === anchor.index) {
      // Both ends can snap to one sparse sample. Use the interval under the
      // pointer even when dragging back toward that sample.
      if (distance < 5 || time === anchor.time) return;
      index += Math.sign(time - times[index] || anchor.time - times[index]);
    }
    if (index < 0 || index >= times.length || index === anchor.lastIndex) return;
    anchor.lastIndex = index;
    setRange({
      start: times[Math.min(anchor.index, index)],
      end: times[Math.max(anchor.index, index)],
    });
  }

  function finishDrag(ev: PointerEvent<SVGRectElement>) {
    if (drag.current?.id === ev.pointerId) drag.current = null;
  }

  const events = {
    onPointerDown(ev: PointerEvent<SVGRectElement>) {
      if (!ev.isPrimary || ev.button !== 0 || drag.current) return;
      // Keep the same time scale even if the range toolbar changes the layout.
      const { left, width } = ev.currentTarget.getBoundingClientRect();
      if (!width || !domain || times.length < 2) return;
      const { start, end } = domain;
      const timeAt = (clientX: number) => {
        const fraction = Math.max(0, Math.min(1, (clientX - left) / width));
        return start + fraction * (end - start);
      };
      const time = timeAt(ev.clientX);
      ev.preventDefault();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      drag.current = {
        id: ev.pointerId,
        clientX: ev.clientX,
        clientY: ev.clientY,
        timeAt,
        time,
        times,
        index: nearestIndex(time),
      };
    },
    onPointerMove: update,
    onPointerUp(ev: PointerEvent<SVGRectElement>) {
      update(ev);
      finishDrag(ev);
    },
    onPointerCancel: finishDrag,
    onLostPointerCapture: finishDrag,
  };

  function renderBrush({
    left,
    right,
    top,
    bottom,
    x,
    clearHover,
  }: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    x: (time: number) => number;
    clearHover: () => void;
  }) {
    return (
      <g className="text-sky-600 dark:text-sky-400">
        {range && covered && (
          <g pointerEvents="none">
            <rect
              x={x(range.start)}
              y={top}
              width={x(range.end) - x(range.start)}
              height={bottom - top}
              fill="currentColor"
              fillOpacity="0.13"
            />
            {[range.start, range.end].map((time) => (
              <g
                key={time}
                transform={`translate(${x(time)},0)`}
              >
                <line
                  y1={top}
                  y2={bottom}
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <circle
                  cy={top}
                  r="3.5"
                  fill="currentColor"
                />
                <circle
                  cy={bottom}
                  r="3.5"
                  fill="currentColor"
                />
              </g>
            ))}
          </g>
        )}
        {/* Start a drag anywhere along the time axis, including its tick labels. */}
        <rect
          x={left}
          y={0}
          width={right - left}
          height="100%"
          fill="transparent"
          className="cursor-crosshair touch-pan-y"
          onPointerDownCapture={clearHover}
          {...events}
        />
      </g>
    );
  }
  return { range, covered, clear, blocksHover, renderBrush, nearest, domain };
}
