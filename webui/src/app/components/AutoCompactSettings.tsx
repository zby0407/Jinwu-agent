"use client";

import { useState } from "react";
import useSWR from "swr";
import { getConfig } from "@/lib/config";
import { formatTokenCount } from "@/lib/contextUsage";
import { useRuntimeStatus } from "@/providers/ClientProvider";

interface CompactSettings {
  tokenLimit: number | null;
}

const PRESETS = [null, 64_000, 128_000, 200_000];

async function readSettings(url: string): Promise<CompactSettings> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("无法读取自动压缩设置");
  const data = await response.json();
  if (data?.tokenLimit !== null && !Number.isInteger(data?.tokenLimit)) {
    throw new Error("自动压缩设置不可用");
  }
  return data;
}

export function AutoCompactSettings() {
  const { agentRuntime } = useRuntimeStatus();
  const base = (getConfig()?.deploymentUrl || "/be").replace(/\/+$/, "");
  const url = `${base}/api/codex/auto-compact`;
  const { data, error, mutate } = useSWR(agentRuntime === "codex" ? url : null, readSettings, {
    shouldRetryOnError: false,
    revalidateOnFocus: false,
  });
  const [pending, setPending] = useState<number | null>();
  const [failure, setFailure] = useState("");

  if (agentRuntime !== "codex") return null;
  if (!data) {
    return <div className="text-xs text-muted-foreground">
      {error ? <button type="button" onClick={() => void mutate()}>无法读取压缩上限，点击重试</button> : "正在读取压缩上限…"}
    </div>;
  }

  const selected = pending === undefined ? data.tokenLimit : pending;

  const save = async (limit: number | null) => {
    if (pending !== undefined || limit === data.tokenLimit) return;
    setPending(limit);
    setFailure("");
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenLimit: limit }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.tokenLimit !== limit) {
        throw new Error(result.error || "保存失败，请重试。");
      }
      await mutate({ ...data, tokenLimit: limit }, { revalidate: false });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      setPending(undefined);
    }
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">自动压缩上限</span>
        {selected !== null && !PRESETS.includes(selected) && (
          <span className="tabular-nums text-muted-foreground">{selected.toLocaleString("en-US")} tokens</span>
        )}
      </div>
      <div
        role="group"
        aria-label="压缩上限预设"
        aria-busy={pending !== undefined}
        className="grid max-w-sm grid-cols-4 gap-1 rounded-lg bg-muted/60 p-1"
      >
        {PRESETS.map((value) => (
          <button
            key={value ?? "auto"}
            type="button"
            disabled={pending !== undefined}
            aria-pressed={selected === value}
            onClick={() => void save(value)}
            className="rounded-md py-1 text-muted-foreground hover:text-foreground disabled:cursor-wait aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-[var(--brand)] aria-pressed:shadow-sm"
          >
            {value === null ? "自动" : formatTokenCount(value)}
          </button>
        ))}
      </div>
      {failure && <p role="alert" className="text-destructive">{failure}</p>}
    </div>
  );
}
