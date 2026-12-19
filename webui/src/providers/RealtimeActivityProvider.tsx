"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SubAgentStep } from "@/lib/subAgentActivity";
import type { TodoItem } from "@/app/types/types";
import type { ActiveRunProgress } from "@/lib/runProgress.js";
import type { CodexSubAgentRun } from "@/lib/codexAssistantMessages";

export interface ActiveToolCall {
  id?: string;
  name: string;
}

export interface ActiveSubAgent {
  key: string;
  name: string;
  steps: SubAgentStep[];
  latestStep?: SubAgentStep;
}

export interface RealtimeActivityState {
  isLoading: boolean;
  hasInterrupt: boolean;
  interruptType?: string;
  activeToolCalls: ActiveToolCall[];
  subAgents: ActiveSubAgent[];
  subAgentRuns: CodexSubAgentRun[];
  runProgress: ActiveRunProgress[];
  todos: TodoItem[];
}

interface RealtimeActivityContextValue {
  state: RealtimeActivityState;
  setState: React.Dispatch<React.SetStateAction<RealtimeActivityState>>;
  selectedSubAgentId: string | null;
  selectSubAgent: (id: string | null) => void;
  openSubAgentInInspector: (id: string) => void;
  highlightedSubAgentId: string | null;
  locateSubAgentInChat: (id: string) => void;
}

const RealtimeActivityContext = createContext<RealtimeActivityContextValue | null>(null);

export function RealtimeActivityProvider({
  children,
  onOpenInspectorActivity,
}: {
  children: ReactNode;
  onOpenInspectorActivity?: () => void;
}) {
  const [state, setState] = useState<RealtimeActivityState>({
    isLoading: false,
    hasInterrupt: false,
    activeToolCalls: [],
    subAgents: [],
    subAgentRuns: [],
    runProgress: [],
    todos: [],
  });
  const [selectedSubAgentId, setSelectedSubAgentId] = useState<string | null>(null);
  const [highlightedSubAgentId, setHighlightedSubAgentId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Clear selection if the selected sub-agent no longer exists in the current thread.
  useEffect(() => {
    if (!selectedSubAgentId) return;
    const exists = state.subAgentRuns.some((run) => run.id === selectedSubAgentId);
    if (!exists) setSelectedSubAgentId(null);
  }, [selectedSubAgentId, state.subAgentRuns]);

  const selectSubAgent = useCallback((id: string | null) => {
    setSelectedSubAgentId(id);
  }, []);

  const openSubAgentInInspector = useCallback(
    (id: string) => {
      setSelectedSubAgentId(id);
      onOpenInspectorActivity?.();
    },
    [onOpenInspectorActivity]
  );

  const locateSubAgentInChat = useCallback((id: string) => {
    setHighlightedSubAgentId(id);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedSubAgentId((current) => (current === id ? null : current));
    }, 1800);
    if (typeof document !== "undefined") {
      const target = document.getElementById(`subagent-card-${id}`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  return (
    <RealtimeActivityContext.Provider
      value={{
        state,
        setState,
        selectedSubAgentId,
        selectSubAgent,
        openSubAgentInInspector,
        highlightedSubAgentId,
        locateSubAgentInChat,
      }}
    >
      {children}
    </RealtimeActivityContext.Provider>
  );
}

export function useRealtimeActivity() {
  const ctx = useContext(RealtimeActivityContext);
  if (!ctx) {
    throw new Error(
      "useRealtimeActivity must be used within RealtimeActivityProvider"
    );
  }
  return ctx;
}

export function useOptionalRealtimeActivity() {
  return useContext(RealtimeActivityContext);
}
