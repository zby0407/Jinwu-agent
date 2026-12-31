import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";

export interface Scene {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  appState: { viewBackgroundColor: string };
}

export type BoardAuthor = "human" | "agent" | "unknown";

export interface Attribution {
  createdBy: BoardAuthor;
  lastEditedBy: BoardAuthor;
  editedRevision: number;
}

export interface Delivery {
  threadId: string;
  turnId: string;
  sentAt: number;
}

export interface BoardData extends Scene {
  deliveries?: Record<string, Delivery>;
  attribution?: Record<string, Attribution>;
  revision: number;
  stamp: string;
  author: string;
  name: string;
}

export async function fetchBoard(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  if (!response.ok && response.status !== 409) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "白板连接中断，请重试。");
  }
  return response;
}

function same(a?: ExcalidrawElement, b?: ExcalidrawElement) {
  return a?.versionNonce === b?.versionNonce && a?.version === b?.version;
}

// Loading an Excalidraw scene fills in defaults, measures text, and can
// change indices. Preserve the server's exact objects for untouched marks.
export function elementsForSave(saved: Scene, displayed: Scene, sent: Scene) {
  const baseline = new Map(displayed.elements.map((el) => [el.id, el]));
  const raw = new Map(saved.elements.map((el) => [el.id, el]));
  return sent.elements.map((el) =>
    same(baseline.get(el.id), el) ? raw.get(el.id) ?? el : el
  );
}

// The SDK may assign indices to imported elements, so compare local edits to
// the displayed baseline and remote edits to the original saved elements.
export function mergeScenes(
  saved: Scene,
  displayed: Scene,
  local: Scene,
  remote: Scene,
  choice?: "local" | "remote"
): Scene | null {
  const byId = (scene: Scene) =>
    new Map(scene.elements.map((el) => [el.id, el]));
  const before = byId(displayed);
  const original = byId(saved);
  const current = byId(local);
  const merged = byId(remote);
  const ids = new Set([...before.keys(), ...current.keys()]);
  for (const id of ids) {
    const mine = current.get(id);
    if (same(before.get(id), mine)) continue;
    if (
      !same(original.get(id), merged.get(id)) &&
      !same(mine, merged.get(id))
    ) {
      if (!choice) return null;
      if (choice === "remote") continue;
    }
    if (mine) merged.set(id, mine);
    else merged.delete(id);
  }
  let appState = remote.appState;
  if (
    local.appState.viewBackgroundColor !==
    displayed.appState.viewBackgroundColor
  ) {
    const conflict =
      saved.appState.viewBackgroundColor !==
        remote.appState.viewBackgroundColor &&
      local.appState.viewBackgroundColor !==
        remote.appState.viewBackgroundColor;
    if (conflict && !choice) return null;
    if (!conflict || choice === "local") appState = local.appState;
  }
  return {
    elements: Array.from(merged.values()),
    files: { ...local.files, ...remote.files },
    appState,
  };
}
