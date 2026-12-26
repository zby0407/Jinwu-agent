"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  CircleStop,
  Clock,
  Copy,
  GripVertical,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  SquareTerminal,
} from "@/components/kubai-icons";
import {
  OPEN_BG_COMMAND_FLOAT_EVENT,
  extractCodexBackgroundCommands,
  extractLangGraphBackgroundCommands,
  fetchBackgroundProcessSnapshot,
  formatElapsedSeconds,
  mergeBackgroundCommands,
  stopBackgroundProcess,
  type BackgroundCommandItem,
  type BackgroundCommandSource,
  type OpenBgCommandFloatDetail,
} from "@/lib/backgroundCommands";
import { copyText } from "@/lib/clipboard";
import { getConfig } from "@/lib/config";
import { cn } from "@/lib/utils";

export interface BackgroundCommandFloatProps {
  codexItems?: unknown[];
  messages?: unknown[];
  threadId: string;
  activeTurnId: string | null;
}

const SOURCE_LABELS: Record<BackgroundCommandSource, string> = {
  os_process: "独立进程",
  codex_live: "执行中",
  codex_detached: "后台终端",
  tool_call: "后台任务",
};

function liveElapsedSeconds(
  item: BackgroundCommandItem,
  nowMs: number
): number | undefined {
  if (item.startedAtMs !== undefined) {
    return Math.max(0, Math.floor((nowMs - item.startedAtMs) / 1000));
  }
  return item.elapsedSeconds;
}

