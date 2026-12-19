"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import { ToolCall, ActionRequest, ReviewConfig } from "@/app/types/types";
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
import { DiffStatPills, TraceDiffViewer } from "@/components/trace/TraceDiffViewer";
import { extractToolCallDiffs, summarizeDiffFiles } from "@/lib/traceDiff";
import {
  extractPidAndLogFromOutput,
  isBackgroundShellCommand,
  isBackgroundToolName,
  isDetachedShellCommand,
  openBackgroundCommandFloat,
} from "@/lib/backgroundCommands";
import { cn } from "@/lib/utils";

const DIFF_ARG_KEYS = new Set([
  "old_string",
  "new_string",
  "old_text",
  "new_text",
  "old_str",
  "new_str",
  "Target",
  "Replacement",
  "edits",
  "content",
  "Content",
  "patch",
  "diff",
]);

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
      () => !!actionRequest && !autoApprove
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
    const diffFiles = useMemo(
      () => extractToolCallDiffs(toolCall.name, args, result),
      [toolCall.name, args, result]
    );
    const diffStats = useMemo(
      () => (diffFiles.length > 0 ? summarizeDiffFiles(diffFiles) : null),
      [diffFiles]
    );
    const visibleArgsEntries = useMemo(
      () =>
        diffFiles.length > 0
          ? Object.entries(args).filter(([key]) => !DIFF_ARG_KEYS.has(key))
          : Object.entries(args),
      [args, diffFiles.length]
    );
    const hasContent = hasResult || diffFiles.length > 0 || visibleArgsEntries.length > 0;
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

    const commandText = typeof args.command === "string" ? args.command : "";
    const isBgTool =
      isBackgroundToolName(toolCall.name) ||
      (toolKindFor(toolCall.name) === "terminal" &&
        isBackgroundShellCommand(commandText));
    const bgActive =
      isBgTool &&
      status !== "error" &&
      (status === "pending" ||
        isBackgroundToolName(toolCall.name) ||
        isDetachedShellCommand(commandText));
    const bgMeta = useMemo(
      () =>
        isBgTool
          ? extractPidAndLogFromOutput(
              commandText,
              typeof result === "string" ? result : formatValue(result)
            )
          : {},
      [isBgTool, commandText, result]
    );

    const expandable =
      hasContent || !!showApproval;

    return (
      <TraceStepRow
        kind={toolKindFor(toolCall.name)}
        name={name}
        meta={diffFiles.length === 1 ? diffFiles[0].path : metaPreview(args)}
        summary={diffFiles.length > 0 ? null : resultSummary(result, status)}
        badge={
          diffStats ? (
            <DiffStatPills
              additions={diffStats.additions}
              deletions={diffStats.deletions}
            />
          ) : isBgTool ? (
            <button
              type="button"
              title="在浮窗中查看"
              onClick={(event) => {
                event.stopPropagation();
                openBackgroundCommandFloat({
                  traceId: toolCall.id,
                  command: commandText || toolCall.name,
                  pid: bgMeta.pid,
                });
              }}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 transition-colors",
                bgActive
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/60 hover:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-border/70 bg-muted/60 text-muted-foreground hover:bg-muted"
              )}
            >
              {bgActive && (
                <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
                </span>
              )}
              <span>{bgActive ? "后台运行中" : "后台命令"}</span>
              {bgActive && bgMeta.pid !== undefined && (
                <span className="font-mono text-[10px] opacity-80">PID {bgMeta.pid}</span>
              )}
            </button>
          ) : undefined
        }
        status={traceStatus}
        open={isExpanded && expandable}
        onToggle={toggleExpanded}
        expandable={expandable}
      >
        {showApproval ? (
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
            {diffFiles.length > 0 && <TraceDiffViewer files={diffFiles} />}
            {visibleArgsEntries.length > 0 && (
              <CardMonoBlock label="输入">
                <div className="space-y-0.5">
                  {visibleArgsEntries.map(([key, value]) => {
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
