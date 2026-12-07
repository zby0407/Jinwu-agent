"use client";

/**
 * QueueComposer demo — the reference clip's scenario end to end with a
 * simulated agent: sending while the agent is busy stacks prompts into the
 * queue card; as the simulated agent finishes each one it slides out and the
 * counter advances. 「播放参考剧本」replays the exact flow from the video.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  QueueComposer,
  type QueueItem,
} from "@/app/components/queue-composer/QueueComposer";

const AGENT_STEP_MS = 5200;

interface LogEntry {
  id: number;
  text: string;
  kind: "start" | "done";
}

export default function QueueComposerDemoPage() {
  const [agentBusy, setAgentBusy] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueTotal, setQueueTotal] = useState(0);
  const [queueCursor, setQueueCursor] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const idRef = useRef(0);
  const logIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pushLog = useCallback((text: string, kind: LogEntry["kind"]) => {
    setLog((prev) => [
      ...prev.slice(-5),
      { id: ++logIdRef.current, text, kind },
    ]);
  }, []);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const reset = useCallback(() => {
    clearTimer();
    setQueue([]);
    setAgentBusy(false);
    setQueueCursor(0);
    setQueueTotal(0);
    setLog([]);
  }, []);

  // simulated agent loop: after AGENT_STEP_MS the head item is done —
  // it slides out of the queue and the counter advances. The effect keys on
  // the head item's id only: new arrivals joining the queue behind it must
  // not reset the running timer.
  const headItem = agentBusy && queue.length > 0 ? queue[0] : null;
  const headId = headItem?.id ?? null;
  useEffect(() => {
    if (headId === null) return;
    if (headItem) pushLog(headItem.text, "start");
    const id = headId;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (headItem) pushLog(headItem.text, "done");
      setQueue((prev) => prev.filter((item) => item.id !== id));
      setQueueCursor((c) => c + 1);
    }, AGENT_STEP_MS);
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headId]);

  // batch fully drained — reset counters so the next batch starts at 1/1
  useEffect(() => {
    if (queue.length === 0 && agentBusy) setAgentBusy(false);
    if (queue.length === 0) {
      setQueueCursor(0);
      setQueueTotal(0);
    }
  }, [queue.length, agentBusy]);

  const handleSend = useCallback((text: string) => {
    const item: QueueItem = { id: ++idRef.current, text };
    setQueue((prev) => {
      if (prev.length === 0) setQueueCursor(1);
      return [...prev, item];
    });
    setQueueTotal((t) => t + 1);
    setAgentBusy(true);
  }, []);

  const replayScript = useCallback(() => {
    reset();
    const steps: Array<[number, string]> = [
      [400, "Create channel design-team"],
      [2400, "Invite users to channel Pat Wasik"],
      [2000, "Slack integration setup notes"],
    ];
    let offset = 0;
    for (const [wait, text] of steps) {
      offset += wait;
      setTimeout(() => handleSend(text), offset);
    }
  }, [handleSend, reset]);

  return (
    <main className="dark flex min-h-screen flex-col items-center bg-[#26262b] px-4 py-16 text-neutral-100">
      <header className="mb-10 w-full max-w-md">
        <h1 className="text-lg font-semibold text-neutral-100">
          AI chat bar that queues prompts · Demo
        </h1>
        <p className="mt-1 text-sm leading-6 text-neutral-400">
          模拟 agent 每 {AGENT_STEP_MS / 1000} 秒完成一条任务。agent 空闲时发送立即开跑；
          忙碌时发送堆叠进上方 Queued 卡片，完成一条即滑出、计数前进。输入
          「slack」可唤起命令菜单，回车后变成 chip。
        </p>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={replayScript}
            className="inline-flex h-8 items-center rounded-full border border-white/10 bg-white/[0.06] px-3 text-xs font-medium text-neutral-200 transition-colors hover:bg-white/[0.12]"
          >
            播放参考剧本
          </button>
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-8 items-center rounded-full border border-white/10 bg-white/[0.06] px-3 text-xs font-medium text-neutral-200 transition-colors hover:bg-white/[0.12]"
          >
            重置
          </button>
        </div>
      </header>

      <div className="w-full max-w-md">
        <QueueComposer
          agentBusy={agentBusy}
          queue={queue}
          queueTotal={queueTotal}
          queueCursor={queueCursor}
          onSend={handleSend}
          onStop={reset}
          onRemoveQueued={(id) =>
            setQueue((prev) => prev.filter((item) => item.id !== id))
          }
        />

        <div className="mt-8 min-h-20" aria-live="polite">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
            模拟 agent 日志
          </p>
          {log.length === 0 ? (
            <p className="text-sm text-neutral-600">还没有任务，发送一条试试。</p>
          ) : (
            <ul className="space-y-1">
              {log.map((entry) => (
                <li key={entry.id} className="text-sm text-neutral-400">
                  {entry.kind === "start" ? "▶ 开始处理" : "✓ 已完成"} ·{" "}
                  <span className="text-neutral-200">{entry.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
