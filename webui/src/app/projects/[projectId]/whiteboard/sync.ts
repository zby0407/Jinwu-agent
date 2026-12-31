import {
  CaptureUpdateAction,
  exportToBlob,
  hashElementsVersion,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  elementsForSave,
  fetchBoard,
  mergeScenes,
  type BoardData,
  type Delivery,
  type Scene,
} from "@/lib/whiteboard";

import { isComment } from "./annotations";

export type Comments = Scene["elements"];
export interface Status {
  text: string;
  revision?: number;
  error?: string;
  retry?: () => void;
  resolve?: (choice: "local" | "remote") => void;
}

function key(scene: Scene) {
  return (
    hashElementsVersion(scene.elements) +
    ":" +
    scene.elements.length +
    ":" +
    scene.appState.viewBackgroundColor
  );
}

export function restoreCanvas(scene: Scene) {
  return restoreElements(
    scene.elements.filter((el) => !isComment(el)),
    null,
    {
      refreshDimensions: true,
      repairBindings: true,
    }
  );
}

export function fitBoard(api: ExcalidrawImperativeAPI, animate = false) {
  const elements = api.getSceneElements();
  if (elements.length)
    api.scrollToContent(elements, {
      fitToViewport: true,
      maxZoom: 1,
      viewportZoomFactor: 0.96,
      canvasOffsets: { left: 10, right: 10, top: 82, bottom: 60 },
      animate,
    });
}

