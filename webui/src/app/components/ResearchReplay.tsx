"use client";

import { useEffect, useState } from "react";

export type ResearchFrame = {
  id?: string;
  phase?: "issued" | "awaiting_truth" | "verified";
  time?: number;
  probability?: number;
  outcome?: boolean;
  delay_seconds?: number;
  baseline_row?: number;
  candidate_row?: number;
  baseline?: Record<string, number>;
  candidate?: Record<string, number>;
  step?: string;
  detail?: string;
};

const phase = {
  issued: "签发",
  awaiting_truth: "窗口结束，等待真实观测",
  verified: "观测到达",
};
const number = (n: number) => +n.toPrecision(6);

export function ResearchReplay({
  frames,
  count,
  steps = [],
  children,
  units,
}: {
  frames: ResearchFrame[];
  count?: number | null;
  steps?: ResearchFrame[];
  children?: React.ReactNode;
  units?: Record<string, string>;
}) {
  const [showSteps, setSteps] = useState(false);
  const [index, seek] = useState(0);
  const [playing, play] = useState(false);
  const sequence = showSteps ? steps : frames;
  const end = sequence.length - 1;
  const cursor = Math.min(index, end);
  const frame = sequence[cursor];
  const [metric, select] = useState("");
  const keys = Object.keys(frame?.baseline ?? {});
  const key = keys.includes(metric) ? metric : keys[0];
  const values = key
    ? sequence.flatMap((f) => [f.baseline?.[key] ?? 0, f.candidate?.[key] ?? 0])
    : [];
  const min = Math.min(...values),
    max = Math.max(...values);
  const scale = (n: number) =>
    max === min ? 50 : (100 * (n - min)) / (max - min);
  const extent =
    Math.max(
      ...sequence.map((f) =>
        Math.abs((f.candidate?.[key] ?? 0) - (f.baseline?.[key] ?? 0))
      )
    ) || 1;
  const position = (i: number) => (end ? 5 + (290 * i) / end : 150);
  const a = frame?.baseline?.[key],
    b = frame?.candidate?.[key];
  useEffect(() => {
    if (!playing) return;
    if (cursor >= end) {
      play(false);
      return;
    }
    const handle = window.setTimeout(() => seek(cursor + 1), 1200);
    return () => window.clearTimeout(handle);
  }, [playing, cursor, end]);
  if (!frame) return null;
  return (
    <section
      aria-label="科研回放"
      className="my-2 space-y-2 rounded-lg border border-border bg-muted/20 p-2 tabular-nums"
    >
      <div className="flex items-center justify-between gap-2">
        <strong>
          {showSteps ? "实验步骤" : frame.phase ? "观测时间轴" : "逐样本对照"}
        </strong>
        {steps.length > 0 && (
          <button
            className="underline"
            onClick={() => {
              play(false);
              seek(0);
              setSteps(!showSteps);
            }}
          >
            {showSteps ? "返回样本" : "查看实验步骤"}
          </button>
        )}
        <span>
          {cursor + 1} / {sequence.length}
        </span>
      </div>
      {frame.time != null && (
        <time>{new Date(frame.time * 1000).toLocaleString()}</time>
      )}
      {frame.phase && (
        <div className="mt-1">
          <p>{phase[frame.phase]}</p>
          {frame.phase === "verified" && children}
          {frames[0].probability != null && (
            <p>签发概率 {number(frames[0].probability * 100)}%</p>
          )}
          {frame.outcome != null && (
            <p>
              真实观测 · {frame.outcome ? "发生" : "未发生"} · 延迟{" "}
              {number(frame.delay_seconds ?? 0)} 秒
            </p>
          )}
        </div>
      )}
      {frame.step && (
        <div>
          <strong>{frame.step}</strong>
          <p>{frame.detail}</p>
        </div>
      )}
      {a != null && b != null && (
        <div className="space-y-1">
          <p>
            {frame.id} · 基线第 {frame.baseline_row} 条 · 候选第{" "}
            {frame.candidate_row} 条
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="回放指标"
              className="max-w-full rounded border bg-background"
              value={key}
              onChange={(e) => select(e.target.value)}
            >
              {keys.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <span>
              差值 {number(b - a)} {units?.[key]}
            </span>
          </div>
          {end > 0 && (
            <svg
              viewBox="0 0 300 90"
              preserveAspectRatio="none"
              aria-label="点选配对样本，查看原表记录号"
              className="h-24 w-full cursor-crosshair rounded bg-muted/60"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const n = Math.round(
                  ((((e.clientX - rect.left) / rect.width) * 300 - 5) * end) /
                    290
                );
                seek(Math.min(end, Math.max(0, n)));
                play(false);
              }}
            >
              <line
                x1="0"
                x2="300"
                y1="70"
                y2="70"
                stroke="currentColor"
                opacity="0.28"
              />
              <line
                x1={position(cursor)}
                x2={position(cursor)}
                y1="0"
                y2="90"
                stroke="currentColor"
                opacity="0.3"
              />
              {sequence.map((f, i) => {
                const base = f.baseline?.[key],
                  cand = f.candidate?.[key];
                if (base == null || cand == null) return null;
                const x = position(i);
                return (
                  <g key={i}>
                    <title>
                      {f.id} · {number(base)} → {number(cand)}
                    </title>
                    <line
                      x1={x}
                      x2={x}
                      y1={70}
                      y2={70 - ((cand - base) / extent) * 17}
                      stroke="currentColor"
                      strokeWidth={cursor === i ? 2 : 1}
                      opacity={i === cursor ? 1 : 0.5}
                    />
                    <circle
                      cx={x}
                      cy={46 - scale(base) * 0.41}
                      r={i === cursor ? 3 : 1.4}
                      fill="#2563eb"
                    />
                    <circle
                      cx={x}
                      cy={46 - scale(cand) * 0.41}
                      r={i === cursor ? 3 : 1.4}
                      fill="#0d9488"
                    />
                  </g>
                );
              })}
            </svg>
          )}
          {[a, b].map((value, i) => (
            <div
              key={i}
              className="flex items-center gap-3"
            >
              <span>{i ? "候选" : "基线"}</span>
              <div className="relative h-1 flex-1 rounded bg-border">
                <span
                  style={{ left: scale(value) + "%" }}
                  className={
                    "absolute -top-1 size-3 -translate-x-1/2 rounded-full " +
                    (i ? "bg-teal-600" : "bg-blue-600")
                  }
                />
              </div>
              <span className="min-w-14 text-right">{number(value)}</span>
            </div>
          ))}
          <p className="text-muted-foreground">
            统一量程 {number(min)} 至 {number(max)} {units?.[key]}
            {end > 0 ? " · 下方为差值，点图查看原表记录" : ""}
            {count && count > frames.length
              ? " · 抽样回放，完整记录见原表"
              : ""}
          </p>
        </div>
      )}
      <div className="flex items-center gap-2">
        <button
          className="rounded border bg-background px-2 py-1"
          disabled={!end}
          onClick={() => {
            if (cursor >= end) seek(0);
            play(!playing);
          }}
        >
          {playing ? "暂停" : "播放"}
        </button>
        <input
          aria-label="回放位置"
          className="min-w-0 flex-1"
          type="range"
          min="0"
          max={end}
          value={cursor}
          onChange={(e) => {
            play(false);
            seek(+e.target.value);
          }}
        />
      </div>
    </section>
  );
}
