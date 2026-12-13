export interface GitRefBadge {
  name: string;
  kind: "head" | "branch" | "tag" | "remote";
  current: boolean;
}

export interface GitBranchEntry {
  name: string;
  sha: string;
  kind: "branch" | "remote";
  current: boolean;
}

export interface GitGraphCommit {
  sha: string;
  shortSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authoredAt: string;
  relativeTime: string;
  refs: GitRefBadge[];
  subject: string;
  isHead: boolean;
}

export interface GitGraphPayload {
  enabled: boolean;
  reason?: string;
  branch?: string;
  head?: string | null;
  clean?: boolean;
  changedFiles?: number;
  branches?: GitBranchEntry[];
  experiments?: GitExperiment[];
  commits?: GitGraphCommit[];
  truncated?: boolean;
}

export interface ExperimentLedgerEntry {
  schema_version: number;
  event: string;
  recorded_at: string;
  name?: string;
  branch?: string;
  hypothesis?: string;
  changed_variables?: string[];
  data_fingerprint?: string;
  metrics?: Record<string, unknown>;
  status?: string;
  reason?: string;
  tag?: string;
  commit?: string;
  artifacts?: string[];
  summary?: string;
  thread_id?: string;
  run_id?: string;
  agent?: string;
}

export interface GitExperiment {
  name: string;
  branch: string;
  hypothesis: string;
  metrics: Record<string, unknown>;
  status: "active" | "promoted" | "archived";
  reason?: string;
  diff: { summary: string; files: { status: string; path: string }[]; files_changed: number };
}

export interface GitCommitFileChange {
  path: string;
  oldPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface GitCommitDetail {
  sha: string;
  shortSha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authoredAt: string;
  relativeTime: string;
  refs: GitRefBadge[];
  subject: string;
  body: string;
  stats: {
    filesChanged: number;
    additions: number;
    deletions: number;
  };
  files: GitCommitFileChange[];
  diff: string;
  diffTruncated: boolean;
}

export interface GitGraphLaneLine {
  lane: number;
  color: string;
}

export interface GitGraphEdge {
  fromLane: number;
  toLane: number;
  color: string;
  isMerge: boolean;
}

export interface GitGraphIncomingMerge {
  fromLane: number;
  toLane: number;
  color: string;
}

export interface GitGraphRow<T extends { sha: string; parents?: string[] } = GitGraphCommit> {
  commit: T;
  lane: number;
  color: string;
  topLines: GitGraphLaneLine[];
  bottomLines: GitGraphLaneLine[];
  edges: GitGraphEdge[];
  incomingMerges: GitGraphIncomingMerge[];
}

export interface GitGraphLayout<T extends { sha: string; parents?: string[] } = GitGraphCommit> {
  rows: GitGraphRow<T>[];
  maxLane: number;
}

export interface ParsedDiffLine {
  kind: "hunk" | "add" | "del" | "context" | "meta";
  text: string;
}

export interface ParsedDiffSection {
  path: string;
  lines: ParsedDiffLine[];
}

export const LANE_COLORS: string[];
export function laneColor(lane: number): string;
export function computeGitGraphLayout<T extends { sha: string; parents?: string[] }>(
  commits: T[]
): GitGraphLayout<T>;
export function parseUnifiedDiff(rawDiff: string): ParsedDiffSection[];
