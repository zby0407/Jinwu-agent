"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBotClient, type BotInfo } from "@/lib/bot";

const pollMs = 15_000;

export function useBotInfo(config: { deploymentUrl: string; langsmithApiKey?: string }) {
  const client = useMemo(() => createBotClient(config), [config.deploymentUrl, config.langsmithApiKey]);
  const [info, setInfo] = useState<BotInfo | null>(null);
  const [error, setError] = useState("");
  const [resuming, setResuming] = useState(false);
  const infoRef = useRef<BotInfo | null>(null);
  infoRef.current = info;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await client.info(signal);
      if (signal?.aborted) return infoRef.current;
      setInfo(next);
      setError("");
      return next;
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "金乌 bot 暂时无法连接");
      return infoRef.current;
    }
  }, [client]);

  const resume = useCallback(async () => {
    if (resuming) return;
    setResuming(true);
    setError("");
    try {
      const next = await client.enable();
      setInfo(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "恢复金乌 bot 失败，请重试");
    } finally {
      setResuming(false);
    }
  }, [client, resuming]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | null = null;
    const tick = () => {
      if (document.hidden) { timer = window.setTimeout(tick, pollMs); return; }
      void refresh(controller.signal).finally(() => {
        if (!controller.signal.aborted) timer = window.setTimeout(tick, pollMs);
      });
    };
    void tick();
    const onVisible = () => { if (!document.hidden) void refresh(controller.signal); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  return { info, error, resuming, refresh, resume };
}
