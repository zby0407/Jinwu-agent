export interface WorkspaceGitCommit {
  hash: string;
  relativeTime: string;
  subject: string;
}
export interface WorkspaceGitStatus {
  enabled: boolean;
  reason?: string;
  branch?: string;
  changedFiles?: number;
  clean?: boolean;
  commits?: WorkspaceGitCommit[];
  lastCommit?: WorkspaceGitCommit | null;
}
export function parseGitStatusPorcelain(text: string): {
  branch: string;
  changedFiles: number;
  clean: boolean;
};
export function parseGitLog(text: string): WorkspaceGitCommit[];
export function readWorkspaceGitStatus(
  workspaceDir: string
): Promise<WorkspaceGitStatus>;
