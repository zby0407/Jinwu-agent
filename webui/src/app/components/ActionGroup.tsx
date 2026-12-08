"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Brain, ChevronUp, LoaderCircle as Loader2, MessageSquareText } from "@/components/kubai-icons";
import type { Message } from "@langchain/langgraph-sdk";
import type { ActionRequest, ReviewConfig, ToolCall } from "@/app/types/types";
import type { SubAgentStep } from "@/lib/subAgentActivity";
import { ChatMessage } from "./ChatMessage";
import { CompactionSummary } from "./CompactionSummary";
import { MarkdownContent } from "./MarkdownContent";
import { MessageToolCalls } from "./MessageToolCalls";
import { extractStringFromMessageContent } from "@/app/utils/utils";
import { formatToolLabel } from "@/lib/toolLabel";
import {
  TraceGroupShell,
  TraceStepRow,
  compact,
} from "@/components/trace/TraceCard";

export interface GroupedActionItem {
  message: Message;
  toolCalls: ToolCall[];
  showAvatar?: boolean;
}

interface ActionGroupProps {
  items: GroupedActionItem[];
  /** True if the very last message in the whole transcript is in this group
   *  and the run is still active — i.e. the group is currently being extended. */
  isStreaming: boolean;
  /** From `useCollapseAgentActions` — user preference. */
  defaultCollapsed: boolean;
  /** From `useStickToBottom().isAtBottom` — auto-collapse only fires when
   *  the user is at the bottom (so a scrolled-up reader isn't jumped). */
  isAtBottom: boolean;
  /** Id of the LAST message in the entire processedMessages list. Used to
   *  decide which ChatMessage should receive actionRequests / reviewConfigsMap. */
  lastMessageId: string | undefined;
  // Pass-through ChatMessage props
  isLoading: boolean;
  actionRequests: ActionRequest[];
  submittedActionRequestKeys: Set<string>;
  onActionRequestSubmitted: (key: string) => void;
  reviewConfigsMap: Map<string, ReviewConfig> | null;
  stream: unknown;
  onResumeInterrupt: (value: unknown) => Promise<boolean>;
  graphId?: string;
  autoApprove: boolean;
  subAgentSteps: Record<string, SubAgentStep[]>;
  ui: any[] | undefined;
  /** Owning thread id — scopes durable GenUI interaction state. */
  threadId?: string | null;
  // CompactionSummary anchoring: rendered before the matching item inside the group.
  compactionAnchorId: string | null;
  summarizationEvent: { content: string; cutoffIndex: number } | null;
}

// Last tool call name — what we surface in the header summary line.
function lastToolName(items: GroupedActionItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const tcs = items[i].toolCalls;
    if (tcs.length > 0) return tcs[tcs.length - 1].name || "tool";
  }
  return "action";
}

function reasoningOf(message: Message): string | null {
  const r = (message.additional_kwargs as Record<string, unknown> | undefined)
    ?.reasoning_content;
  return typeof r === "string" && r.trim() ? r.trim() : null;
}

/** Thinking step — Codex trace style: a muted single-line row that expands
 *  into scrollable reasoning text. */
