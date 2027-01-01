"use client";

import { useEffect, useMemo } from "react";
import { useChatContext } from "@/providers/ChatProvider";
import { useRealtimeActivity } from "@/providers/RealtimeActivityProvider";
import type { ChatMessage as Message } from "@/lib/chatMessage";
import type {
  ActiveToolCall,
  ActiveSubAgent,
  RealtimeActivityState,
} from "@/providers/RealtimeActivityProvider";
import type { TodoItem } from "@/app/types/types";
import { setResearchRunActive } from "@/lib/researchRunStatus";
import { activeRunProgressList } from "@/lib/runProgress.js";
import type { ActiveRunProgress } from "@/lib/runProgress.js";
import {
  extractCodexSubAgentRuns,
  type CodexSubAgentRun,
} from "@/lib/codexAssistantMessages";

function getLatestToolCalls(
  messages: Message[],
  isLoading: boolean
): ActiveToolCall[] {
  if (!isLoading) return [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type !== "ai") continue;

    const additional = m.additional_kwargs?.tool_calls;
    if (Array.isArray(additional) && additional.length > 0) {
      const calls = additional
        .filter((tc: any) => tc.function?.name || tc.name)
        .map((tc: any) => ({
          id: tc.id,
          name: (tc.function?.name || tc.name || "tool") as string,
        }));
      if (calls.length > 0) return calls;
    }

    const toolCalls = (m as { tool_calls?: { id?: string; name?: string }[] })
      .tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      const calls = toolCalls
        .filter((tc) => tc.name)
        .map((tc) => ({ id: tc.id, name: tc.name as string }));
      if (calls.length > 0) return calls;
    }
  }
  return [];
}

function sameToolCalls(a: ActiveToolCall[], b: ActiveToolCall[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every(
        (item, index) =>
          item.id === b[index]?.id && item.name === b[index]?.name
      ))
  );
}

function sameSubAgents(a: ActiveSubAgent[], b: ActiveSubAgent[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];
        return (
          item.key === other?.key &&
          item.name === other.name &&
          item.steps === other.steps &&
          item.latestStep === other.latestStep
        );
      }))
  );
}

function sameRunProgress(
  a: ActiveRunProgress[],
  b: ActiveRunProgress[]
): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];
        return (
          item.key === other?.key &&
          item.namespace === other.namespace &&
          item.phase === other.phase &&
          item.operationId === other.operationId &&
          item.elapsedMs === other.elapsedMs &&
          item.emittedAtMs === other.emittedAtMs &&
          item.updatedAtMs === other.updatedAtMs &&
          item.lastEventStatus === other.lastEventStatus &&
          item.modelName === other.modelName &&
          item.toolName === other.toolName &&
          item.toolCallId === other.toolCallId &&
          item.subagentType === other.subagentType
        );
      }))
  );
}

function sameTodos(a: TodoItem[], b: TodoItem[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];
        return (
          item.id === other?.id &&
          item.content === other.content &&
          item.status === other.status &&
          item.updatedAt === other.updatedAt
        );
      }))
  );
}

function sameSubAgentRuns(
  a: CodexSubAgentRun[],
  b: CodexSubAgentRun[]
): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];
        return (
          item.id === other?.id &&
          item.agent === other.agent &&
          item.task === other.task &&
          item.status === other.status &&
          item.state === other.state &&
          item.startedAtMs === other.startedAtMs &&
          item.completedAtMs === other.completedAtMs &&
          item.resultText === other.resultText &&
          item.error === other.error &&
          item.toolCount === other.toolCount &&
          item.progress.length === other.progress.length &&
          item.progress[item.progress.length - 1]?.name ===
            other.progress[other.progress.length - 1]?.name &&
          item.progress[item.progress.length - 1]?.type ===
            other.progress[other.progress.length - 1]?.type &&
          item.progress[item.progress.length - 1]?.output ===
            other.progress[other.progress.length - 1]?.output
        );
      }))
  );
}

function sameActivityState(
  prev: RealtimeActivityState,
  next: RealtimeActivityState
): boolean {
  return (
    prev.isLoading === next.isLoading &&
    prev.hasInterrupt === next.hasInterrupt &&
    prev.interruptType === next.interruptType &&
    sameToolCalls(prev.activeToolCalls, next.activeToolCalls) &&
    sameSubAgents(prev.subAgents, next.subAgents) &&
    sameSubAgentRuns(prev.subAgentRuns, next.subAgentRuns) &&
    sameRunProgress(prev.runProgress, next.runProgress) &&
    sameTodos(prev.todos, next.todos)
  );
}

export function RealtimeActivityBridge({ onTaskPresenceChange }: {
  onTaskPresenceChange: (hasTasks: boolean) => void;
}) {
  const {
    isLoading,
    interrupt,
    messages,
    codexItems,
    subAgentActivity,
    runProgress,
    todos,
  } = useChatContext();
  const { state, setState } = useRealtimeActivity();

  const activeToolCalls = useMemo(
    () => getLatestToolCalls(messages, isLoading),
    [messages, isLoading]
  );

  const subAgents = useMemo<ActiveSubAgent[]>(() => {
    if (!isLoading) return [];
    return Object.entries(subAgentActivity).map(([key, steps]) => ({
      key,
      name: key.split("|").pop() || key,
      steps,
      latestStep: steps[steps.length - 1],
    }));
  }, [isLoading, subAgentActivity]);

  const subAgentRuns = useMemo<CodexSubAgentRun[]>(
    () => extractCodexSubAgentRuns(Array.isArray(codexItems) ? codexItems : []),
    [codexItems]
  );

  const hasTasks = subAgentRuns.length > 0 || subAgents.length > 0;
  useEffect(() => {
    onTaskPresenceChange(hasTasks);
  }, [hasTasks, onTaskPresenceChange]);

  const progressOperations = useMemo(
    () => (isLoading ? activeRunProgressList(runProgress) : []),
    [isLoading, runProgress]
  );

  const visibleTodos = useMemo(
    () => (isLoading ? todos : []),
    [isLoading, todos]
  );

  const hasInterrupt = !!interrupt;
  const interruptType = (interrupt?.value as { type?: string } | undefined)
    ?.type;

  useEffect(() => {
    setResearchRunActive(isLoading);
    return () => setResearchRunActive(false);
  }, [isLoading]);

  useEffect(() => {
    const next: RealtimeActivityState = {
      isLoading,
      hasInterrupt,
      interruptType,
      activeToolCalls,
      subAgents,
      subAgentRuns,
      runProgress: progressOperations,
      todos: visibleTodos,
    };
    // Skip the dispatch itself during token replay. Returning prev inside an
    // updater can still schedule work while the external stream store renders.
    if (!sameActivityState(state, next)) setState(next);
  }, [
    isLoading,
    hasInterrupt,
    interruptType,
    activeToolCalls,
    subAgents,
    subAgentRuns,
    progressOperations,
    visibleTodos,
    state,
    setState,
  ]);

  return null;
}
