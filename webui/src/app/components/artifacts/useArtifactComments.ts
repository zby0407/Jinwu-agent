"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { restoreNotes, type ReviewNote } from "./artifactReview";

export type ArtifactNote = { quote: string; range: Range; text: string; sent?: ReviewNote };
type Review = { notes: ArtifactNote[]; draft: ArtifactNote | null };
const empty: Review = { notes: [], draft: null };

// An edit keeps the original Range, so the order survives corrections and
// identical excerpts from different parts of the report stay distinct.
function saveDraft({ notes, draft }: Review) {
  if (!draft?.text.trim()) return notes;
  return notes.some(note => note.range === draft.range)
    ? notes.map(note => note.range === draft.range ? draft : note)
    : [...notes, draft];
}

const none: ReviewNote[] = [];

export function useArtifactComments(
  scroll: RefObject<HTMLDivElement | null>,
  sent: ReviewNote[] = none,
  ready: boolean,
  adopted: boolean,
) {
  const [restored, setRestored] = useState<ArtifactNote[]>([]);
  useLayoutEffect(() => {
    const paper = scroll.current?.querySelector(".art-paper");
    setRestored(ready && paper && sent.length ? restoreNotes(paper, sent) : []);
  }, [scroll, ready, sent, adopted]);
  const [review, setReview] = useState<Review>(empty);
  const [expanded, setExpanded] = useState(false);
  const { notes, draft } = review;
  const activeRange = draft?.range;
  const marked = useMemo(() => [...restored, ...notes], [restored, notes]);
  const add = useCallback((quote: string, range: Range) => {
    // Dragging straight to the next passage is a shortcut for saving locally.
    setReview(previous => ({ notes: saveDraft(previous), draft: { quote, range, text: "" } }));
    setExpanded(false);
  }, []);

  // All readers share the same registry. Don't repaint on every keystroke.
  useEffect(() => {
    if ((!marked.length && !activeRange) || !CSS.highlights || typeof Highlight === "undefined") return;
    const name = "jw-artifact-comments";
    const highlight = CSS.highlights.get(name) ?? new Highlight();
    const ranges = marked.map(note => note.range);
    if (activeRange && !ranges.includes(activeRange)) ranges.push(activeRange);
    for (const range of ranges) highlight.add(range);
    CSS.highlights.set(name, highlight);
    return () => {
      for (const range of ranges) highlight.delete(range);
      if (!highlight.size) CSS.highlights.delete(name);
    };
  }, [marked, activeRange]);

  function clear() {
    setReview(empty);
    setExpanded(false);
  }

  return {
    notes, marked, draft, expanded, setExpanded, add, clear,
    dirty: notes.length > 0 || Boolean(draft?.text.trim()),
    edit: (note: ArtifactNote | null) => setReview({ notes, draft: note }),
    save: () => {
      if (draft?.text.trim()) setReview({ notes: saveDraft(review), draft: null });
    },
    remove: (note: ArtifactNote) => {
      if (notes.length === 1) clear();
      else setReview({ notes: notes.filter(item => item !== note), draft: null });
    },
  };
}
