"use client";

/**
 * GenuiProvider: provides a lightweight callback context so interactive
 * sandboxed GenUI visuals (rendered via iframe srcdoc) can send follow-up
 * prompts back into the current chat thread.
 */

import React, { createContext, useCallback, useContext, useRef } from "react";

type GenuiActionCallback = (message: string) => void;

const GenuiActionContext = createContext<GenuiActionCallback | null>(null);

interface GenuiProviderProps {
  /** Deliver a follow-up prompt triggered from a GenUI visual on the current thread. */
  onAction?: (message: string) => void;
  children: React.ReactNode;
}

export function useGenuiAction(): GenuiActionCallback | null {
  return useContext(GenuiActionContext);
}

export function GenuiProvider({ onAction, children }: GenuiProviderProps) {
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  const handler = useCallback<GenuiActionCallback>((message: string) => {
    const trimmed = message.trim();
    if (!trimmed) return;
    const sender = onActionRef.current;
    if (sender) {
      sender(trimmed);
    } else {
      console.info("[genui] prompt without sender:", trimmed);
    }
  }, []);

  return (
    <GenuiActionContext.Provider value={handler}>
      {children}
    </GenuiActionContext.Provider>
  );
}
