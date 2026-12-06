"use client";

import { useEffect, useState } from "react";
import { LoaderCircle as Loader2, TriangleAlert as AlertTriangle } from "@/components/kubai-icons";
import { useRealtimeActivity } from "@/providers/RealtimeActivityProvider";
import {
  choosePrimaryProgress,
  formatElapsedMs,
  progressElapsedNow,
  progressHeartbeatAgeMs,
  runProgressLabel,
} from "@/lib/runProgress.js";

const heartbeatStaleMs = 35_000;

export function RunProgressOverlay() {
  const { state } = useRealtimeActivity();
  const { isLoading, runProgress } = state;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isLoading) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  if (!isLoading) return null;
  const primary = choosePrimaryProgress(runProgress);

  if (!primary) {
    return (
      <div
      className="pointer-events-none flex justify-center px-4 pt-2"
      role="status"
      aria-live="polite"
    >
        <div className="flex items-center gap-2 rounded-full border border-border/70 bg-background/80 px-3 py-1.5 text-xs text-muted-foreground shadow-lg backdrop-blur-xl">
          <Loader2 className="size-3.5 animate-spin text-primary" />
          <span>运行中，正在建立进度流…</span>
        </div>
      </div>
    );
  }

  const elapsed = progressElapsedNow(primary, now);
  const heartbeatAge = progressHeartbeatAgeMs(primary, now);
  const stale = heartbeatAge > heartbeatStaleMs;
  const extraCount = Math.max(0, runProgress.length - 1);

  return (
    <div
    className="pointer-events-none flex justify-center px-4 pt-2"
    role="status"
    aria-live="polite"
  >
      <div
        className={`flex max-w-[min(42rem,calc(100vw-4rem))] items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg backdrop-blur-xl ${
          stale
            ? "border-amber-300/80 bg-amber-50/90 text-amber-950"
            : "border-border/70 bg-background/85 text-foreground"
        }`}
      >
        {stale ? (
          <AlertTriangle className="size-3.5 shrink-0 text-amber-600" />
        ) : (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        )}
        <span className="truncate font-medium">{runProgressLabel(primary)}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          已运行 {formatElapsedMs(elapsed)}
        </span>
        {extraCount > 0 && (
          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            +{extraCount}
          </span>
        )}
        {stale && (
          <span className="shrink-0 text-amber-700">
            心跳暂停 {formatElapsedMs(heartbeatAge)}
          </span>
        )}
      </div>
    </div>
  );
}
