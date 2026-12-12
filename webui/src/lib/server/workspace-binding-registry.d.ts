export interface WorkspaceBinding {
  schema_version: number;
  thread_id: string;
  project_id: string;
  run_id: string;
  base_workspace: string;
  project_root: string;
  project_shared: string;
  workspace: string;
  workspace_path: string;
  legacy: boolean;
  /** "thread" = private per-session run, "project" = shared project run, "legacy" = pre-project root. */
  workspace_mode: string;
  created_at: string;
}

export function projectSlug(projectId: string): string;
export function taskRunId(threadId: string): string;
export function projectRunId(projectId: string): string;
export function bindingPath(threadId: string, base: string): string;
export function bindingFor(
  base: string,
  threadId: string,
  projectId: string,
  createdAt: string,
  options?: { legacy?: boolean; shared?: boolean }
): Promise<WorkspaceBinding | null>;
export function getPortableBinding(threadId: string, base: string, legacyDirectory: string): Promise<WorkspaceBinding | null>;
export function publishWorkspaceBinding(binding: WorkspaceBinding): Promise<WorkspaceBinding>;
