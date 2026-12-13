"use client";

import { useEffect, useState } from "react";
import { useQueryState } from "nuqs";
import { getConfig } from "@/lib/config";
import { getResearchMode, setResearchMode, type ResearchMode } from "@/lib/researchMode";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import { toast } from "sonner";

const MODES = [
  { value: "explore", label: "自由探索", description: "全工具开放、自动批准，零摩擦推进研究探索。" },
  { value: "rigorous", label: "严谨定论", description: "交付最终结论前自动触发独立盲审与隔离复算，结论附带证据等级与溯源。" },
] as const;

/**
 * The research-mode selection for the codex runtime, hosted in 设置 → 模型管理
 * → 会话偏好. Changing it updates the currently open conversation (thread
 * metadata PATCH + local preference) and the default applied to new
 * conversations, exactly like the composer toggle it replaces.
 */
export function ResearchModeSettings() {
  const { agentRuntime } = useRuntimeStatus();
  const [threadId] = useQueryState("threadId");
  const [mode, setMode] = useState<ResearchMode>(() => getResearchMode(threadId));
  const [saving, setSaving] = useState(false);
  const base = (getConfig()?.deploymentUrl || "/be").replace(/\/+$/, "");

  useEffect(() => {
    setMode(getResearchMode(threadId));
  }, [threadId]);

  if (agentRuntime && agentRuntime !== "codex") return null;

  const changeMode = async (next: ResearchMode) => {
    const previous = mode;
    setResearchMode(threadId, next);
    setMode(next);
    setSaving(true);
    try {
      if (threadId) {
        const response = await fetch(`${base}/api/codex/threads/${encodeURIComponent(threadId)}/metadata`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ researchMode: next }),
        });
        if (!response.ok) throw new Error("科研模式保存失败，请重试。");
      }
      setResearchMode(null, next);
    } catch (error) {
      setResearchMode(threadId, previous);
      setMode(previous);
      toast.error(error instanceof Error ? error.message : "科研模式保存失败。");
    }
    finally { setSaving(false); }
  };

  const active = MODES.find((item) => item.value === mode) ?? MODES[0];

  return <div data-testid="research-mode" className="max-w-2xl rounded-xl border border-border bg-background p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-medium text-foreground">科研模式</span>
      <div role="group" aria-label="科研模式选择" className="inline-flex rounded-full border border-border bg-muted/40 p-0.5 text-xs">
        {MODES.map((item) => <button
          key={item.value} type="button" aria-pressed={mode === item.value} disabled={saving}
          onClick={() => void changeMode(item.value)}
          title={item.description}
          className={`rounded-full px-3 py-1.5 transition-colors disabled:opacity-50 ${mode === item.value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
        >{item.label}</button>)}
      </div>
    </div>
    <p className="mt-2 text-xs leading-5 text-muted-foreground">{active.description}</p>
    <p className="mt-1 text-xs leading-5 text-muted-foreground">
      {threadId ? "更改立即作用于当前打开的会话，并作为新会话的默认模式。" : "将作为新会话的默认科研模式。"}
    </p>
  </div>;
}
