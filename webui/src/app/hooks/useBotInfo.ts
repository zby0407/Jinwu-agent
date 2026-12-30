"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBotClient, type BotConversationSummary, type BotInfo } from "@/lib/bot";

const pollMs = 15_000;

export function useBotInfo(config: { deploymentUrl: string; langsmithApiKey?: string }) {
  const client = useMemo(() => createBotClient(config), [config]);
  const [info, setInfo] = useState<BotInfo | null>(null);
  const [conversations, setConversations] = useState<BotConversationSummary[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [error, setError] = useState("");
  const [resuming, setResuming] = useState(false);
  const [mutatingConversation, setMutatingConversation] = useState(false);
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

  const refreshConversations = useCallback(async (signal?: AbortSignal) => {
    setConversationsLoading(true);
    try {
      const data = await client.conversations(signal);
      if (!signal?.aborted) setConversations(data.conversations);
      return data.conversations;
    } catch {
      return null;
    } finally {
      if (!signal?.aborted) setConversationsLoading(false);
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

  const newConversation = useCallback(async () => {
    if (mutatingConversation) return null;
    setMutatingConversation(true);
    try {
      const result = await client.newConversation();
      setInfo(result.bot);
      setConversations(result.conversations);
      return result;
    } finally {
      setMutatingConversation(false);
    }
  }, [client, mutatingConversation]);

  const activateConversation = useCallback(async (threadId: string) => {
    if (mutatingConversation) return null;
    setMutatingConversation(true);
    try {
      const result = await client.activateConversation(threadId);
      setInfo(result.bot);
      setConversations(result.conversations);
      return result;
    } finally {
      setMutatingConversation(false);
    }
  }, [client, mutatingConversation]);

  const deleteConversation = useCallback(async (threadId: string) => {
    if (mutatingConversation) return null;
    setMutatingConversation(true);
    try {
      const result = await client.deleteConversation(threadId);
      setConversations(result.conversations);
      return result;
    } finally {
      setMutatingConversation(false);
    }
  }, [client, mutatingConversation]);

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

  return {
    info,
    conversations,
    conversationsLoading,
    error,
    resuming,
    mutatingConversation,
    refresh,
    refreshConversations,
    resume,
    newConversation,
    activateConversation,
    deleteConversation,
  };
}
