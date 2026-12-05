"use client";

import { useCallback, useEffect, useState } from "react";
import { getConfig } from "@/lib/config";
import type { DisplayRunStatus } from "@/lib/scheduledTaskUtils.js";

/**
 * Data access for scheduled tasks on the Codex runtime.
 *
 * This used to speak the langgraph-dev cron/threads protocol through the
 * langgraph SDK. The Codex runtime exposes a purpose-built REST surface
 * (`/api/cron/jobs…`) whose responses already match the panel's interfaces,
 * so this module is now a thin fetch wrapper — migration and legacy-thread
 * reconciliation logic is gone because the store has no legacy rows.
 */

export interface ScheduledTask {
  cron_id: string;
  task_key: string;
  name: string;
  prompt: string;
  schedule: string;
  timezone: string;
  enabled: boolean;
  on_run_completed: "delete" | "keep";
  archived: boolean;
  next_run_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScheduledTaskRun {
  run_id: string;
  thread_id: string;
  task_key: string | null;
  trigger: "manual" | "scheduled" | "unknown";
  started_at: string;
  completed_at: string | null;
  status: DisplayRunStatus;
  feedback: string;
}

export interface ScheduledTaskRunPage {
  records: ScheduledTaskRun[];
  hasMore: boolean;
}

function deploymentSettings(): {
  apiUrl: string;
  headers: Record<string, string>;
} | null {
  const config = getConfig();
  if (!config) return null;
  const apiKey =
    config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  return {
    apiUrl: config.deploymentUrl.replace(/\/+$/, ""),
    headers: apiKey ? { "X-Api-Key": apiKey } : {},
  };
}

async function cronRequest<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const settings = deploymentSettings();
  if (!settings) throw new Error("尚未配置金乌部署。");
  const response = await fetch(`${settings.apiUrl}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...settings.headers,
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { detail?: unknown };
      detail = typeof body.detail === "string" ? body.detail : "";
    } catch {
      detail = await response.text().catch(() => "");
    }
    throw new Error(detail || `定时任务请求失败（HTTP ${response.status}）。`);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function listScheduledTasks(): Promise<ScheduledTask[]> {
  const settings = deploymentSettings();
  if (!settings) return [];
  const payload = await cronRequest<{ jobs: ScheduledTask[] }>("/api/cron/jobs");
  return payload.jobs;
}

export async function createScheduledTask(params: {
  name: string;
  prompt: string;
  schedule: string;
  timezone: string;
}): Promise<ScheduledTask> {
  const payload = await cronRequest<{ job: ScheduledTask }>("/api/cron/jobs", {
    method: "POST",
    body: JSON.stringify({
      name: params.name,
      prompt: params.prompt,
      schedule: params.schedule,
      timezone: params.timezone,
    }),
  });
  return payload.job;
}

export async function archiveScheduledTask(
  task: ScheduledTask
): Promise<ScheduledTask> {
  const payload = await cronRequest<{ job: ScheduledTask }>(
    `/api/cron/jobs/${encodeURIComponent(task.cron_id)}`,
    { method: "PATCH", body: JSON.stringify({ enabled: false, archived: true }) }
  );
  return payload.job;
}

export async function deleteArchivedScheduledTask(task: ScheduledTask): Promise<void> {
  if (!task.archived || task.enabled) throw new Error("请先停止这项定时任务。");
  await cronRequest<{ ok: boolean }>(
    `/api/cron/jobs/${encodeURIComponent(task.cron_id)}`,
    { method: "DELETE" }
  );
}

export async function updateScheduledTask(params: {
  cronId: string;
  taskKey: string;
  name: string;
  prompt: string;
  schedule: string;
  timezone: string;
}): Promise<ScheduledTask> {
  const payload = await cronRequest<{ job: ScheduledTask }>(
    `/api/cron/jobs/${encodeURIComponent(params.cronId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        name: params.name,
        prompt: params.prompt,
        schedule: params.schedule,
        timezone: params.timezone,
        enabled: true,
        archived: false,
      }),
    }
  );
  return payload.job;
}

export async function runScheduledTaskNow(
  task: ScheduledTask
): Promise<{ run_id: string; thread_id: string }> {
  return cronRequest<{ run_id: string; thread_id: string }>(
    `/api/cron/jobs/${encodeURIComponent(task.cron_id)}/run`,
    { method: "POST", body: JSON.stringify({}) }
  );
}

export async function listScheduledTaskRuns(params: {
  task: ScheduledTask;
  tasks: ScheduledTask[];
  offset?: number;
  limit?: number;
}): Promise<ScheduledTaskRunPage> {
  const offset = params.offset ?? 0;
  const limit = params.limit ?? 20;
  return cronRequest<ScheduledTaskRunPage>(
    `/api/cron/jobs/${encodeURIComponent(params.task.cron_id)}/runs?offset=${offset}&limit=${limit}`
  );
}

export async function listUnassignedScheduledRuns(
  tasks: ScheduledTask[],
  limit = 20
): Promise<ScheduledTaskRun[]> {
  const settings = deploymentSettings();
  if (!settings) return [];
  // Runs survive task deletion on purpose; those whose task key no longer
  // matches any existing job are the panel's "unassigned" records.
  const page = await cronRequest<ScheduledTaskRunPage>(
    `/api/cron/runs?offset=0&limit=100`
  );
  const knownKeys = new Set(tasks.map((task) => task.task_key));
  return page.records
    .filter((run) => !run.task_key || !knownKeys.has(run.task_key))
    .slice(0, limit);
}

export function useScheduledTasks(options?: { enabled?: boolean }): {
  tasks: ScheduledTask[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);

  const refresh = useCallback(() => setRev((revision) => revision + 1), []);

  useEffect(() => {
    let cancelled = false;
    if (options?.enabled === false) {
      setTasks([]);
      setError(null);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    listScheduledTasks()
      .then((result) => {
        if (!cancelled) {
          setTasks(result);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "加载定时任务失败。"
          );
          setTasks([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [options?.enabled, rev]);

  return { tasks, loading, error, refresh };
}