export function syncBoard(
  api: ExcalidrawImperativeAPI,
  url: string,
  initial: BoardData,
  report: (status: Status) => void,
  select: (ids: string) => void,
  onSaved: (data: BoardData) => void,
  showComments: (comments: Comments) => void
) {
  let saved = initial;
  let comments = initial.elements.filter(isComment);
  showComments(comments);
  let displayed: Scene | undefined;
  let dirty = false;
  let busy = false;
  let paused = false;
  let stopped = false;
  let applying = false;
  let pointer = false;
  let lastKey = "";
  let saveTimer: number;
  let previewTimer: number;

  function current(): Scene {
    return {
      elements: [...api.getSceneElements(), ...comments],
      files: api.getFiles(),
      appState: { viewBackgroundColor: api.getAppState().viewBackgroundColor },
    };
  }
  function editing() {
    const state = api.getAppState();
    return (
      pointer ||
      state.newElement ||
      state.editingTextElement ||
      state.isResizing ||
      state.isLoading
    );
  }
  function synced() {
    const revision = saved.revision;
    const text =
      saved.author === "agent" ? "金乌已更新" : revision ? "已同步" : "已连接";
    report({ text: text + " · v" + revision, revision });
    window.clearTimeout(previewTimer);
    if (!api.getSceneElements().length) return;
    const preview = async () => {
      if (stopped || paused || dirty || revision !== saved.revision) return;
      if (editing()) {
        previewTimer = window.setTimeout(preview, 500);
        return;
      }
      try {
        const png = await exportToBlob({
          elements: api.getSceneElements(),
          files: api.getFiles(),
          mimeType: "image/png",
          appState: {
            ...saved.appState,
            exportWithDarkMode: false,
            exportBackground: true,
            exportEmbedScene: false,
          },
          maxWidthOrHeight: 1600,
          exportPadding: 24,
        });
        if (!dirty && !stopped && revision === saved.revision) {
          await fetchBoard(url + "?revision=" + revision, {
            method: "POST",
            body: png,
          });
        }
      } catch {
        if (!stopped && !dirty && revision === saved.revision) {
          report({
            text,
            revision,
            error: "场景已保存，金乌暂时无法读取图片预览。",
            retry: synced,
          });
        }
      }
    };
    previewTimer = window.setTimeout(preview, 350);
  }

  // The SDK registers its font subsets after restoring initialData. Measure
  // again with the loaded fonts, without recording a user edit or recentering.
  async function remeasure() {
    await document.fonts.ready;
    if (stopped || editing() || paused || dirty || !displayed) return;
    const currentScene = current();
    if (key(currentScene) !== key(displayed)) return;
    const elements = restoreCanvas(currentScene);
    applying = true;
    try {
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      displayed = structuredClone(current());
      lastKey = key(displayed);
      synced();
    } finally {
      applying = false;
    }
  }

  function changed() {
    const state = api.getAppState();
    if (stopped || applying || state.isLoading) return;
    select(Object.keys(state.selectedElementIds).join(","));
    const scene = current();
    // Excalidraw changes the viewport and selection without changing scene data.
    const nextKey = key(scene);
    if (!displayed) {
      displayed = structuredClone(scene);
      lastKey = nextKey;
      fitBoard(api);
      if (scene.elements.some((el) => el.type === "text"))
        requestAnimationFrame(() => void remeasure());
      synced();
      return;
    }
    if (nextKey === lastKey) return;
    lastKey = nextKey;
    dirty = nextKey !== key(displayed);
    if (paused) return;
    if (dirty) schedule();
    else synced();
  }

  function schedule() {
    report({ text: "正在保存…" });
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void sync(), 350);
  }

  function receive(remote: BoardData, choice?: "local" | "remote") {
    if (!displayed || stopped || editing()) return;
    const result = dirty
      ? mergeScenes(saved, displayed, current(), remote, choice)
      : remote;
    if (!result) {
      paused = true;
      report({
        text: "有冲突",
        error: "同一处内容被同时修改。其他位置的改动会自动合并。",
        resolve: (side) => {
          paused = false;
          receive(remote, side);
        },
      });
      return;
    }
    const remoteElements = restoreCanvas(remote);
    const elements = result === remote ? remoteElements : restoreCanvas(result);
    const remoteComments = remote.elements.filter(isComment);
    applying = true;
    try {
      api.addFiles(Object.values(result.files));
      api.updateScene({
        elements,
        appState: result.appState,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      comments = result.elements.filter(isComment);
      showComments(comments);
      saved = remote;
      onSaved(saved);
      displayed = structuredClone({
        ...remote,
        elements: [...remoteElements, ...remoteComments],
      });
      lastKey = key(current());
      dirty = lastKey !== key(displayed);
      if (dirty) schedule();
      else synced();
    } finally {
      applying = false;
    }
  }

  async function sync() {
    if (!displayed || paused || busy || stopped || editing()) return;
    busy = true;
    try {
      if (dirty) {
        // Excalidraw can mutate elements in place while the request is in flight.
        const sent = structuredClone(current());
        const elements = elementsForSave(saved, displayed, sent);
        const ids = new Set(
          sent.elements.flatMap((el) =>
            el.type === "image" ? [el.fileId] : []
          )
        );
        const files = Object.fromEntries(
          Object.entries(sent.files).filter(([, file]) => ids.has(file.id))
        );
        const response = await fetchBoard(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            revision: saved.revision,
            elements,
            files,
            background: sent.appState.viewBackgroundColor,
          }),
        });
        if (stopped) return;
        if (response.status !== 409) {
          const { revision, stamp, attribution, deliveries } =
            await response.json();
          saved = {
            ...saved,
            ...sent,
            elements,
            attribution,
            deliveries,
            files,
            revision,
            stamp,
            author: "human",
          };
          onSaved(saved);
          displayed = sent;
          dirty = key(current()) !== key(sent);
          if (dirty) schedule();
          else synced();
          return;
        }
      }
      const response = await fetchBoard(url + "?since=" + saved.stamp);
      if (response.status !== 204) receive(await response.json());
      else if (dirty) schedule();
    } catch (err) {
      if (stopped) return;
      paused = true;
      report({
        text: dirty ? "未保存" : "同步暂停",
        error: err instanceof Error ? err.message : "无法同步白板。",
        retry: () => {
          paused = false;
          if (!dirty) synced();
          void sync();
        },
      });
    } finally {
      busy = false;
    }
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    if (dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  }
  const offChange = api.onChange(changed);
  const offDown = api.onPointerDown(() => {
    pointer = true;
  });
  const offUp = api.onPointerUp(() => {
    pointer = false;
  });
  const interval = window.setInterval(() => void sync(), 1500);
  const first = requestAnimationFrame(changed);
  window.addEventListener("beforeunload", beforeUnload);
  return {
    acknowledge(ids: string[], receipt: Delivery) {
      const deliveries = { ...saved.deliveries };
      for (const id of ids) deliveries[id] = receipt;
      saved = { ...saved, deliveries };
      onSaved(saved);
    },
    changeComments(update: (prev: Comments) => Comments) {
      comments = [...update(comments)];
      showComments(comments);
      changed();
    },
    stop() {
      stopped = true;
      offChange();
      offDown();
      offUp();
      cancelAnimationFrame(first);
      window.clearInterval(interval);
      window.clearTimeout(saveTimer);
      window.clearTimeout(previewTimer);
      window.removeEventListener("beforeunload", beforeUnload);
    },
  };
}