export function BackgroundCommandFloat({
  codexItems = [],
  messages = [],
  threadId,
  activeTurnId,
}: BackgroundCommandFloatProps) {
  const [osProcesses, setOsProcesses] = useState<BackgroundCommandItem[]>([]);
  const [pidAlive, setPidAlive] = useState<Record<string, boolean>>({});
  const [stoppedLocalIds, setStoppedLocalIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [stoppingIds, setStoppingIds] = useState<Set<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const outputRef = useRef<HTMLPreElement | null>(null);
  const autoScrollRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollRef = useRef<AbortController | null>(null);
  const pendingOpenRef = useRef<OpenBgCommandFloatDetail | null>(null);

  const traceCommands = useMemo(() => {
    const codex = extractCodexBackgroundCommands(codexItems, { threadId, activeTurnId });
    const lg = extractLangGraphBackgroundCommands(messages, { threadId });
    return [...codex, ...lg];
  }, [codexItems, messages, threadId, activeTurnId]);

  // Only a change of PIDs, not each output delta, needs a new liveness check.
  const tracePids = traceCommands
    .filter((item) => item.status === "running" && item.source !== "codex_live" && item.pid)
    .map((item) => item.pid)
    .reverse()
    .join(",");
  const commands = useMemo(
    () => mergeBackgroundCommands(osProcesses, traceCommands, pidAlive)
      .filter((item) => !stoppedLocalIds.has(item.id)),
    [osProcesses, traceCommands, pidAlive, stoppedLocalIds]
  );
  const runningCount = commands.length;
  const hasRunning = runningCount > 0;
  const minimized = selectedId === null;
  const selected = commands.find((item) => item.id === selectedId) ?? commands[0];

  useEffect(() => {
    if (selectedId && selectedId !== selected?.id) {
      setSelectedId(selected?.id ?? null);
      autoScrollRef.current = true;
    }
    if (minimized) setOffset({ x: 0, y: 0 });
  }, [minimized, selectedId, selected?.id]);

  const selectCommand = useCallback((id: string | null) => {
    pendingOpenRef.current = null;
    autoScrollRef.current = true;
    setSelectedId(id);
  }, []);

  useEffect(() => {
    const open = (detail: OpenBgCommandFloatDetail) => {
      const matches = (item: BackgroundCommandItem) =>
        (detail.id && item.id === detail.id) ||
        (detail.traceId && item.traceId === detail.traceId) ||
        (detail.pid !== undefined && item.pid === detail.pid) ||
        (!detail.traceId && detail.pid === undefined && detail.command?.trim() === item.command.trim());
      const match = commands.find(matches);
      if (match) return selectCommand(match.id);

      // A trace can be clickable before the first PID check comes back.
      const trace = traceCommands.find(matches);
      pendingOpenRef.current =
        trace?.status === "running" && trace.pid !== undefined && pidAlive[trace.pid] === undefined
          ? detail
          : null;
    };
    if (pendingOpenRef.current) open(pendingOpenRef.current);
    const onOpen = (event: Event) => open((event as CustomEvent<OpenBgCommandFloatDetail>).detail ?? {});
    window.addEventListener(OPEN_BG_COMMAND_FLOAT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BG_COMMAND_FLOAT_EVENT, onOpen);
  }, [commands, traceCommands, pidAlive, selectCommand]);

  useEffect(() => {
    if (!hasRunning) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);

  const pollOnce = useCallback(async () => {
    const config = getConfig();
    if (!config || document.hidden) return;
    pollRef.current?.abort();
    const controller = new AbortController();
    pollRef.current = controller;
    try {
      const snapshot = await fetchBackgroundProcessSnapshot(config, {
        threadId,
        tailBytes: 6000,
        checkPids: tracePids ? tracePids.split(",").map(Number) : [],
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setOsProcesses(snapshot.processes.filter((item) => !item.threadId || item.threadId === threadId));
      setPidAlive(snapshot.pidAlive);
    } catch {
      // A failed request is not evidence that a command exited.
    } finally {
      if (pollRef.current === controller) pollRef.current = null;
    }
  }, [threadId, tracePids]);

  useEffect(() => {
    void pollOnce();
    document.addEventListener("visibilitychange", pollOnce);
    return () => {
      document.removeEventListener("visibilitychange", pollOnce);
      pollRef.current?.abort();
    };
  }, [activeTurnId, pollOnce]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!pollRef.current) void pollOnce();
    }, activeTurnId || hasRunning ? 2500 : 15000);
    return () => clearInterval(timer);
  }, [activeTurnId, hasRunning, pollOnce]);

  // Keep terminal scrolled to bottom when new output streams in, unless user scrolled up.
  useEffect(() => {
    const el = outputRef.current;
    if (!el || !autoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [selected?.id, selected?.outputTail, minimized]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleOutputScroll = useCallback(() => {
    const el = outputRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollRef.current = distanceFromBottom <= 40;
  }, []);

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await pollOnce();
    } finally {
      setRefreshing(false);
    }
  }, [pollOnce]);

  const handleCopy = useCallback(async (key: string, text: string, successToast?: string) => {
    const ok = await copyText(text);
    if (!ok) {
      toast.error("复制失败");
      return;
    }
    setCopiedKey(key);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
    if (successToast) {
      toast.success(successToast);
    }
  }, []);

  const handleStopProcess = useCallback(
    async (item: BackgroundCommandItem) => {
      if (item.source !== "os_process") return;
      const config = getConfig();
      if (!config) {
        toast.error("未找到后端配置");
        return;
      }
      setStoppingIds((prev) => new Set(prev).add(item.id));
      try {
        const { process: updated } = await stopBackgroundProcess(config, item.id);
        if (updated) {
          pollRef.current?.abort();
          setOsProcesses((prev) =>
            prev.map((entry) => (entry.id === updated.id ? updated : entry))
          );
        } else {
          await pollOnce();
        }
        toast.success(`已停止后台进程：${item.name}`);
      } catch (error) {
        toast.error(
          `停止失败：${error instanceof Error ? error.message : String(error)}`
        );
      } finally {
        setStoppingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    },
    [pollOnce]
  );

  const handleMarkDetachedStopped = useCallback((itemId: string) => {
    setStoppedLocalIds((prev) => {
      const next = new Set(prev);
      next.add(itemId);
      return next;
    });
  }, []);

  const handleHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest("button")) return;
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: offset.x,
        originY: offset.y,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [offset]
  );

  const handleHeaderPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      const maxX = Math.max(0, (typeof window !== "undefined" ? window.innerWidth : 1200) - 240);
      const maxY = Math.max(0, (typeof window !== "undefined" ? window.innerHeight : 800) - 180);
      setOffset({
        x: Math.min(24, Math.max(-maxX, state.originX + dx)),
        y: Math.min(0, Math.max(-maxY, state.originY + dy)),
      });
    },
    []
  );

  const handleHeaderPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const state = dragRef.current;
      if (state && state.pointerId === event.pointerId) {
        dragRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }
    },
    []
  );

  if (!selected) return null;

  const selectedElapsed = liveElapsedSeconds(selected, nowMs);
  const isStoppingSelected = stoppingIds.has(selected.id);
  const runningIcon = (
    <>
      <span className="relative flex size-2 shrink-0" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      <SquareTerminal className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
    </>
  );

  if (minimized) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-full z-30 mb-2.5 flex justify-center px-2 [container-type:inline-size] sm:px-3">
        <button
          type="button"
          onClick={() => selectCommand(selected.id)}
          aria-label="展开后台命令浮窗"
          aria-expanded={false}
          data-testid="bg-command-float-pill"
          className="pointer-events-auto inline-flex min-w-0 max-w-[min(360px,calc(100vw-2rem))] items-center gap-2 rounded-full border border-emerald-500/35 bg-background/95 px-3.5 py-2 text-xs shadow-lg backdrop-blur-md transition-colors hover:border-emerald-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@container(max-width:260px)]:gap-1 [@container(max-width:260px)]:px-2"
        >
          {runningIcon}
          <span className="shrink-0 font-medium text-foreground">
            后台运行中 · {runningCount}
          </span>
          <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground [@container(max-width:260px)]:hidden">
            {selected.name}
          </span>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
            {formatElapsedSeconds(selectedElapsed)}
          </span>
          <Maximize2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-full z-30 mb-2.5 flex justify-center px-2 [container-type:inline-size] sm:px-3"
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
    >
      <section
        aria-label="后台运行命令"
        data-testid="bg-command-float-panel"
        className="pointer-events-auto flex max-h-[min(420px,55vh)] w-[min(430px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border/85 bg-background/95 shadow-2xl backdrop-blur-md"
      >
        {/* Header (drag handle) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
          onDoubleClick={() => setOffset({ x: 0, y: 0 })}
          title="拖动可移动窗口，双击重置位置"
          className="flex cursor-grab select-none items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-2 active:cursor-grabbing"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <GripVertical className="size-3.5 shrink-0 text-muted-foreground/60 [@container(max-width:260px)]:hidden" aria-hidden="true" />
            {runningIcon}
            <span className="truncate text-xs font-semibold text-foreground">
              后台<span className="[@container(max-width:260px)]:hidden">运行命令</span>
            </span>
            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-700 dark:text-emerald-300">
              {runningCount} 运行中
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              aria-label="刷新后台命令状态"
              title="刷新输出"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RefreshCw
                className={cn("size-3.5", refreshing && "animate-spin")}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={() => selectCommand(null)}
              aria-label="最小化浮窗"
              aria-expanded={true}
              title="收起为浮标"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Minimize2 className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Multi-command switcher */}
        {commands.length > 1 && (
          <div className="flex gap-1 overflow-x-auto border-b border-border/60 bg-muted/20 px-2.5 py-1.5">
            {commands.map((item) => {
              const active = item.id === selected.id;
              const elapsed = liveElapsedSeconds(item, nowMs);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectCommand(item.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors",
                    active
                      ? "border-border bg-background font-medium text-foreground shadow-sm"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  )}
                >
                  <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                  <span className="max-w-[120px] truncate">{item.name}</span>
                  <span className="font-mono text-[10px] tabular-nums opacity-75">
                    {formatElapsedSeconds(elapsed)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Selected command detail */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
          {/* Title + status + elapsed */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-foreground" title={selected.name}>
                {selected.name}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-emerald-700 dark:text-emerald-300">
                  <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  运行中
                </span>
                <span className="rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
                  {SOURCE_LABELS[selected.source]}
                </span>
                {selected.pid !== undefined && (
                  <span className="rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                    PID {selected.pid}
                  </span>
                )}
              </div>
            </div>
            <div className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-2 py-1 font-mono text-[11px] tabular-nums text-muted-foreground">
              <Clock className="size-3" aria-hidden="true" />
              <span>{formatElapsedSeconds(selectedElapsed)}</span>
            </div>
          </div>

          {/* Optional cwd / log path chips */}
          {(selected.cwd || selected.logPath) && (
            <div className="flex flex-wrap gap-1.5 text-[10.5px] text-muted-foreground">
              {selected.cwd && (
                <span
                  className="max-w-full truncate rounded border border-border/60 bg-muted/35 px-1.5 py-0.5 font-mono"
                  title={selected.cwd}
                >
                  cwd: {selected.cwd}
                </span>
              )}
              {selected.logPath && (
                <span
                  className="max-w-full truncate rounded border border-border/60 bg-muted/35 px-1.5 py-0.5 font-mono"
                  title={selected.logPath}
                >
                  log: {selected.logPath}
                </span>
              )}
            </div>
          )}

          {/* Command bar */}
          <div className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/45 px-2.5 py-1.5">
            <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-4 text-foreground line-clamp-2" title={selected.command}>
              $ {selected.command}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy(`cmd:${selected.id}`, selected.command)}
              aria-label="复制命令"
              title="复制命令"
              className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {copiedKey === `cmd:${selected.id}` ? (
                <Check className="size-3 text-emerald-500" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Live terminal output tail */}
          <pre
            ref={outputRef}
            onScroll={handleOutputScroll}
            className="max-h-52 min-h-[72px] overflow-auto whitespace-pre-wrap break-all rounded-xl border border-zinc-800/80 bg-[#0d1117] p-2.5 font-mono text-[11.5px] leading-5 text-[#e6edf3]"
          >
            {selected.outputTail ? (
              selected.outputTail
            ) : (
              <span className="text-zinc-500">等待命令输出…</span>
            )}
          </pre>

          {/* Actions footer */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="truncate text-[10.5px] text-muted-foreground">
              {selected.source === "os_process"
                ? "正在实时追踪日志输出"
                : selected.source === "codex_detached"
                  ? "命令已转入后台运行"
                  : "命令仍在持续执行"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {selected.source === "os_process" && (
                <button
                  type="button"
                  disabled={isStoppingSelected}
                  onClick={() => void handleStopProcess(selected)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-700 transition-colors hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                >
                  {isStoppingSelected ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <CircleStop className="size-3" aria-hidden="true" />
                  )}
                  <span>停止进程</span>
                </button>
              )}
              {selected.source === "codex_detached" &&
                selected.pid !== undefined && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        `kill:${selected.id}`,
                        `kill ${selected.pid}`,
                        `已复制停止命令：kill ${selected.pid}`
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    {copiedKey === `kill:${selected.id}` ? (
                      <Check className="size-3 text-emerald-500" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3" aria-hidden="true" />
                    )}
                    <span>复制 kill</span>
                  </button>
                )}
              {selected.source === "codex_detached" && (
                <button
                  type="button"
                  onClick={() => handleMarkDetachedStopped(selected.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <span>标记结束</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
