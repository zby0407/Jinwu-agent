"use client";

import { useLayoutEffect, useRef, useState } from "react";

const blocks = "h1,h2,h3,h4,h5,h6,p,li,pre,tr";

export function useMarkdownReading(visible = true) {
  const [fullscreen, setFullscreen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const anchor = useRef<{ index: number; offset: number; ratio: number } | null>(null);
  const viewport = () => button.current?.closest("section")?.querySelector<HTMLElement>(
    "[data-markdown-scroll], [data-slot=scroll-area-viewport]"
  );

  const toggle = () => {
    const scroll = viewport();
    if (scroll) {
      const top = scroll.getBoundingClientRect().top;
      const nodes = scroll.querySelectorAll(blocks);
      for (let index = 0; index < nodes.length; index++) {
        const rect = nodes[index].getBoundingClientRect();
        if (!rect.height || rect.bottom <= top) continue;
        anchor.current = {
          index,
          offset: Math.max(0, rect.top - top),
          ratio: Math.max(0, top - rect.top) / rect.height,
        };
        break;
      }
    }
    setFullscreen(value => !value);
  };

  useLayoutEffect(() => {
    if (!visible && fullscreen) {
      setFullscreen(false);
      return;
    }
    const scroll = viewport();
    const saved = anchor.current;
    anchor.current = null;
    if (saved && scroll) {
      const rect = scroll.querySelectorAll(blocks)[saved.index]?.getBoundingClientRect();
      if (rect) scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top + saved.ratio * rect.height - saved.offset;
    }
    if (!fullscreen) return;
    const hidden: HTMLElement[] = [];
    let current = button.current?.closest("section");
    while (current?.parentElement && current.parentElement !== document.body) {
      for (const sibling of current.parentElement.children) {
        if (sibling !== current && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          hidden.push(sibling);
        }
      }
      current = current.parentElement;
    }
    return () => { for (const element of hidden) element.inert = false; };
  }, [fullscreen, visible]);
  return { fullscreen, toggle, button };
}
