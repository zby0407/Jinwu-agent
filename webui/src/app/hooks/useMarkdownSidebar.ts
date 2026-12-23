"use client";

import { createContext, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { FileOrigin } from "@/lib/fileLink";

export const FileOriginContext = createContext<FileOrigin | undefined>(undefined);

type Preview = { id: number; scope: string; content: ReactNode };
type Action = () => void;

export function useMarkdownSidebar(scope: string) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const sequence = useRef(0);
  const confirmLeave = useRef<((action: Action) => void) | null>(null);
  if (preview && preview.scope !== scope) setPreview(null);

  const close = useCallback(() => {
    setPreview(null);
    const target = trigger.current;
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) target?.focus({ preventScroll: true });
    });
  }, []);

  const requestClose = useCallback(() => {
    if (confirmLeave.current) confirmLeave.current(close);
    else close();
  }, [close]);

  const open = useCallback((render: (close: Action) => ReactNode) => {
    const target = document.activeElement;
    const show = () => {
      if (target instanceof HTMLElement && !target.closest("[data-markdown-preview]")) trigger.current = target;
      setPreview({ id: ++sequence.current, scope, content: render(close) });
    };
    if (confirmLeave.current) confirmLeave.current(show);
    else show();
  }, [scope, close]);

  return useMemo(() => ({ open, requestClose, preview, confirmLeave }), [open, requestClose, preview]);
}

export const MarkdownSidebar = createContext<ReturnType<typeof useMarkdownSidebar> | null>(null);