function ReasoningRow({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const normalized = text.replace(/\s+/g, " ").trim();
  return (
    <TraceStepRow
      icon={Brain}
      name={
        <span className="font-sans text-foreground">
          思考过程
        </span>
      }
      summary={open ? null : compact(normalized, 130)}
      status="complete"
      open={open}
      onToggle={() => setOpen((v) => !v)}
      expandable={normalized.length > 0}
    >
      <div className="max-h-72 overflow-y-auto text-[12.5px] leading-relaxed text-foreground">
        <p className="whitespace-pre-wrap break-words italic">{text}</p>
      </div>
    </TraceStepRow>
  );
}

/** Mid-run narrative text ("AGENT 更新") as a trace row — summary while
 *  folded, markdown when expanded. */
function TextUpdateRow({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const normalized = text.replace(/\s+/g, " ").trim();
  return (
    <TraceStepRow
      icon={MessageSquareText}
      name={
        <span className="font-sans text-foreground">
          Agent 更新
        </span>
      }
      summary={open ? null : compact(normalized, 130)}
      status="complete"
      open={open}
      onToggle={() => setOpen((v) => !v)}
      expandable={normalized.length > 0}
    >
      <MarkdownContent
        content={text}
        className="prose-sm max-w-none text-xs leading-5 text-foreground [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ol]:my-2"
      />
    </TraceStepRow>
  );
}

export const ActionGroup = React.memo<ActionGroupProps>(function ActionGroup({
  items,
  isStreaming,
  defaultCollapsed,
  isAtBottom,
  lastMessageId,
  isLoading,
  actionRequests,
  submittedActionRequestKeys,
  onActionRequestSubmitted,
  reviewConfigsMap,
  stream,
  onResumeInterrupt,
  graphId,
  autoApprove,
  subAgentSteps,
  ui,
  threadId,
  compactionAnchorId,
  summarizationEvent,
}) {
  // Whether this group contains the message that an interrupt is currently
  // asking the user to approve. Tool-approval interrupts attach to the latest
  // assistant message — so if `lastMessageId` belongs to this group AND there
  // are pending action requests, the user needs to see them.
  //
  // Skip entirely when auto-approve is on: in that mode each interrupt is
  // observed for one render tick before the auto-approval effect fires, so
  // `actionRequests` is briefly non-empty per tool call. A force-open per flash
  // would yank the section open dozens of times in a single turn — defeating
  // the whole "don't bother me" intent of auto-approve.
  const hasPendingApproval = useMemo(() => {
    if (autoApprove) return false;
    if (actionRequests.length === 0) return false;
    if (lastMessageId === undefined) return false;
    return items.some((item) => item.message.id === lastMessageId);
  }, [autoApprove, actionRequests.length, lastMessageId, items]);

  const [open, setOpen] = useState<boolean>(() => !defaultCollapsed);
  const wasStreamingRef = useRef(isStreaming);
  // Once the user manually clicks the header (open or close), they own the
  // state — no more auto-collapse. Without this, expanding a group to
  // inspect earlier tool calls gets undone the moment the next assistant
  // message lands (that flips `groupIsStreaming` from true to false, which
  // is exactly the transition the auto-collapse effect watches for).
  const userTouchedRef = useRef(false);
  const handleToggle = () => {
    userTouchedRef.current = true;
    setOpen((v) => !v);
  };
  const handleCollapse = () => {
    userTouchedRef.current = true;
    setOpen(false);
  };

  // Auto-collapse when streaming ends, but only if the user is at the bottom
  // AND hasn't touched this group. Approvals never force-open; their controls
  // render in the preview below.
  useEffect(() => {
    const wasStreaming = wasStreamingRef.current;
    wasStreamingRef.current = isStreaming;
    if (userTouchedRef.current) return;
    if (
      wasStreaming &&
      !isStreaming &&
      !hasPendingApproval &&
      defaultCollapsed &&
      isAtBottom
    ) {
      setOpen(false);
    }
  }, [isStreaming, hasPendingApproval, defaultCollapsed, isAtBottom]);

  // One AI message can carry several tool calls, and intermediate narrative
  // updates are part of the same trace. Count both as foldable steps.
  const count = items.reduce(
    (total, item) =>
      total +
      item.toolCalls.length +
      (extractStringFromMessageContent(item.message).trim() ? 1 : 0),
    0
  );
  const toolName = lastToolName(items);

  // Did any step in this group end in error? Drives the header sub-line.
  const hasError = useMemo(
    () =>
      items.some((item) =>
        item.toolCalls.some((tc) => tc.status === "error")
      ),
    [items]
  );
  const headerText = isStreaming
    ? `执行轨迹 · ${count} 步 · 正在执行 ${formatToolLabel(toolName, null)}`
    : `执行轨迹 · ${count} 步`;

  return (
    <div className="my-2" data-message-role="assistant">
      <TraceGroupShell
        open={open}
        active={isStreaming}
        onToggle={handleToggle}
        header={
          <>
            {isStreaming && (
              <Loader2
                className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                aria-label="进行中"
              />
            )}
            <span className="min-w-0 truncate">{headerText}</span>
            {hasError && !isStreaming && (
              <span className="shrink-0 text-[11px] leading-4 text-red-500 dark:text-red-400">
                · 含失败步骤
              </span>
            )}
          </>
        }
      >
        {items.map((item) => {
          const isLastOverall = item.message.id === lastMessageId;
          const messageUi = ui?.filter(
            (u) => u.metadata?.message_id === item.message.id
          );
          const showCompactionBefore =
            compactionAnchorId === item.message.id;
          const reasoning = reasoningOf(item.message);
          const text = extractStringFromMessageContent(item.message).trim();
          const hasToolRows = item.toolCalls.some((tc) => tc.name !== "task");
          const hasTaskRow = item.toolCalls.some((tc) => tc.name === "task");

          return (
            <React.Fragment key={item.message.id}>
              {showCompactionBefore && summarizationEvent && (
                <CompactionSummary
                  content={summarizationEvent.content}
                  summarizedCount={summarizationEvent.cutoffIndex}
                />
              )}
              {reasoning && <ReasoningRow text={reasoning} />}
              {text && <TextUpdateRow text={text} />}
              {hasToolRows && (
                <MessageToolCalls
                  toolCalls={item.toolCalls}
                  actionRequests={
                    isLastOverall ? actionRequests : undefined
                  }
                  submittedActionRequestKeys={submittedActionRequestKeys}
                  onActionRequestSubmitted={onActionRequestSubmitted}
                  reviewConfigsMap={
                    isLastOverall ? reviewConfigsMap ?? undefined : undefined
                  }
                  ui={messageUi}
                  stream={stream}
                  graphId={graphId}
                  onResumeInterrupt={onResumeInterrupt}
                  isLoading={isLoading}
                  autoApprove={autoApprove}
                />
              )}
              {/* task sub-agent blocks & interactive controls keep the
                  full ChatMessage chrome — but only when ChatMessage
                  would render something the trace doesn't cover:
                  sub-agents (task calls). Narrative text/thinking are
                  already in the trace, so we don't render the whole
                  message again. */}
              {hasTaskRow && (
                <TraceStepRow
                  icon={Bot}
                  name={
                    <span className="font-sans text-foreground">
                      子代理任务
                    </span>
                  }
                  status="complete"
                  open
                  expandable={false}
                >
                  <ChatMessage
                    message={{
                      ...item.message,
                      content: "",
                    }}
                    toolCalls={item.toolCalls}
                    isLoading={isLoading}
                    isStreaming={isStreaming && isLastOverall}
                    actionRequests={
                      isLastOverall ? actionRequests : undefined
                    }
                    submittedActionRequestKeys={submittedActionRequestKeys}
                    onActionRequestSubmitted={onActionRequestSubmitted}
                    reviewConfigsMap={
                      isLastOverall ? reviewConfigsMap ?? undefined : undefined
                    }
                    ui={messageUi}
                    stream={stream}
                    onResumeInterrupt={onResumeInterrupt}
                    graphId={graphId}
                    autoApprove={autoApprove}
                    subAgentSteps={subAgentSteps}
                    threadId={threadId}
                  />
                </TraceStepRow>
              )}
            </React.Fragment>
          );
        })}
        {/* Bottom collapse button — easy reach after scrolling through a long group. */}
        <button
          type="button"
          onClick={handleCollapse}
          className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-zinc-500/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`收起 ${count} 个步骤`}
        >
          <ChevronUp aria-hidden="true" className="size-3.5" />
          收起
        </button>
      </TraceGroupShell>
      {/* Collapsed approval preview — renders the single approval-bearing
          message so the user can act without expanding the full timeline.
          When open, this is empty and the same item renders inside the body. */}
      {(() => {
        if (open || !hasPendingApproval || lastMessageId === undefined)
          return null;
        const previewItem = items.find((i) => i.message.id === lastMessageId);
        if (!previewItem) return null;
        const messageUi = ui?.filter(
          (u) => u.metadata?.message_id === previewItem.message.id
        );
        return (
          <div className="mt-2 space-y-2 border-l-2 border-border pl-3">
            <ChatMessage
              message={previewItem.message}
              toolCalls={previewItem.toolCalls}
              isLoading={isLoading}
              isStreaming={isStreaming}
              actionRequests={actionRequests}
              submittedActionRequestKeys={submittedActionRequestKeys}
              onActionRequestSubmitted={onActionRequestSubmitted}
              reviewConfigsMap={reviewConfigsMap ?? undefined}
              ui={messageUi}
              stream={stream}
              onResumeInterrupt={onResumeInterrupt}
              graphId={graphId}
              autoApprove={autoApprove}
              subAgentSteps={subAgentSteps}
              threadId={threadId}
            />
          </div>
        );
      })()}
    </div>
  );
});
