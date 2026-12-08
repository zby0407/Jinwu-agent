"use client";

import { useEffect, useRef } from "react";

/**
 * Returns focus to the list row that opened a file preview once that preview
 * closes, so keyboard and screen-reader users stay anchored to the file list.
 */
export function usePreviewReturnFocus(
  selectedKey: string | null,
  attribute: string
) {
  const previous = useRef<string | null>(null);

  useEffect(() => {
    const closed = previous.current;
    previous.current = selectedKey;
    if (!closed || selectedKey) return;
    // The list re-enters after the preview's exit animation, so retry a few
    // frames before giving up on the row that opened the preview.
    let frame = 0;
    let attempts = 0;
    const focusRow = () => {
      const row = document.querySelector<HTMLElement>(
        `[${attribute}="${CSS.escape(closed)}"]`
      );
      if (row) {
        row.focus();
        return;
      }
      if (attempts++ < 45) frame = window.requestAnimationFrame(focusRow);
    };
    frame = window.requestAnimationFrame(focusRow);
    return () => window.cancelAnimationFrame(frame);
  }, [attribute, selectedKey]);
}
