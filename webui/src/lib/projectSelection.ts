// Project selection for conversations, persisted in localStorage.
//
// A pending new chat remembers the project its first message (or file upload)
// will bind to. Once a conversation is created its binding is fixed, so the
// stored value only ever drives the *next* conversation; existing threads
// report their project through their workspace binding instead.

const STORAGE_KEY = "jw-active-project";

export const DEFAULT_PROJECT_ID = "default";
export const ACTIVE_PROJECT_CHANGED_EVENT = "jw:active-project-changed";
export const PROJECTS_CHANGED_EVENT = "jw:projects-changed";
export const PROJECT_DELETED_EVENT = "jw:project-deleted";

const ASCII_PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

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
  const normalized = projectId?.trim() || DEFAULT_PROJECT_ID;
  if (typeof window === "undefined") return;
  try {
    if (normalized !== DEFAULT_PROJECT_ID) {
      localStorage.setItem(STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Quota/private-mode failures are non-fatal — the picker still works
    // in-memory for this page load.
  }
  window.dispatchEvent(
    new CustomEvent<{ projectId: string }>(ACTIVE_PROJECT_CHANGED_EVENT, {
      detail: { projectId: normalized },
    })
  );
}

export function notifyProjectsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PROJECTS_CHANGED_EVENT));
}

export function notifyProjectDeleted(
  projectId: string,
  deletedThreadIds: string[]
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<{ projectId: string; deletedThreadIds: string[] }>(
      PROJECT_DELETED_EVENT,
      { detail: { projectId, deletedThreadIds } }
    )
  );
}

/**
 * Preview the directory slug for an ASCII project name; returns null for
 * non-ASCII names (whose directory ID is hash-generated server-side).
 */
export function previewProjectDirectory(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || /[^\x20-\x7E]/.test(trimmed)) return null;
  const slug = trimmed
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 48)
    .replace(/[-._]+$/g, "");
  return ASCII_PROJECT_ID_RE.test(slug) ? slug : null;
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
