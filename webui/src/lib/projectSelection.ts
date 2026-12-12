// Project selection for conversations, persisted in localStorage.
//
// A pending new chat remembers the project its first message (or file upload)
// will bind to. Once a conversation is created its binding is fixed, so the
// stored value only ever drives the *next* conversation; existing threads
// report their project through their workspace binding instead.

const STORAGE_KEY = "jw-active-project";
const DEFAULT_PROJECT_ID = "default";

export function getActiveProjectId(): string {
  if (typeof window === "undefined") return DEFAULT_PROJECT_ID;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && typeof raw === "string" && raw.trim()) return raw.trim();
  } catch {
    // Corrupt/unavailable storage → fall back to the default project.
  }
  return DEFAULT_PROJECT_ID;
}

export function setActiveProjectId(projectId: string): void {
  if (typeof window === "undefined") return;
  try {
    if (projectId && projectId !== DEFAULT_PROJECT_ID) {
      localStorage.setItem(STORAGE_KEY, projectId);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Quota/private-mode failures are non-fatal — the picker still works
    // in-memory for this page load.
  }
}

/** Derive the project id from a workspace path shaped like
 * `.../projects/<id>/runs/<run>`. Returns null for legacy/root workspaces. */
export function projectIdFromWorkspacePath(
  workspace: string | null | undefined
): string | null {
  if (!workspace) return null;
  const match = workspace.match(/(?:^|[\\/])projects[\\/]([^\\/]+)[\\/]runs[\\/]/);
  return match?.[1] ?? null;
}
