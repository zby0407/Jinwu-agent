"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { Check, MessageSquareText, Pencil, Trash2, X } from "@/components/kubai-icons";
import type { ArtifactNote, useArtifactComments } from "./useArtifactComments";

type Props = {
  comments: ReturnType<typeof useArtifactComments>;
  scroll: RefObject<HTMLDivElement | null>;
  target: { id: string } | null;
  onReveal: (target: null) => void;
};
type Hit = { note: ArtifactNote; line?: number };

// A single bounding box also covers unmarked text at the ends of wrapped lines.
function hitTest(notes: ArtifactNote[], x: number, y: number): Hit | null {
  for (let i = notes.length - 1; i >= 0; i--) {
    const rects = notes[i].range.getClientRects();
    for (let line = 0; line < rects.length; line++) {
      const r = rects[line];
      if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return { note: notes[i], line };
    }
  }
  return null;
}

function NoteBubble({ scroll, range, line, children, label }: Pick<Props, "scroll"> & {
  range: Range; line?: number; children: ReactNode; label: string;
}) {
  const bubble = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = bubble.current;
    const paper = scroll.current;
    if (!card || !paper) return;
    const editor = card.querySelector("textarea");
    if (editor) {
      const rect = range.getBoundingClientRect();
      const bounds = paper.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
        paper.scrollTop += rect.top - bounds.top - Math.max(8, (bounds.height - rect.height) / 2);
      }
      editor.focus({ preventScroll: true });
    }
    function place() {
      if (!card || !paper) return;
      const bounds = paper.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const rects = Array.from(range.getClientRects()).filter(r => r.height && r.width);
      const visible = rects.filter(r => r.top < bounds.bottom && r.bottom > bounds.top);
      const anchor = rects[line ?? -1] ?? visible.at(-1) ?? range.getBoundingClientRect();
      const first = visible[0] ?? anchor;
      const last = visible.at(-1) ?? anchor;
      const gap = 10;
      const height = card.offsetHeight;
      const width = card.offsetWidth;
      const above = first.top - bounds.top;
      const below = bounds.bottom - last.bottom;
      // Keep short selections entirely visible. For a selection taller than
      // the viewport, anchor to the actual line under the pointer.
      const fits = Math.max(above, below) >= height + gap * 2;
      const nearerTop = anchor.top - first.top < last.bottom - anchor.bottom;
      // A jump from chat has no hovered line. Prefer the space below the
      // selection in that case, leaving the report heading in view.
      const up = fits
        ? below < height + gap * 2 || (line !== undefined && nearerTop && above >= height + gap * 2)
        : anchor.top - bounds.top > bounds.bottom - anchor.bottom;
      const edge = fits ? (up ? first : last) : anchor;
      const x = (edge.left + edge.right) / 2 - bounds.left;
      const y = (up ? edge.top - gap - height : edge.bottom + gap) - bounds.top;
      const left = Math.max(gap, Math.min(x - width / 2, bounds.width - width - gap));
      card.style.left = left + "px";
      card.style.top = Math.max(gap, Math.min(y, bounds.height - height - gap)) + "px";
      card.style.setProperty("--arrow-x", Math.max(18, Math.min(width - 18, x - left)) + "px");
      card.dataset.side = up ? "above" : "below";
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(card);
    observer.observe(paper);
    if (paper.firstElementChild) observer.observe(paper.firstElementChild);
    paper.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      paper.removeEventListener("scroll", place, true);
    };
  }, [scroll, range, line]);

  return <div ref={bubble} className="art-note-popover" role="dialog" aria-label={label}>
    <div className="art-note-body">{children}</div>
  </div>;
}

const statusLabel = { sent: "已发送", sending: "发送中", queued: "排队中", failed: "发送失败" };

