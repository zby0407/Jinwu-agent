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
  const drag = useRef<{ id: number; clientX: number; time: number } | null>(
    null
  );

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

  function nearest(time: number) {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (times[mid] < time) lo = mid + 1;
      else hi = mid;
    }
    return lo && time - times[lo - 1] <= times[lo] - time
      ? times[lo - 1]
      : times[lo];
  }

  function sampleAt(ev: PointerEvent<SVGRectElement>) {
    const rect = ev.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (ev.clientX - rect.left) / rect.width)
    );
    const { start, end } = domain!;
    return nearest(start + fraction * (end - start));
  }

  function update(ev: PointerEvent<SVGRectElement>) {
    const anchor = drag.current;
    if (!anchor || anchor.id !== ev.pointerId) return;
    const time = sampleAt(ev);
    if (Math.abs(ev.clientX - anchor.clientX) < 4 || anchor.time === time) {
      setRange(null);
      return;
    }
    setRange({
      start: Math.min(anchor.time, time),
      end: Math.max(anchor.time, time),
    });
  }

  function cancelDrag(ev: PointerEvent<SVGRectElement>) {
    if (drag.current?.id === ev.pointerId) clear();
  }

  const events = {
    onPointerDown(ev: PointerEvent<SVGRectElement>) {
      if (!ev.isPrimary || ev.button !== 0 || drag.current) return;
      ev.preventDefault();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      drag.current = {
        id: ev.pointerId,
        clientX: ev.clientX,
        time: sampleAt(ev),
      };
    },
    onPointerMove: update,
    onPointerUp(ev: PointerEvent<SVGRectElement>) {
      if (drag.current?.id !== ev.pointerId) return;
      update(ev);
      drag.current = null;
    },
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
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
        <rect
          x={left}
          y={top}
          width={right - left}
          height={bottom - top}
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
