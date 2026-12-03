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
  created_at: string;
}

export function projectSlug(projectId: string): string;
export function taskRunId(threadId: string): string;
export function bindingPath(threadId: string, base: string): string;
export function bindingFor(base: string, threadId: string, projectId: string, createdAt: string, legacy?: boolean): Promise<WorkspaceBinding | null>;
export function getPortableBinding(threadId: string, base: string, legacyDirectory: string): Promise<WorkspaceBinding | null>;
export function publishWorkspaceBinding(binding: WorkspaceBinding): Promise<WorkspaceBinding>;
