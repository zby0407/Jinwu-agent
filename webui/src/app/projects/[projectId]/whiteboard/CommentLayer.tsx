"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import {
  getCommonBounds,
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI as Editor } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { MessageSquareText } from "@/components/kubai-icons";
import type { BoardData } from "@/lib/whiteboard";
import { commentTargets, type Draft } from "./annotations";
import { Composer } from "./Collaborate";
import styles from "./board.module.css";

type Point = { x: number; y: number };
export type Box = { left: number; top: number; right: number; bottom: number };
type Elements = readonly ExcalidrawElement[];

function box(a: Point, b: Point): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

function bounds(api: Editor, elements: Elements) {
  const [x, y, right, bottom] = getCommonBounds(elements);
  const state = api.getAppState();
  return box(
    sceneCoordsToViewportCoords({ sceneX: x, sceneY: y }, state),
    sceneCoordsToViewportCoords({ sceneX: right, sceneY: bottom }, state)
  );
}

function hit(el: ExcalidrawElement, point: Point, margin: number) {
  const cx = el.x + el.width / 2,
    cy = el.y + el.height / 2;
  const dx = point.x - cx,
    dy = point.y - cy;
  const cos = Math.cos(el.angle),
    sin = Math.sin(el.angle);
  const x = dx * cos + dy * sin,
    y = dy * cos - dx * sin;
  // A diagonal, curved stroke or arrow must not swallow clicks on the
  // surrounding drawing just because it has a large bounding rectangle.
  if (el.type === "arrow" || el.type === "line" || el.type === "freedraw") {
    const px = x + cx - el.x,
      py = y + cy - el.y;
    return el.points.some(([bx, by], i, points) => {
      const [ax, ay] = points[Math.max(i - 1, 0)];
      const vx = bx - ax,
        vy = by - ay;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)
        )
      );
      return (
        Math.hypot(px - ax - t * vx, py - ay - t * vy) <=
        margin + el.strokeWidth / 2
      );
    });
  }
  const u = Math.abs(x) / (el.width / 2 + margin);
  const v = Math.abs(y) / (el.height / 2 + margin);
  if (el.type === "ellipse") return u * u + v * v <= 1;
  if (el.type === "diamond") return u + v <= 1;
  return u <= 1 && v <= 1;
}

function pick(api: Editor, start: Point, end: Point) {
  const elements = api.getSceneElements();
  const state = api.getAppState();
  const margin = 4 / state.zoom.value;
  const scene = (point: Point) =>
    viewportCoordsToSceneCoords({ clientX: point.x, clientY: point.y }, state);
  if (Math.hypot(start.x - end.x, start.y - end.y) <= 5) {
    const point = scene(end);
    const target = [...elements].reverse().find((el) => hit(el, point, margin));
    return target ? [target.id] : [];
  }
  const area = box(scene(start), scene(end));
  return elements
    .filter((el) => {
      const [l, t, r, b] = getCommonBounds([el]);
      return (
        l >= area.left - margin &&
        t >= area.top - margin &&
        r <= area.right + margin &&
        b <= area.bottom + margin
      );
    })
    .map((el) => el.id);
}

function Highlight({ rect, drag = false }: { rect: Box; drag?: boolean }) {
  return (
    <div
      className={drag ? styles.marquee : styles.highlight}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
      }}
    />
  );
}

const key = (ids: string[]) => JSON.stringify([...ids].sort());

