"use client";

import { createContext, createRef, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FileOrigin } from "@/lib/fileLink";

export const FileOriginContext = createContext<FileOrigin | undefined>(undefined);

type Action = () => void;
type Guard = (action: Action) => void;
export type PreviewLabel = { key: string; title: string; kind: "file" | "artifact" | "web" };
// The reader owns its live title, version picker and actions even when
// the drawer keeps several documents mounted at once.
function createTabSlots() {
  return {
    label: createRef<HTMLSpanElement>(),
    version: createRef<HTMLSpanElement>(),
    actions: createRef<HTMLDivElement>(),
    reveal: createRef<(target: { id: string; version: number; noteId: string }) => void>(),
  };
}
export const SidebarTabSlots = createContext<ReturnType<typeof createTabSlots> | undefined>(undefined);

export type SidebarItem = {
  slots?: ReturnType<typeof createTabSlots>;
  key: string;
  title: string;
  kind: "new" | "tool" | PreviewLabel["kind"];
  content?: ReactNode;
  trigger?: HTMLElement;
  confirmLeave: React.RefObject<Guard | null>;
};
type TabOptions = {
  initial?: string;
  defaultTool?: string;
  onSelect: (key: string) => void;
  onEmpty: Action;
};

function tool(key: string): SidebarItem {
  return { key, kind: key === "new" ? "new" : "tool", title: "", confirmLeave: createRef<Guard>() };
}

function initialState(scope: string, options?: TabOptions) {
  const items = options ? [tool(options.initial ?? "new")] : [];
  return { scope, items, active: items[0]?.key, history: [] as string[] };
}

export function useMarkdownSidebar(scope: string, options?: TabOptions) {
  const [state, setState] = useState(() => initialState(scope, options));
  if (state.scope !== scope) setState(initialState(scope, options));
  // Agent activity can arrive after the thread. Seed an untouched drawer without
  // setting an explicit open flag in the URL (on mobile it stays collapsed).
  else if (options?.defaultTool && state.active === "new" && state.items.length === 1) {
    setState(initialState(scope, { ...options, initial: options.defaultTool }));
  }
  const current = useRef({ state, options });
  useLayoutEffect(() => { current.current = { state, options }; });
  const sequence = useRef(0);
  const emptyGuard = useRef<Guard | null>(null);
  const tabbed = Boolean(options);
  const selected = state.items.find(item => item.key === state.active);
  const preview = selected?.content ? selected : null;

  // Return to the last visited tab, even when the user closed a middle tab.
  const remove = useCallback((key: string) => {
    const { state, options } = current.current;
    const closed = state.items.find(item => item.key === key);
    if (!closed) return;
    const items = state.items.filter(item => item.key !== key);
    const history = state.history.filter(id => id !== key);
    const active = state.active === key ? history.pop() ?? items.at(-1)?.key : state.active;
    if (!active) {
      setState(initialState(state.scope, options && { ...options, initial: "new" }));
      options?.onEmpty();
    } else {
      setState({ ...state, items, active, history });
      if (state.active === key) options?.onSelect(active);
    }
    if (state.active === key) requestAnimationFrame(() => {
      if (document.activeElement === document.body) closed.trigger?.focus({ preventScroll: true });
    });
  }, []);

  const activate = useCallback((item: SidebarItem) => {
    const { state, options } = current.current;
    const exists = state.items.some(tab => tab.key === item.key);
    const replace = state.active === "new" && item.kind !== "new";
    let items = state.items;
    if (!options) items = [item];
    else if (replace && exists) items = items.filter(tab => tab.key !== "new");
    else if (replace) items = items.map(tab => tab.key === "new" ? item : tab);
    else if (!exists) items = [...items, item];
    const history = options ? state.history.filter(id => id !== item.key && id !== state.active) : [];
    if (options && state.active && state.active !== item.key && !replace) history.push(state.active);
    setState({ ...state, items, active: item.key, history });
    options?.onSelect(item.key);
  }, []);

  const openTool = useCallback((key: string) => activate(tool(key)), [activate]);
  const select = useCallback((key: string) => {
    const item = current.current.state.items.find(tab => tab.key === key);
    if (item) activate(item);
  }, [activate]);
  const requestClose = useCallback((key?: string) => {
    const { state } = current.current;
    const item = state.items.find(tab => tab.key === (key ?? state.active));
    if (!item) return;
    const guard = item.confirmLeave.current;
    if (guard) {
      if (item.key !== state.active) activate(item);
      guard(() => remove(item.key));
    } else remove(item.key);
  }, [activate, remove]);

  const open = useCallback((render: (close: Action) => ReactNode, label?: PreviewLabel) => {
    const { state, options } = current.current;
    const target = document.activeElement;
    const key = options && label ? label.key : "preview:" + ++sequence.current;
    const show = () => {
      const existing = state.items.find(item => item.key === key);
      if (existing) return activate(existing);
      activate({
        key, title: label?.title ?? "预览", kind: label?.kind ?? "file",
        slots: options && label?.kind === "artifact" ? createTabSlots() : undefined,
        trigger: target instanceof HTMLElement ? target : undefined,
        content: render(() => remove(key)), confirmLeave: createRef<Guard>(),
      });
    };
    const guard = !options && state.items[0]?.confirmLeave.current;
    if (guard) guard(show);
    else show();
  }, [activate, remove]);

  return useMemo(() => ({
    tabbed, items: state.items, active: state.active, preview, open, openTool, select, requestClose,
    confirmLeave: selected?.confirmLeave ?? emptyGuard,
  }), [tabbed, state, preview, selected, open, openTool, select, requestClose]);
}

export const MarkdownSidebar = createContext<ReturnType<typeof useMarkdownSidebar> | null>(null);
