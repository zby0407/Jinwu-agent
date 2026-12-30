"use client";

import { useCallback, useEffect, useState } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import { getConfig } from "@/lib/config";
import { deleteThread } from "@/app/hooks/useThreads";
import {
  ACTIVE_PROJECT_CHANGED_EVENT,
  DEFAULT_PROJECT_ID,
  getActiveProjectId,
  notifyProjectDeleted,
  notifyProjectsChanged,
  projectIdFromWorkspacePath,
  PROJECTS_CHANGED_EVENT,
  setActiveProjectId,
} from "@/lib/projectSelection";

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt?: string;
  runs: number;
  isDefault: boolean;
  hasInstructions?: boolean;
  pinnedCount?: number;
  contextBudgetTokens?: number;
}

export interface ProjectThreadSummary {
  id: string;
  title: string;
  status: string;
}

export function normalizeProjectRow(raw: unknown): ProjectItem | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!id) return null;
  const name =
    typeof record.name === "string" && record.name.trim()
      ? record.name.trim()
      : id;
  const description =
    typeof record.description === "string" ? record.description.trim() : "";
  const createdAt =
    typeof record.createdAt === "string" ? record.createdAt : "";
  const runs =
    typeof record.runs === "number" && Number.isFinite(record.runs)
      ? record.runs
      : 0;
  const isDefault =
    typeof record.isDefault === "boolean"
      ? record.isDefault
      : id === DEFAULT_PROJECT_ID;
  const updatedAt =
    typeof record.updatedAt === "string" ? record.updatedAt : createdAt;
  const hasInstructions =
    typeof record.hasInstructions === "boolean"
      ? record.hasInstructions
      : undefined;
  const pinnedCount =
    typeof record.pinnedCount === "number" && Number.isFinite(record.pinnedCount)
      ? record.pinnedCount
      : undefined;
  const contextBudgetTokens =
    typeof record.contextBudgetTokens === "number" &&
    Number.isFinite(record.contextBudgetTokens)
      ? record.contextBudgetTokens
      : undefined;
  return {
    id,
    name,
    description,
    createdAt,
    updatedAt,
    runs,
    isDefault,
    ...(hasInstructions !== undefined ? { hasInstructions } : {}),
    ...(pinnedCount !== undefined ? { pinnedCount } : {}),
    ...(contextBudgetTokens !== undefined ? { contextBudgetTokens } : {}),
  };
}

function sortProjects(rows: ProjectItem[]): ProjectItem[] {
  return [...rows].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id);
  });
}

async function fetchProjects(): Promise<ProjectItem[]> {
  const response = await fetch("/api/projects", { cache: "no-store" });
  const data = (await response.json().catch(() => null)) as {
    projects?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string" ? data.error : "读取项目列表失败。"
    );
  }
  if (!Array.isArray(data?.projects)) {
    return [];
  }
  const out: ProjectItem[] = [];
  for (const row of data.projects) {
    const normalized = normalizeProjectRow(row);
    if (normalized) out.push(normalized);
  }
  return out;
}

export function useProjects(enabled = true) {
  const swr = useSWR<ProjectItem[]>(
    enabled ? "/api/projects" : null,
    fetchProjects,
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
    }
  );

  const mutateRef = swr.mutate;
  useEffect(() => {
    if (!enabled) return;
    const onChanged = () => {
      void mutateRef();
    };
    window.addEventListener(PROJECTS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PROJECTS_CHANGED_EVENT, onChanged);
  }, [enabled, mutateRef]);

  return {
    projects: swr.data ?? [],
    isLoading: swr.isLoading,
    isValidating: swr.isValidating,
    error: swr.error as Error | undefined,
    mutate: swr.mutate,
  };
}

export function useActiveProjectId() {
  const [activeProjectId, setActiveState] = useState(DEFAULT_PROJECT_ID);

  useEffect(() => {
    setActiveState(getActiveProjectId());
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail;
      setActiveState(detail?.projectId?.trim() || getActiveProjectId());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === "jw-active-project") {
        setActiveState(getActiveProjectId());
      }
    };
    window.addEventListener(ACTIVE_PROJECT_CHANGED_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ACTIVE_PROJECT_CHANGED_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const selectActiveProject = useCallback((projectId: string) => {
    setActiveProjectId(projectId);
  }, []);

  return [activeProjectId, selectActiveProject] as const;
}

export async function createProjectRequest(input: {
  name: string;
  description?: string;
}): Promise<ProjectItem> {
  const response = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
    }),
  });
  const data = (await response.json().catch(() => null)) as {
    project?: unknown;
    error?: unknown;
  } | null;
  const project = normalizeProjectRow(data?.project);
  if (!response.ok || !project) {
    throw new Error(
      typeof data?.error === "string" ? data.error : "创建项目失败。"
    );
  }
  await globalMutate<ProjectItem[]>(
    "/api/projects",
    (current = []) =>
      sortProjects([...current.filter((p) => p.id !== project.id), project]),
    { revalidate: false }
  );
  notifyProjectsChanged();
  return project;
}

