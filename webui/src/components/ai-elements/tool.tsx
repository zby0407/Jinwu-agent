"use client";

import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { ChevronDown as ChevronDownIcon, Circle as CircleIcon, CircleCheck as CheckCircleIcon, CircleStop as StopCircleIcon, CircleX as XCircleIcon, Clock as ClockIcon, Wrench as WrenchIcon } from "@/components/kubai-icons";
import type { ComponentProps, ReactNode } from "react";
import { isValidElement } from "react";

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn("group not-prose w-full rounded-md border", className)}
    {...props}
  />
);

/** The tool-call lifecycle states this UI understands — matches the
 *  langgraph `ToolCall["status"]` vocabulary used across this project. */
export type ToolState = "pending" | "completed" | "error" | "interrupted";

const statusLabels: Record<ToolState, string> = {
  pending: "运行中",
  completed: "已完成",
  error: "出错",
  interrupted: "待批准",
};

const statusIcons: Record<ToolState, ReactNode> = {
  pending: <ClockIcon className="size-3 animate-pulse" />,
  completed: <CheckCircleIcon className="size-3 text-emerald-500" />,
  error: <XCircleIcon className="size-3 text-destructive" />,
  interrupted: <StopCircleIcon className="size-3 text-orange-500" />,
};

const statusBadgeStyles: Record<ToolState, string> = {
  pending: "text-muted-foreground",
  completed: "text-emerald-600 dark:text-emerald-400",
  error: "text-destructive",
  interrupted: "text-orange-600 dark:text-orange-400",
};

export const getStatusBadge = (status: ToolState) => (
  <Badge
    className={cn(
      "gap-1 rounded-full px-1.5 py-0 text-[10px] font-medium",
      statusBadgeStyles[status]
    )}
    variant="secondary"
  >
    {statusIcons[status]}
    {statusLabels[status]}
  </Badge>
);

export type ToolHeaderProps = ComponentProps<typeof CollapsibleTrigger> & {
  title: string;
  state: ToolState;
  /** Render a compact icon instead of the full status badge — used inside
   *  dense timelines where the badge would overwhelm the row. */
  compactStatus?: boolean;
};

export const ToolHeader = ({
  className,
  title,
  state,
  compactStatus = false,
  ...props
}: ToolHeaderProps) => (
  <CollapsibleTrigger
    className={cn(
      "flex w-full items-center justify-between gap-3 px-3 py-2",
      className
    )}
    {...props}
  >
    <div className="flex min-w-0 items-center gap-2">
      <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate font-medium text-sm">{title}</span>
      {compactStatus ? statusIcons[state] : getStatusBadge(state)}
    </div>
    <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
  </CollapsibleTrigger>
);

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 space-y-3 border-t border-border/60 px-3 py-3 text-popover-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
      className
    )}
    {...props}
  />
);

export type ToolSectionProps = ComponentProps<"div"> & {
  title: ReactNode;
};

export const ToolSection = ({
  className,
  title,
  children,
  ...props
}: ToolSectionProps) => (
  <div className={cn("space-y-1.5 overflow-hidden", className)} {...props}>
    <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
      {title}
    </h4>
    {children}
  </div>
);

export type ToolCodeBlockProps = ComponentProps<"pre"> & {
  tone?: "default" | "error";
};

export const ToolCodeBlock = ({
  className,
  tone = "default",
  ...props
}: ToolCodeBlockProps) => (
  <pre
    className={cn(
      "m-0 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md p-2.5 font-mono text-xs leading-relaxed",
      tone === "error"
        ? "bg-destructive/10 text-destructive"
        : "bg-muted/50 text-foreground",
      className
    )}
    {...props}
  />
);

export type ToolOutputTextProps = {
  output: unknown;
  errorText?: string | null;
};

/** Renders arbitrary tool output — strings verbatim, objects as pretty JSON. */
export function renderToolOutput(output: unknown): ReactNode {
  if (typeof output === "string") return output;
  if (typeof output === "object" && output !== null && !isValidElement(output)) {
    return JSON.stringify(output, null, 2);
  }
  return output as ReactNode;
}

export { CircleIcon };
