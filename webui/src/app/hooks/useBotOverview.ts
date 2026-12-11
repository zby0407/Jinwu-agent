"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createBotClient, type BotOverview } from "@/lib/bot";
import { createTaskClient, type TaskConversation } from "@/lib/tasks";

const pollMs = 3_000;

export function useBotOverview(config: { deploymentUrl: string; langsmithApiKey?: string }, enabled = true) {
  const botClient = useMemo(() => createBotClient(config), [config.deploymentUrl, config.langsmithApiKey]);
  const taskClient = useMemo(() => createTaskClient(config), [config.deploymentUrl, config.langsmithApiKey]);
  const [overview, setOverview] = useState<BotOverview | null>(null);
  const [conversations, setConversations] = useState<TaskConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const revision = useRef(0);
  const overviewRef = useRef<BotOverview | null>(null);
  overviewRef.current = overview;

  const refresh = useCallback(() => setRefreshToken(value => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let inFlight = false;
    let needsLoad = true;
    let timer: number | null = null;

    const schedule = (delay: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => { void check(); }, delay);
    };

    async function load() {
      const [next, threads] = await Promise.all([botClient.overview(signal), taskClient.conversations(signal)]);
      if (signal.aborted) return;
      revision.current = next.workspace_revision;
      setOverview(next);
      setConversations(threads.items);
      setError("");
    }

    async function check() {
      if (inFlight || signal.aborted) return;
      if (document.hidden) { schedule(pollMs); return; }
      inFlight = true;
      let failed = false;
      try {
        if (needsLoad || !overviewRef.current) {
          needsLoad = false;
          await load();
        } else {
          const changes = await taskClient.changes(revision.current, signal);
          if (changes.changed) await load();
        }
      } catch (cause) {
        if (!signal.aborted) {
          failed = true;
          setError(cause instanceof Error ? cause.message : "无法读取交付与任务");
        }
      } finally {
        inFlight = false;
        if (!signal.aborted) {
          setLoading(false);
          schedule(failed ? 6_000 : pollMs);
        }
      }
    }

    const onVisible = () => { if (!document.hidden) schedule(0); };
    setLoading(true);
    void check();
    document.addEventListener("visibilitychange", onVisible);
    const onTasksUpdated = () => { void load(); };
    window.addEventListener("jw-tasks-updated", onTasksUpdated);
    return () => {
      controller.abort();
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("jw-tasks-updated", onTasksUpdated);
    };
  }, [botClient, taskClient, enabled, refreshToken]);

  return { overview, conversations, loading, error, refresh, revision: overview?.workspace_revision ?? 0 };
}
