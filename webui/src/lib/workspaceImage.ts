export interface ResolvedWorkspaceImage {
  src: string;
  workspacePath?: string;
  external: boolean;
}

const WORKSPACE_FILE_API = "/api/workspace/file";

function decodePathPreservingFallback(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function localPathFromSrc(rawSrc: string): string | null {
  let value = rawSrc.trim();
  if (!value) return null;

  if (/^file:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      value = value.replace(/^file:\/\//i, "");
    }
  } else if (/^sandbox:/i.test(value)) {
    value = value.replace(/^sandbox:\/?/i, "/");
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return null;
  }

  value = decodePathPreservingFallback(value);
  const runsMatch = value.match(/\/runs\/[^/]+\/(.+)$/);
  if (runsMatch) value = runsMatch[1];

  value = value.replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!value || value.split("/").some((segment) => segment === "..")) {
    return null;
  }
  return value;
}

export function resolveWorkspaceImage(
  src: string | undefined,
  threadId: string | undefined
): ResolvedWorkspaceImage | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return { src: trimmed, external: true };
  }

  // Same-origin data/blob URLs or backend proxy paths (/be/..., /api/...)
  if (
    /^data:image\//i.test(trimmed) ||
    /^blob:/i.test(trimmed) ||
    trimmed.startsWith("/be/")
  ) {
    return { src: trimmed, external: false };
  }

  if (
    trimmed === WORKSPACE_FILE_API ||
    trimmed.startsWith(`${WORKSPACE_FILE_API}?`)
  ) {
    const queryIndex = trimmed.indexOf("?");
    const params = new URLSearchParams(
      queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : ""
    );
    const path = params.get("path") ?? undefined;
    return { src: trimmed, workspacePath: path, external: false };
  }

  const rel = localPathFromSrc(trimmed);
  if (!rel) return null;
  const params = new URLSearchParams({ path: rel });
  if (threadId) params.set("threadId", threadId);
  return {
    src: `${WORKSPACE_FILE_API}?${params.toString()}`,
    workspacePath: rel,
    external: false,
  };
}

export function workspaceImageFileName(path: string): string {
  const clean = path.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  return clean.slice(clean.lastIndexOf("/") + 1) || clean;
}
