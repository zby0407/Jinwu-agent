"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { ToolCall, ActionRequest, ReviewConfig } from "@/app/types/types";
import { LoadExternalComponent } from "@langchain/langgraph-sdk/react-ui";
import { ToolApprovalInterrupt } from "@/app/components/ToolApprovalInterrupt";
import { formatToolLabel } from "@/lib/toolLabel";
import { stringifyUnknown } from "@/app/utils/utils";
import {
  CardMonoBlock,
  TraceStepRow,
  compact as traceCompact,
  type CardStatus,
  type ToolKind,
} from "@/components/trace/TraceCard";

function formatValue(value: unknown, options?: { pretty?: boolean }): string {
  return stringifyUnknown(value, options?.pretty ? 2 : 0);
}

function firstLine(value: string, length = 120): string {
  const first =
    value
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) || "";
  return traceCompact(first.replace(/\s+/g, " "), length);
}

function toolKindFor(name: string): ToolKind {
  const n = name.toLowerCase();
  if (
    n === "execute" ||
    n === "shell" ||
    n.includes("command") ||
    n.includes("terminal") ||
    n.includes("bash")
  ) {
    return "terminal";
  }
  if (
    n === "write_file" ||
    n === "edit_file" ||
    n === "read_file" ||
    n.includes("file")
  ) {
    return "file";
  }
  if (n.includes("search") || n.includes("web") || n.includes("fetch")) {
    return "web";
  }
  return "generic";
}

/** Small mono preview of the most meaningful argument, shown next to the
 *  tool title in the collapsed row (like the command/query preview in the
 *  assistant-ui trace). */
function metaPreview(args: Record<string, unknown>): string | null {
  const priority = [
    "command",
    "query",
    "path",
    "file_path",
    "url",
    "task",
    "description",
  ];
  for (const key of priority) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) {
      return traceCompact(value.replace(/\s+/g, " "), 110);
    }
  }
  return null;
}

function resultSummary(
  result: unknown,
  status: ToolCall["status"]
): string | null {
  if (result === undefined || result === null) return null;
  const s = typeof result === "string" ? result : formatValue(result);
  if (!s.trim()) return null;
  const line = firstLine(s, 130);
  return status === "error" ? `错误：${line}` : line;
}

interface ToolCallBoxProps {
  toolCall: ToolCall;
  uiComponent?: any;
  stream?: any;
  graphId?: string;
  actionRequest?: ActionRequest;
  actionRequestKey?: string;
  actionRequestSubmitted?: boolean;
  onActionRequestSubmitted?: (key: string) => void;
  reviewConfig?: ReviewConfig;
  onResume?: (value: any) => Promise<boolean>;
  isLoading?: boolean;
  autoApprove?: boolean;
  compact?: boolean;
  /** @deprecated Kept for call-site compatibility — the timeline connector
   *  no longer exists in the Codex-style visual. */
  isLast?: boolean;
}

