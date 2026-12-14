"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryState } from "nuqs";
import { useCodexChat } from "@/app/hooks/useCodexChat";
import { setThreadModelOverride } from "@/app/hooks/useThreads";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import { getConfig } from "@/lib/config";
import type { ModelOverride } from "@/lib/modelCommand";

export function useCodexConversation({
  onHistoryRevalidate,
}: {
  onHistoryRevalidate?: () => void;
}) {
  const [threadId, setThreadId] = useQueryState("threadId");
  const runtime = useRuntimeStatus();
  const [selection, setSelection] = useState<{
    threadId: string | null;
    override: ModelOverride | null;
  }>({ threadId: null, override: null });
  const modelOverride = selection.threadId === threadId ? selection.override : null;
  const modelRequestRef = useRef(0);

  useEffect(() => {
    const requestId = ++modelRequestRef.current;
    setSelection({ threadId, override: null });
    if (!threadId) return;
    const controller = new AbortController();
    const base = getConfig()?.deploymentUrl?.replace(/\/+$/, "") || "/be";
    void fetch(`${base}/api/codex/threads/${encodeURIComponent(threadId)}/metadata`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => response.ok ? response.json() : null)
      .then((metadata) => {
        if (controller.signal.aborted || modelRequestRef.current !== requestId || !metadata) return;
        const override = metadata.modelOverride;
        if (override && typeof override.model === "string") {
          setSelection({ threadId, override: {
            model: override.model,
            model_provider: typeof override.model_provider === "string" ? override.model_provider : undefined,
          } });
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [threadId]);

  const setModelOverride = useCallback(async (next: ModelOverride | null) => {
    const requestId = ++modelRequestRef.current;
    if (threadId) await setThreadModelOverride(threadId, next);
    if (requestId === modelRequestRef.current) setSelection({ threadId, override: next });
  }, [threadId]);

  const chat = useCodexChat({
    enabled: runtime.backendReady && runtime.agentRuntime === "codex",
    threadId,
    setThreadId,
    modelOverride,
    onHistoryRevalidate,
  });

  return { ...chat, modelOverride, setModelOverride, runtime, canSend: runtime.canSend && runtime.agentRuntime === "codex" };
}
