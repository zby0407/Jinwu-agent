"use client";

import { useQueryState } from "nuqs";
import useSWR from "swr";
import type { WorkspaceEntry } from "@/app/api/workspace/route";
import { WorkspaceFileDialog } from "@/app/components/WorkspaceFileDialog";
import { fetchProjectThreads, useActiveProjectId } from "./useProjects";
import type { MarkdownSidebar, PreviewLabel } from "./useMarkdownSidebar";

export async function listProject(threadId: string, path: string, recursive = false): Promise<{
  entries: WorkspaceEntry[];
  truncated: boolean;
  incomplete: boolean;
  projectId?: string;
}> {
  const params = new URLSearchParams({ path, threadId, scope: "project" });
  if (recursive) params.set("recursive", "1");
  const res = await fetch(`/api/workspace?${params}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || "无法加载工作区。");
  return {
    entries: (body?.entries ?? []) as WorkspaceEntry[],
    truncated: !!body?.truncated,
    incomplete: !!body?.incomplete,
    projectId: body?.projectId,
  };
}

const SYSTEM_METADATA_FILES = new Set([
  "task.json",
  "input_manifest.json",
  "context_snapshot.json",
]);

export function visibleEntry(entry: WorkspaceEntry): boolean {
  return !(
    !entry.path.includes("/") &&
    entry.type === "file" &&
    SYSTEM_METADATA_FILES.has(entry.name)
  );
}

export function fileTab(threadId: string | null, path: string, run?: string): PreviewLabel {
  return { key: "file:" + JSON.stringify([threadId, run ?? "", path]), title: path.split("/").pop() || path, kind: "file" };
}

export function useProjectFilesAnchor() {
  const [threadId] = useQueryState("threadId");
  const [activeProject] = useActiveProjectId();
  const draft = useSWR(threadId ? null : ["project-files", activeProject],
    async ([, id]) => {
      const { threads } = await fetchProjectThreads(id);
      return threads[0]?.id ?? null;
    }, { revalidateOnFocus: false, shouldRetryOnError: false });
  const anchor = threadId || draft.data;
  return { threadId, activeProject, anchor, draft };
}

export function openProjectFile(
  sidebar: NonNullable<React.ContextType<typeof MarkdownSidebar>>,
  threadId: string, entry: WorkspaceEntry, draft: boolean, refresh?: () => void,
) {
  // The current run can also be linked from chat without an explicit run ID.
  sidebar.open(close => <WorkspaceFileDialog
    inline linked keepAfterAnnotation path={entry.path} size={entry.size} previewThreadId={threadId}
    sourceRun={entry.sourceRun} sourceLabel={entry.sourceLabel}
    readOnly={draft || entry.readOnly} onClose={close} onChanged={refresh}
  />, fileTab(threadId, entry.path, entry.readOnly === false ? undefined : entry.sourceRun));
}
