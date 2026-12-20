"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TaskActivity, TaskClient, TaskComment, TaskConversation, TaskFilters, TaskResponse, TaskResult, WorkspaceTask } from "@/lib/tasks";

export type TaskDetailData = { task: WorkspaceTask; comments: TaskComment[]; activity: TaskActivity[]; results: TaskResult[] };

export function useWorkspaceTasks(client: TaskClient, filters: TaskFilters, selectedId: string | null, enabled = true) {
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [conversations, setConversations] = useState<TaskConversation[]>([]);
  const [detail, setDetail] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const refresh = useCallback(() => setRefreshToken(value => value + 1), []);
  const revision = useRef(0);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let running = false;
    let failed = false;
    const currentFilters: TaskFilters = JSON.parse(filterKey);
    setLoading(true);

    async function load(knownRevision?: number) {
      const currentRevision = knownRevision ?? (await client.changes(0, signal)).revision;
      const [list, threads, selected] = await Promise.all([
        client.list(currentFilters, signal),
        currentFilters.conversation_thread_id ? null : client.conversations(signal),
        selectedId ? Promise.all([
          client.get(selectedId, signal), client.comments(selectedId, signal),
          client.activity(selectedId, signal), client.results(selectedId, signal),
        ]) : null,
      ]);
      if (signal.aborted) return;
      setTasks(list.items);
      setConversations(threads?.items ?? []);
      setDetail(selected ? { task: selected[0].task, comments: selected[1].items, activity: selected[2].items, results: selected[3].items } : null);
      revision.current = currentRevision;
      failed = false;
      setError("");
    }

    async function check(force: boolean) {
      if (running || document.hidden || signal.aborted) return;
      running = true;
      try {
        if (force || failed) await load();
        else {
          const changes = await client.changes(revision.current, signal);
          if (changes.changed) await load(changes.revision);
        }
      } catch (cause) {
        if (!signal.aborted) {
          failed = true;
          setError(cause instanceof Error ? cause.message : "任务加载失败，请重试");
        }
      } finally {
        running = false;
        if (!signal.aborted) setLoading(false);
      }
    }

    void check(true);
    const timer = window.setInterval(() => { void check(false); }, 3000);
    const onVisible = () => { if (!document.hidden) void check(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, filterKey, selectedId, refreshToken, enabled]);

  const accept = useCallback((response: TaskResponse) => {
    setTasks(current => current.map(task => task.id === response.task.id ? response.task : task));
    setDetail(current => current?.task.id === response.task.id ? { ...current, task: response.task } : current);
    refresh();
    window.dispatchEvent(new Event("jw-tasks-updated"));
  }, [refresh]);

  return { tasks, conversations, detail: detail?.task.id === selectedId ? detail : null, loading, error, refresh, accept };
}
