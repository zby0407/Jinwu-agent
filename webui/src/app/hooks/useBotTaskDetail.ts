"use client";

import { useEffect, useState } from "react";
import type { TaskClient } from "@/lib/tasks";
import type { TaskDetailData } from "@/app/hooks/useWorkspaceTasks";

export function useBotTaskDetail(client: TaskClient, taskId: string | null, revision: number) {
  const [detail, setDetail] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!taskId) { setDetail(null); setError(""); return; }
    const controller = new AbortController();
    const signal = controller.signal;
    setLoading(true);
    void Promise.all([
      client.get(taskId, signal),
      client.comments(taskId, signal),
      client.activity(taskId, signal),
      client.results(taskId, signal),
    ]).then(([task, comments, activity, results]) => {
      if (signal.aborted) return;
      setDetail({ task: task.task, comments: comments.items, activity: activity.items, results: results.items });
      setError("");
    }).catch(cause => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "任务加载失败");
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [client, revision, taskId]);

  return { detail: detail?.task.id === taskId ? detail : null, loading, error };
}