function SavedNote({ comments, scroll, target, onReveal }: Props) {
  const { marked, notes, edit, remove } = comments;
  const [hit, setHit] = useState<Hit | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const jumpTop = useRef<number | null>(null);
  useEffect(() => {
    if (!target) return;
    // Wait for the tab to become visible, the report to render and the
    // reader's own initial scroll reset to finish.
    const frame = requestAnimationFrame(() => {
      const paper = scroll.current;
      const note = marked.find(n => n.sent?.id === target.id);
      onReveal(null);
      if (!paper || !note) {
        toast.warning("已打开对应版本，未能唯一定位这段原文。");
        return;
      }
      const bounds = paper.getBoundingClientRect();
      const first = note.range.getBoundingClientRect();
      paper.scrollTop += first.top - bounds.top - bounds.height / 3;
      jumpTop.current = paper.scrollTop;
      setHit({ note });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, marked, scroll, onReveal]);
  useEffect(() => {
    const paper = scroll.current;
    const area = paper?.parentElement;
    if (!paper || !area) return;
    let timer: number | undefined;
    const cancel = () => { window.clearTimeout(timer); timer = undefined; };
    const hide = () => { cancel(); jumpTop.current = null; setHit(null); };
    const scrolled = () => {
      if (paper.scrollTop !== jumpTop.current) hide();
      jumpTop.current = null;
    };
    const leave = (event?: PointerEvent) => {
      if (event?.pointerType === "touch" || !preview.current) return;
      timer ??= window.setTimeout(hide, 180);
    };
    const inspect = (event: MouseEvent) => {
      if (preview.current?.contains(event.target as Node)) {
        cancel();
        return;
      }
      if (event.buttons || !window.getSelection()?.isCollapsed) return hide();
      const next = hitTest(marked, event.clientX, event.clientY);
      if (!next) return leave();
      cancel();
      setHit(previous => previous?.note === next.note ? previous : next);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "touch") inspect(event);
    };
    const outside = (event: PointerEvent) => {
      if (!preview.current?.contains(event.target as Node)) hide();
    };
    area.addEventListener("pointermove", move);
    area.addEventListener("pointerleave", leave);
    area.addEventListener("click", inspect);
    paper.addEventListener("scroll", scrolled, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      cancel();
      area.removeEventListener("pointermove", move);
      area.removeEventListener("pointerleave", leave);
      area.removeEventListener("click", inspect);
      paper.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [marked, scroll]);

  useEffect(() => {
    if (!hit) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setHit(null);
    };
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [hit]);

  if (!hit) return null;
  const note = hit.note.sent ? marked.find(n => n.sent?.id === hit.note.sent?.id) : hit.note;
  if (!note || !marked.includes(note)) return null;
  const number = note.sent?.number ?? notes.indexOf(note) + 1;
  return <div ref={preview}>
    <NoteBubble range={note.range} line={hit.line} scroll={scroll} label={"批注 " + number}>
      <div className="art-note-head">
        <MessageSquareText variant="outline" size={15} />
        <span className="art-grow">批注 {number}{note.sent && " · " + statusLabel[note.sent.status]}</span>
        {note.sent ? (
          <button type="button" className="art-icon" aria-label="收起批注" onClick={() => setHit(null)}>
            <X variant="outline" size={15} />
          </button>
        ) : <>
          <button type="button" className="art-icon" aria-label={"编辑批注 " + number} title="编辑批注" onClick={() => edit(note)}>
            <Pencil variant="outline" size={15} />
          </button>
          <button type="button" className="art-icon" aria-label={"删除批注 " + number} title="删除批注" onClick={() => { setHit(null); remove(note); }}>
            <Trash2 variant="outline" size={15} />
          </button>
        </>}
      </div>
      <p className="art-note-text">{note.text}</p>
    </NoteBubble>
  </div>;
}

export function ArtifactNotePopover(props: Props) {
  const { comments, scroll } = props;
  const { draft, edit, save } = comments;
  const draftRange = draft?.range;
  const lastDraft = useRef<Range | undefined>(undefined);

  // The first saved note can introduce a send bar on attachment-free reports.
  // Keep the marked line visible when this happens at the end of the page.
  useLayoutEffect(() => {
    const previous = lastDraft.current;
    lastDraft.current = draftRange;
    const paper = scroll.current;
    if (!previous || draftRange || !paper || comments.notes[0]?.range !== previous) return;
    const bottom = previous.getBoundingClientRect().bottom;
    const bounds = paper.getBoundingClientRect();
    if (bottom > bounds.bottom && bottom < bounds.bottom + 80) paper.scrollTop += bottom - bounds.bottom + 10;
  }, [draftRange, comments.notes, scroll]);
  if (!draft) return comments.expanded ? null : <SavedNote {...props} />;
  return <NoteBubble range={draft.range} scroll={scroll} label="编辑批注">
    <div className="art-note-head">
      <span className="art-note-quote" title={draft.quote}>{draft.quote}</span>
      <button type="button" className="art-icon" aria-label="取消编辑批注" title="取消编辑" onClick={() => edit(null)}>
        <X variant="outline" size={15} />
      </button>
    </div>
    <textarea rows={2} aria-label="批注内容" placeholder="对这段内容有什么意见？"
      value={draft.text} onChange={event => edit({ ...draft, text: event.target.value })}
      onKeyDown={event => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
          event.preventDefault();
          save();
        }
      }} />
    <div className="art-comment-send">
      <small className="art-hint">保存后可继续选文</small>
      <button type="button" className="art-btn primary" disabled={!draft.text.trim()} onClick={save}>
        <Check variant="outline" size={15} />保存批注
      </button>
    </div>
  </NoteBubble>;
}