export function CommentLayer({
  api,
  board,
  project,
  active,
  comments,
  targets,
  select,
  post,
  remove,
}: {
  api: Editor;
  board: BoardData;
  project: string;
  active: boolean;
  comments: Elements;
  targets: string[];
  select: (ids: string[]) => void;
  post: (draft: Draft) => void;
  remove: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Box>();
  const [, refresh] = useReducer((x) => x + 1, 0);
  const [hover, setHover] = useState<string[]>([]);
  useEffect(() => {
    if (!comments.length && !active && !targets.length) return;
    let frame = 0;
    const off = api.onChange(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    });
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [api, active, comments.length, targets.length]);

  useEffect(() => {
    if (!active) return;
    const canvas = root.current!.parentElement!;
    let start: Point | undefined;
    let pointer: number | undefined;
    const down = (e: PointerEvent) => {
      if (
        e.button !== 0 ||
        !e.isPrimary ||
        !(e.target instanceof HTMLCanvasElement)
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      canvas.setPointerCapture(e.pointerId);
      pointer = e.pointerId;
      start = { x: e.clientX, y: e.clientY };
      setHover([]);
    };
    const move = (e: PointerEvent) => {
      if (start && pointer === e.pointerId)
        setDrag(box(start, { x: e.clientX, y: e.clientY }));
      else if (
        e.target instanceof HTMLCanvasElement &&
        e.pointerType === "mouse"
      ) {
        const p = { x: e.clientX, y: e.clientY };
        const ids = pick(api, p, p);
        setHover((old) => (old[0] === ids[0] ? old : ids));
      } else setHover((old) => (old.length ? [] : old));
    };
    const cancel = () => {
      start = undefined;
      pointer = undefined;
      setDrag(undefined);
    };
    const up = (e: PointerEvent) => {
      if (!start || pointer !== e.pointerId) return;
      const ids = pick(api, start, { x: e.clientX, y: e.clientY });
      cancel();
      if (ids.length) select(ids);
    };
    canvas.addEventListener("pointerdown", down, true);
    canvas.addEventListener("pointermove", move, true);
    canvas.addEventListener("pointerup", up, true);
    canvas.addEventListener("lostpointercapture", cancel);
    return () => {
      cancel();
      setHover([]);
      canvas.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move, true);
      canvas.removeEventListener("pointerup", up, true);
      canvas.removeEventListener("lostpointercapture", cancel);
    };
  }, [api, active, select]);

  const elements = api.getSceneElements();
  const lookup = new Map(elements.map((el) => [el.id, el]));
  const find = (ids: string[]) => ids.flatMap((id) => lookup.get(id) ?? []);
  const groups = new Map<string, ExcalidrawElement[]>();
  for (const el of comments) {
    const id = key(commentTargets(el));
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(el);
  }
  const selected = find(targets);
  const history = groups.get(key(targets)) ?? [];
  const anchor = selected.length ? bounds(api, selected) : undefined;

  return (
    <div
      ref={root}
      className={styles.commentLayer}
    >
      {active && !targets.length && !drag && (
        <div className={styles.hint}>
          点击一个元素，或拖动框选多个元素 <kbd>Esc</kbd> 退出
        </div>
      )}
      {drag && active && (
        <Highlight
          rect={drag}
          drag
        />
      )}
      {(targets.length ? selected : find(hover)).map((el) => (
        <Highlight
          key={el.id}
          rect={bounds(api, [el])}
        />
      ))}
      {Array.from(groups.entries(), ([id, thread]) => {
        const ids = commentTargets(thread[0]);
        const linked = find(ids);
        if (!linked.length || id === key(targets)) return null;
        const rect = bounds(api, linked);
        const { offsetLeft, offsetTop, zoom } = api.getAppState();
        const scale = Math.min(1, Math.max(0.62, zoom.value + 0.22));
        return (
          <button
            key={id}
            className={styles.pin}
            style={{
              left:
                rect.right -
                offsetLeft +
                (linked.some((el) => el.link) ? 15 : 0),
              top: rect.top - offsetTop,
              transform: "scale(" + scale + ") translate(-8%, -80%)",
            }}
            aria-label={`查看 ${thread.length} 条批注`}
            title={thread[0].type === "text" ? thread[0].text : "查看批注"}
            onClick={() => select(ids)}
            onMouseEnter={() => setHover(ids)}
            onMouseLeave={() => setHover([])}
          >
            <MessageSquareText
              size={15}
              variant="outline"
            />
            {thread.length > 1 && thread.length}
          </button>
        );
      })}
      {targets.length > 0 && (
        <Composer
          project={project}
          initialMode="note"
          targets={targets}
          discussion={{
            anchor,
            history,
            board,
            remove,
            missing: targets.length !== selected.length,
          }}
          close={() => select([])}
          add={post}
        />
      )}
    </div>
  );
}
