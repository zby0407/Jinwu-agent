export interface ProjectRow {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  runs: number;
  isDefault: boolean;
}

export class ProjectStoreError extends Error {
  status: number;
  constructor(status: number, message: string);
}

export const PROJECT_ID_RE: RegExp;
export const DEFAULT_PROJECT_ID: string;
export const BINDINGS_DIRECTORY: string;
export const MAX_PROJECT_NAME_LENGTH: number;
export const MAX_PROJECT_DESCRIPTION_LENGTH: number;

export function hasControlChar(value: string): boolean;
export function deriveProjectId(name: string): string;
export function listProjects(base: string): Promise<ProjectRow[]>;
export function createProject(
  base: string,
  input: { name: string; id?: string; description?: string }
): Promise<ProjectRow>;
export function updateProject(
  base: string,
  projectId: string,
  patch: { name?: string; description?: string }
): Promise<ProjectRow>;
export function deleteProject(
  base: string,
  projectId: string
): Promise<{
  deleted: boolean;
  id: string;
  removedBindings: number;
  threadIds: string[];
}>;