export async function updateProjectRequest(
  id: string,
  patch: { name?: string; description?: string }
): Promise<ProjectItem> {
  const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = (await response.json().catch(() => null)) as {
    project?: unknown;
    error?: unknown;
  } | null;
  const project = normalizeProjectRow(data?.project);
  if (!response.ok || !project) {
    throw new Error(
      typeof data?.error === "string" ? data.error : "更新项目失败。"
    );
  }
  await globalMutate<ProjectItem[]>(
    "/api/projects",
    (current = []) =>
      sortProjects([...current.filter((p) => p.id !== project.id), project]),
    { revalidate: false }
  );
  notifyProjectsChanged();
  return project;
}

export async function fetchProjectThreads(
  projectId: string
): Promise<{ threads: ProjectThreadSummary[]; busyCount: number }> {
  const config = getConfig();
  if (!config?.deploymentUrl) {
    throw new Error("无法连接后端服务，暂时不能确认项目内会话状态。");
  }
  const base = config.deploymentUrl.replace(/\/+$/, "");
  const threads: ProjectThreadSummary[] = [];
  const seen = new Set<string>();
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const response = await fetch(
      `${base}/api/codex/threads/list?limit=${pageSize}&offset=${offset}`,
      { cache: "no-store" }
    );
    if (!response.ok) {
      throw new Error("获取会话列表失败，暂时不能确认项目内会话状态。");
    }
    const payload = (await response.json().catch(() => null)) as {
      threads?: unknown;
    } | null;
    if (!Array.isArray(payload?.threads)) {
      throw new Error("会话列表响应异常，暂时不能确认项目内会话状态。");
    }
    for (const raw of payload.threads) {
      if (!raw || typeof raw !== "object") continue;
      const row = raw as Record<string, unknown>;
      if (row.kind === "bot" || row.kind === "cron") continue;
      const cwd = typeof row.cwd === "string" ? row.cwd : null;
      if (projectIdFromWorkspacePath(cwd) !== projectId) continue;
      const id = typeof row.id === "string" ? row.id : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      threads.push({
        id,
        title:
          typeof row.title === "string" && row.title
            ? row.title
            : `任务 ${id.slice(0, 8)}`,
        status: typeof row.status === "string" ? row.status : "idle",
      });
    }
    if (payload.threads.length < pageSize) break;
  }
  const busyCount = threads.filter((t) => t.status === "busy").length;
  return { threads, busyCount };
}

export async function deleteProjectCascade(
  projectId: string
): Promise<{ deletedThreadIds: string[] }> {
  const { threads, busyCount } = await fetchProjectThreads(projectId);
  if (busyCount > 0) {
    throw new Error("该项目仍有正在运行的会话，请先停止后再删除。");
  }

  const deletedThreadIds: string[] = [];
  for (const thread of threads) {
    await deleteThread(thread.id);
    deletedThreadIds.push(thread.id);
  }

  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}`,
    { method: "DELETE" }
  );
  const data = (await response.json().catch(() => null)) as {
    error?: unknown;
    threadIds?: unknown;
  } | null;
  if (!response.ok) {
    throw new Error(
      typeof data?.error === "string" ? data.error : "删除项目失败。"
    );
  }

  const extraIds = Array.isArray(data?.threadIds)
    ? data.threadIds.filter((id): id is string => typeof id === "string")
    : [];
  const allDeletedThreadIds = Array.from(
    new Set([...deletedThreadIds, ...extraIds])
  );

  await globalMutate<ProjectItem[]>(
    "/api/projects",
    (current = []) => current.filter((p) => p.id !== projectId),
    { revalidate: false }
  );
  if (getActiveProjectId() === projectId) {
    setActiveProjectId(DEFAULT_PROJECT_ID);
  }
  notifyProjectDeleted(projectId, allDeletedThreadIds);
  notifyProjectsChanged();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("jw-thread-list-refresh"));
  }
  return { deletedThreadIds: allDeletedThreadIds };
}
