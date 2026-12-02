"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { ToolCallBox } from "@/app/components/ToolCallBox";
import type {
  ToolCall,
  ActionRequest,
  ReviewConfig,
} from "@/app/types/types";
import { stringifyUnknown } from "@/app/utils/utils";
import { submitApprovalDecision } from "@/lib/approvalDecisions.js";

export interface MessageToolCallsProps {
  toolCalls: ToolCall[];
  /** Pending tool-approval requests for this turn, in interrupt order. */
  actionRequests?: ActionRequest[];
  submittedActionRequestKeys?: Set<string>;
  onActionRequestSubmitted?: (key: string) => void;
  reviewConfigsMap?: Map<string, ReviewConfig>;
  ui?: any[];
  stream?: any;
  graphId?: string;
  onResumeInterrupt?: (value: any) => Promise<boolean>;
  isLoading?: boolean;
  autoApprove?: boolean;
  /** Optional wrapper rendered around each tool-call box — lets the caller
   *  (e.g. the execution-trace timeline) place each tool call on its own
   *  timeline row without duplicating the approval plumbing below. */
  renderWrapper?: (toolCall: ToolCall, children: ReactNode) => ReactNode;
}

/** Renders one message's tool calls with all of the approval plumbing:
 *  (name, order-of-appearance) matching of action requests to interrupted
 *  tool calls, per-call resume batching, GenUI component binding and
 *  review-config lookup. Shared between ChatMessage (in-conversation
 *  rendering) and ActionGroup (execution-trace timeline). */
export const MessageToolCalls = React.memo<MessageToolCallsProps>(
  function MessageToolCalls({
    toolCalls,
    actionRequests,
    submittedActionRequestKeys,
    onActionRequestSubmitted,
    reviewConfigsMap,
    ui,
    stream,
    graphId,
    onResumeInterrupt,
    isLoading,
    autoApprove,
    renderWrapper,
  }) {
    // Bind each pending approval request to the tool call it belongs to, keyed
    // by tool-call id. Action requests carry no id, so match by (name, order of
    // appearance): walk this message's tool calls in order and hand out the
    // same-named requests in sequence. This makes two `execute` calls in one
    // turn each show their OWN args (a plain name→request map would collapse
    // both onto the last request), while a tool that needs no approval simply
    // consumes none.
    const actionRequestByToolCallId = useMemo(() => {
      const out = new Map<
        string,
        { actionRequest: ActionRequest; actionIndex: number }
      >();
      if (!actionRequests || actionRequests.length === 0) return out;
      const queues = new Map<
        string,
        { actionRequest: ActionRequest; actionIndex: number }[]
      >();
      actionRequests.forEach((ar, actionIndex) => {
        const list = queues.get(ar.name);
        const entry = {
          actionRequest: ar,
          actionIndex,
        };
        if (list) list.push(entry);
        else queues.set(ar.name, [entry]);
      });
      const cursor = new Map<string, number>();
      for (const tc of toolCalls) {
        if (tc.status !== "interrupted") continue;
        const list = queues.get(tc.name);
        if (!list) continue;
        const i = cursor.get(tc.name) ?? 0;
        if (i < list.length) {
          out.set(tc.id, list[i]);
          cursor.set(tc.name, i + 1);
        }
      }
      return out;
    }, [actionRequests, toolCalls]);

    const actionRequestsKey = useMemo(() => {
      return stringifyUnknown(
        (actionRequests ?? []).map((ar) => ({
          name: ar.name,
          args: ar.args,
        })),
        0
      );
    }, [actionRequests]);
    const pendingReviewDecisionsRef = useRef<Record<number, unknown>>({});
    useEffect(() => {
      pendingReviewDecisionsRef.current = {};
    }, [actionRequestsKey]);

    const handleResumeActionRequest = useCallback(
      async (actionIndex: number, value: any) => {
        const decisions = value?.decisions;
        if (!Array.isArray(decisions) || !actionRequests?.length) {
          return (await onResumeInterrupt?.(value)) ?? false;
        }
        if (
          actionRequests.length === 1 ||
          decisions.length === actionRequests.length
        ) {
          return (await onResumeInterrupt?.(value)) ?? false;
        }

        return submitApprovalDecision(
          pendingReviewDecisionsRef,
          actionRequests.length,
          actionIndex,
          decisions[0],
          async (batch) => (await onResumeInterrupt?.(batch)) ?? false
        );
      },
      [actionRequests, onResumeInterrupt]
    );

    return (
      <>
        {toolCalls.map((toolCall: ToolCall) => {
          if (toolCall.name === "task") return null;
          const toolCallGenUiComponent = ui?.find(
            (u) => u.metadata?.tool_call_id === toolCall.id
          );
          const actionRequestEntry = actionRequestByToolCallId.get(toolCall.id);
          const actionRequest = actionRequestEntry?.actionRequest;
          // Key the "already submitted" dedup by the tool-call id, which is
          // unique per occurrence. Keying by name+args (as before) made two
          // identical interrupts (e.g. two `execute pwd` in a row) collide,
          // permanently hiding the second approval card.
          const actionRequestKey = actionRequestEntry
            ? toolCall.id
            : undefined;
          const reviewConfig = reviewConfigsMap?.get(toolCall.name);
          const box = (
            <ToolCallBox
              key={toolCall.id}
              toolCall={toolCall}
              uiComponent={toolCallGenUiComponent}
              stream={stream}
              graphId={graphId}
              actionRequest={actionRequest}
              actionRequestKey={actionRequestKey}
              actionRequestSubmitted={
                actionRequestKey
                  ? submittedActionRequestKeys?.has(actionRequestKey)
                  : undefined
              }
              onActionRequestSubmitted={onActionRequestSubmitted}
              reviewConfig={reviewConfig}
              onResume={
                actionRequestEntry
                  ? (value) =>
                      handleResumeActionRequest(
                        actionRequestEntry.actionIndex,
                        value
                      )
                  : onResumeInterrupt
              }
              isLoading={isLoading}
              autoApprove={autoApprove}
            />
          );
          return renderWrapper ? (
            <React.Fragment key={toolCall.id}>
              {renderWrapper(toolCall, box)}
            </React.Fragment>
          ) : (
            box
          );
        })}
      </>
    );
  }
);
