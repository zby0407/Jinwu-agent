export type WorkspaceMentionFile = {
  path: string;
  name: string;
  ext: string;
  size: number;
};

function fuzzyScore(query: string, candidate: string): number {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  const filename = c.split("/").pop() || c;
  if (!q) return 1;
  if (filename.startsWith(q)) return 150 + q.length;
  if (filename.includes(q)) return 100;
  if (c.includes(q)) return Math.max(40, 80 - candidate.split("/").length * 5);
  return 0;
}

export function filterWorkspaceMentionFiles(
  files: WorkspaceMentionFile[],
  query: string,
  limit = 12
): WorkspaceMentionFile[] {
  const sorted = [...files].sort((a, b) => {
    const depth = a.path.split("/").length - b.path.split("/").length;
    return depth || a.path.localeCompare(b.path, undefined, { sensitivity: "base" });
  });
  if (!query) return sorted.slice(0, limit);
  return sorted
    .map((file) => ({ file, score: fuzzyScore(query, file.path) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path))
    .slice(0, limit)
    .map((entry) => entry.file);
}

export function formatWorkspaceFileMention(path: string): string {
  // The runtime's bare file token is ASCII. Quote Chinese filenames too,
  // including a file whose whole name happens to be an expert's name.
  return /[^A-Za-z0-9._~/\\:-]/.test(path) ? `@"${path}"` : `@${path}`;
}

export function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