export const ToolCallBox = React.memo<ToolCallBoxProps>(
  ({
    toolCall,
    uiComponent,
    stream,
    graphId,
    actionRequest,
    actionRequestKey: externalActionRequestKey,
    actionRequestSubmitted,
    onActionRequestSubmitted,
    reviewConfig,
    onResume,
    isLoading,
    autoApprove,
  }) => {
    const [isExpanded, setIsExpanded] = useState(
      () => !!uiComponent || (!!actionRequest && !autoApprove)
    );
    const [expandedArgs, setExpandedArgs] = useState<Record<string, boolean>>(
      {}
    );
    const fallbackActionRequestKey = useMemo(() => {
      if (!actionRequest) return null;
      return `${toolCall.id}:${actionRequest.name}:${formatValue(
        actionRequest.args,
        { pretty: false }
      )}`;
    }, [actionRequest, toolCall.id]);
    const actionRequestKey =
      externalActionRequestKey ?? fallbackActionRequestKey;
    const [submittedActionRequestKey, setSubmittedActionRequestKey] = useState<
      string | null
    >(null);

    useEffect(() => {
      if (!actionRequestKey) {
        setSubmittedActionRequestKey(null);
        return;
      }
      setSubmittedActionRequestKey((current) =>
        current && current !== actionRequestKey ? null : current
      );
    }, [actionRequestKey]);

    // Generative UI: expand to show it.
    useEffect(() => {
      if (uiComponent) setIsExpanded(true);
    }, [uiComponent]);

    // Approval lifecycle: expand when an approval appears (skip if auto-approve
    // is on), and collapse again once it's resolved.
    const prevActionRequestRef = useRef(actionRequest);
    useEffect(() => {
      const had = !!prevActionRequestRef.current;
      const has = !!actionRequest;
      if (has && !had && !autoApprove) setIsExpanded(true);
      else if (!has && had) setIsExpanded(false);
      prevActionRequestRef.current = actionRequest;
    }, [actionRequest, autoApprove]);

    const { name, args, result, status } = useMemo(() => {
      // Streaming can deliver args as a (possibly partial) JSON string, not an
      // object — treat it as `unknown` and only expose a real object to the
      // args view, so Object.keys/entries never run on a string.
      const rawArgs: unknown = toolCall.args;
      return {
        name: formatToolLabel(toolCall.name, rawArgs),
        args:
          rawArgs && typeof rawArgs === "object"
            ? (rawArgs as Record<string, unknown>)
            : {},
        result: toolCall.result,
        status: toolCall.status || "completed",
      };
    }, [toolCall]);

    // assistant-ui style lifecycle: while a tool is running/failed the row is
    // open, once it settles it folds back to the one-line summary. Manual
    // toggles still win because we only re-apply on status transitions.
    const prevRunningRef = useRef(status === "pending" || status === "error");
    useEffect(() => {
      const active = status === "pending" || status === "error";
      if (active !== prevRunningRef.current) {
        prevRunningRef.current = active;
        if (!actionRequest || autoApprove) {
          setIsExpanded(active);
        }
      }
    }, [status, actionRequest, autoApprove]);

    const toggleExpanded = useCallback(() => {
      setIsExpanded((prev) => !prev);
    }, []);

    const toggleArgExpanded = useCallback((argKey: string) => {
      setExpandedArgs((prev) => ({
        ...prev,
        [argKey]: !prev[argKey],
      }));
    }, []);

    const hasResult = result !== undefined && result !== null;
    const hasContent = hasResult || Object.keys(args).length > 0;
    const isActionRequestSubmitted =
      actionRequestSubmitted ?? submittedActionRequestKey === actionRequestKey;
    const showApproval =
      actionRequest &&
      onResume &&
      (!actionRequestKey || !isActionRequestSubmitted);

    const traceStatus: CardStatus =
      status === "error"
        ? "error"
        : status === "pending"
          ? "running"
          : status === "interrupted"
            ? "interrupted"
            : "complete";

    const expandable =
      hasContent || !!uiComponent || !!showApproval;

    return (
      <TraceStepRow
        kind={toolKindFor(toolCall.name)}
        name={name}
        meta={metaPreview(args)}
        summary={resultSummary(result, status)}
        status={traceStatus}
        open={isExpanded && expandable}
        onToggle={toggleExpanded}
        expandable={expandable}
      >
        {uiComponent && stream && graphId ? (
          <LoadExternalComponent
            key={uiComponent.id}
            stream={stream}
            message={uiComponent}
            namespace={graphId}
            meta={{ status, args, result: result ?? "暂无结果" }}
          />
        ) : showApproval ? (
          // Show tool approval UI when there's an action request but no GenUI
          <ToolApprovalInterrupt
            key={actionRequestKey}
            actionRequest={actionRequest}
            reviewConfig={reviewConfig}
            onResume={onResume}
            isLoading={isLoading}
            onSubmitted={() => {
              setSubmittedActionRequestKey(actionRequestKey);
              if (actionRequestKey) {
                onActionRequestSubmitted?.(actionRequestKey);
              }
              setIsExpanded(false);
            }}
          />
        ) : (
          <div className="space-y-2.5">
            {Object.keys(args).length > 0 && (
              <CardMonoBlock label="输入">
                <div className="space-y-0.5">
                  {Object.entries(args).map(([key, value]) => {
                    const preview = traceCompact(
                      String(formatValue(value, { pretty: false }))
                        .replace(/\s+/g, " ")
                        .trim(),
                      80
                    );
                    const fullText = formatValue(value, { pretty: true });
                    // No fold when the preview already shows the value
                    // verbatim — saves a click on short single-line args.
                    const isFoldable = preview !== fullText;
                    const isOpen = isFoldable && !!expandedArgs[key];
                    return (
                      <div key={key}>
                        {isFoldable ? (
                          <button
                            type="button"
                            onClick={() => toggleArgExpanded(key)}
                            aria-expanded={isOpen}
                            className="flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left font-mono text-[11px] leading-5 transition-colors hover:bg-zinc-500/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="shrink-0 font-medium text-foreground">
                              {key}:
                            </span>
                            <span className="min-w-0 flex-1 truncate text-foreground">
                              {preview}
                            </span>
                            <span className="shrink-0 text-[10px] text-zinc-400/80">
                              {isOpen ? "收起" : "展开"}
                            </span>
                          </button>
                        ) : (
                          <div className="flex items-baseline gap-2 px-1 py-0.5 font-mono text-[11px] leading-5">
                            <span className="shrink-0 font-medium text-foreground">
                              {key}:
                            </span>
                            <span className="min-w-0 flex-1 break-words text-foreground">
                              {preview}
                            </span>
                          </div>
                        )}
                        {isOpen && (
                          <pre className="ml-1 mt-1 max-h-48 overflow-auto font-mono text-[11px] leading-5 text-foreground whitespace-pre-wrap break-words">
                            {fullText}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </CardMonoBlock>
            )}
            {hasResult && (
              <CardMonoBlock
                label={status === "error" ? "错误" : "结果"}
                value={formatValue(result, { pretty: true })}
                tone={status === "error" ? "error" : "default"}
                className="[&_pre]:max-h-72"
              />
            )}
          </div>
        )}
      </TraceStepRow>
    );
  }
);

ToolCallBox.displayName = "ToolCallBox";
