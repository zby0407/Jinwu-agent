import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  getCommonBounds,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BoardData } from "@/lib/whiteboard";

export type Reference =
  | { kind: "file"; name: string; path: string }
  | { kind: "thread"; name: string; threadId: string };
export type Draft = {
  text: string;
  targetIds: string[];
  reference?: Reference;
};
type Position = { x: number; y: number };

function referenceLink(project: string, ref: Reference) {
  if (ref.kind === "thread")
    return "/?threadId=" + encodeURIComponent(ref.threadId);
  return (
    `/be/api/projects/${encodeURIComponent(project)}/files/content?` +
    new URLSearchParams({ path: ref.path, download: "1" })
  );
}

export function isComment(el: ExcalidrawElement) {
  const meta = el.customData?.jw;
  return (
    el.type === "text" && meta?.pinned === true && Array.isArray(meta.targetIds)
  );
}

export function commentTargets(el: ExcalidrawElement): string[] {
  return isComment(el)
    ? el.customData?.jw.targetIds.filter(
        (id: unknown) => typeof id === "string"
      )
    : [];
}

export function makeComment(
  api: ExcalidrawImperativeAPI,
  project: string,
  draft: Draft
) {
  const { reference, targetIds } = draft;
  const targets = api
    .getSceneElements()
    .filter((el) => targetIds.includes(el.id));
  if (targets.length !== targetIds.length)
    throw new Error("选区已发生变化，请重新选择。");
  const [, y, right] = getCommonBounds(targets);
  // Store each contribution as an independent, editable scene record. The UI
  // renders a pin at the current bounds of its targets instead of flowing text.
  return convertToExcalidrawElements([
    {
      type: "text",
      x: right + 12,
      y,
      text: draft.text || reference?.name || "",
      fontSize: 18,
      strokeColor: "#a44b10",
      link: reference ? referenceLink(project, reference) : null,
      customData: {
        jw: {
          ...(reference ?? { kind: "note" }),
          targetIds,
          pinned: true,
          createdAt: Date.now(),
        },
      },
    },
  ])[0];
}

export function insertNote(
  api: ExcalidrawImperativeAPI,
  project: string,
  draft: Draft,
  point?: Position
) {
  const { reference, targetIds } = draft;
  const scene = api.getSceneElements();
  const targets = scene.filter((el) => targetIds.includes(el.id));
  const title = reference
    ? (reference.kind === "file" ? "文件 · " : "会话 · ") + reference.name
    : "";
  const text = [title, draft.text].filter(Boolean).join("\n");
  const [left, top, right, bottom] = getCommonBounds(targets);
  const position = point ?? { x: right + 32, y: top };
  const [created] = convertToExcalidrawElements([
    {
      type: "text",
      ...position,
      text,
      fontSize: 20,
      fontFamily: 5,
      strokeColor: reference ? "#1864ab" : "#a44b10",
      link: reference ? referenceLink(project, reference) : null,
      customData: { jw: { ...(reference ?? { kind: "note" }), targetIds } },
    },
  ]);
  const note =
    created.type === "text" && created.width > 340
      ? restoreElements([{ ...created, width: 340, autoResize: false }], null, {
          refreshDimensions: true,
          repairBindings: true,
        })[0]
      : created;
  // Try nearby empty space before extending the board. Never move existing marks.
  let placed = note;
  if (!point) {
    const options = [
      position,
      { x: left, y: bottom + 28 },
      { x: left, y: top - note.height - 28 },
      { x: left - note.width - 32, y: top },
    ];
    const free = options.find((p) =>
      scene.every(
        (el) =>
          el.x + el.width + 8 < p.x ||
          el.x > p.x + note.width + 8 ||
          el.y + el.height + 8 < p.y ||
          el.y > p.y + note.height + 8
      )
    );
    placed = {
      ...note,
      ...(free ?? { x: getCommonBounds(scene)[2] + 32, y: top }),
    };
  }
  api.setActiveTool({ type: "selection" });
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), placed],
    appState: { selectedElementIds: { [placed.id]: true } },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  if (!point) api.scrollToContent([...targets, placed], { animate: true });
}

const authorLabel = { human: "我", agent: "金乌", unknown: "来源未知" };
export function authorship(data: BoardData, ids: string[]) {
  const descriptions = new Set(
    ids.map((id) => {
      const actor = data.attribution?.[id];
      if (!actor) return "来源未知";
      const { createdBy, lastEditedBy } = actor;
      const label =
        createdBy === "unknown" ? "来源未知" : authorLabel[createdBy] + "创建";
      return (
        label +
        (lastEditedBy !== createdBy
          ? " · " + authorLabel[lastEditedBy] + "修改"
          : "")
      );
    })
  );
  return descriptions.size === 1
    ? descriptions.values().next().value
    : `选中 ${ids.length} 项 · 多种来源`;
}
