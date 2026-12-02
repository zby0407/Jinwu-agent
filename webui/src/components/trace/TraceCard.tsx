"use client";

/**
 * Codex-style execution trace — monochrome, single-line, collapsible rows
 * in the spirit of the OpenAI Codex CLI (`• exec` / `• thinking`) and
 * Linear's list aesthetic. No colored chips, no pills, no shadows, no
 * tinted surfaces: hierarchy comes from typography, spacing and a hairline.
 *
 * This module is the shared visual language for the execution trace across
 * the app: it exposes controlled primitives (`TraceStepRow`,
 * `TraceGroupShell`, `AnimatedCollapse`, `CardMonoBlock`) that the real
 * rendering paths (ActionGroup / ToolCallBox / CodexAssistantThread) drive
 * with their own state, plus self-contained demo-friendly wrappers
 * (`ToolCallCard`, `ReasoningNote`, `TraceGroupPanel`) used by /trace-demo.
 */

import React, { type PropsWithChildren, useState } from "react";
import {
  ChevronRight,
  FileText,
  Globe,
  Loader2,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type CardStatus = "running" | "complete" | "error" | "interrupted";
export type ToolKind = "terminal" | "file" | "web" | "generic";

export function compact(value: string, length = 96): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

/* ------------------------------------------------------------------ */
/* Kind icons — plain monochrome line icons, same size & color for all  */
/* ------------------------------------------------------------------ */

const KIND_ICONS: Record<ToolKind, LucideIcon> = {
  terminal: SquareTerminal,
  file: FileText,
  web: Globe,
  generic: Wrench,
};

export function ToolKindIcon({ kind }: { kind: ToolKind }) {
  const Icon = KIND_ICONS[kind];
  return (
    <Icon
      className="size-3.5 shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}

/* ------------------------------------------------------------------ */
/* Status — restrained right-side indicator                             */
/* ------------------------------------------------------------------ */

const STATUS_TEXT: Partial<Record<CardStatus, string>> = {
  error: "失败",
  interrupted: "待批准",
};

export function RowStatus({ status }: { status: CardStatus }) {
  if (status === "running") {
    return (
      <Loader2
        className="size-3.5 shrink-0 animate-spin text-zinc-400"
        aria-label="执行中"
      />
    );
  }
  if (status === "error") {
    return (
      <span className="shrink-0 text-[11px] leading-4 text-red-500 dark:text-red-400">
        {STATUS_TEXT.error}
      </span>
    );
  }
  if (status === "interrupted") {
    return (
      <span className="shrink-0 text-[11px] font-medium leading-4 text-amber-600 dark:text-amber-500">
        {STATUS_TEXT.interrupted}
      </span>
    );
  }
  return null; // complete: quiet — no badge
}

/* ------------------------------------------------------------------ */
/* Animated collapse region                                             */
/* ------------------------------------------------------------------ */

export function AnimatedCollapse({
  open,
  children,
  className,
}: PropsWithChildren<{ open: boolean; className?: string }>) {
  return (
    <div
      className={cn(
        "grid transition-all duration-200 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        className
      )}
      style={{ transitionProperty: "grid-template-rows, opacity" }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Mono detail blocks — terminal-output feel, no boxes                  */
/* ------------------------------------------------------------------ */

export function CardMonoBlock({
  label,
  value,
  tone = "default",
  className,
  children,
}: PropsWithChildren<{
  label: string;
  value?: string;
  tone?: "default" | "error";
  className?: string;
}>) {
  return (
    <div className={className}>
      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      {value !== undefined ? (
        <pre
          className={cn(
            "max-h-52 overflow-auto font-mono text-[11px] leading-5 whitespace-pre-wrap break-words",
            tone === "error"
              ? "text-red-600/90 dark:text-red-400/90"
              : "text-foreground"
          )}
        >
          {value}
        </pre>
      ) : (
        children
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TraceStepRow — the controlled primitive: one single-line row with    */
/* chevron, monochrome icon, mono name, truncated meta/summary, quiet   */
/* status on the right, and an indented detail region below. All state  */
/* is owned by the caller.                                              */
/* ------------------------------------------------------------------ */

export function TraceStepRow({
  kind,
  icon,
  name,
  meta,
  summary,
  status = "complete",
  duration,
  open = false,
  onToggle,
  expandable = true,
  className,
  children,
}: PropsWithChildren<{
  kind?: ToolKind;
  /** Custom icon — overrides `kind`. Rendered monochrome at 3.5. */
  icon?: LucideIcon;
  name: React.ReactNode;
  /** Secondary mono fragment next to the tool name — command, path… */
  meta?: string | null;
  /** One-line muted summary visible in collapsed state. */
  summary?: string | null;
  status?: CardStatus;
  duration?: string | null;
  open?: boolean;
  onToggle?: () => void;
  expandable?: boolean;
  className?: string;
}>) {
  const IconCmp = icon;
  const interactive = expandable && !!onToggle;
  return (
    <div className={cn("group/row", className)}>
      <button
        type="button"
        onClick={interactive ? onToggle : undefined}
        disabled={!interactive}
        aria-expanded={interactive ? open : undefined}
        className={cn(
          "-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          interactive
            ? "cursor-pointer hover:bg-zinc-500/[0.06]"
            : "cursor-default"
        )}
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-90",
            !interactive && "opacity-0"
          )}
          aria-hidden="true"
        />
        {IconCmp ? (
          <IconCmp
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <ToolKindIcon kind={kind ?? "generic"} />
        )}
        <span className="shrink-0 font-mono text-[13px] font-medium leading-5 text-foreground">
          {name}
        </span>
        {meta && (
          <code className="min-w-0 flex-1 truncate font-mono text-[12px] leading-4 text-zinc-400">
            {meta}
          </code>
        )}
        {!meta && summary && (
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[12px] leading-4",
              status === "error"
                ? "text-red-500/90 dark:text-red-400/90"
                : "text-zinc-400"
            )}
            title={summary}
          >
            {summary}
          </span>
        )}
        {!meta && !summary && <span className="min-w-0 flex-1" />}
        {duration && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums leading-4 text-zinc-400/80">
            {duration}
          </span>
        )}
        <RowStatus status={status} />
      </button>
      {open && interactive && children ? (
        <div className="ml-[26px] mr-1 mt-0.5 mb-2.5 space-y-2.5 rounded-md bg-muted px-2.5 py-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TraceGroupShell — controlled hairline group container. The header    */
/* row is the toggle target; children render in a hairline-separated    */
/* region below. State is owned by the caller.                          */
/* ------------------------------------------------------------------ */

export function TraceGroupShell({
  open,
  onToggle,
  header,
  className,
  children,
}: PropsWithChildren<{
  open: boolean;
  onToggle: () => void;
  /** Content of the header row, between the chevron and the edge — caller
   *  composes title / step count / spinner freely. */
  header: React.ReactNode;
  className?: string;
}>) {
  return (
    <section
      className={cn(
        "rounded-lg border border-border/70",
        className
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-zinc-500/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-90"
          )}
          aria-hidden="true"
        />
        {header}
      </button>
      {open && (
        <div className="space-y-0.5 border-t border-border/60 px-2.5 pb-2.5 pt-1.5">
          {children}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* ToolCallCard — self-contained demo wrapper around TraceStepRow       */
/* ------------------------------------------------------------------ */

export function ToolCallCard({
  kind = "generic",
  name,
  meta,
  summary,
  status = "complete",
  duration,
  params,
  result,
  defaultOpen = false,
  className,
}: {
  kind?: ToolKind;
  name: string;
  meta?: string | null;
  summary?: string | null;
  status?: CardStatus;
  duration?: string | null;
  params?: string | null;
  result?: string | null;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hasDetails = !!(params || result);
  return (
    <TraceStepRow
      kind={kind}
      name={name}
      meta={meta}
      summary={summary}
      status={status}
      duration={duration}
      open={open}
      onToggle={() => setOpen((v) => !v)}
      expandable={hasDetails}
      className={className}
    >
      {summary && meta && (
        <p
          className={cn(
            "text-[12px] leading-5",
            status === "error"
              ? "text-red-500/90 dark:text-red-400/90"
              : "text-zinc-400"
          )}
        >
          {summary}
        </p>
      )}
      {params && <CardMonoBlock label="参数" value={params} />}
      {result && (
        <CardMonoBlock
          label={status === "error" ? "错误" : "结果"}
          value={result}
          tone={status === "error" ? "error" : "default"}
        />
      )}
    </TraceStepRow>
  );
}

/* ------------------------------------------------------------------ */
/* Reasoning note — one muted italic line, expandable                   */
/* ------------------------------------------------------------------ */

export function ReasoningNote({
  text,
  defaultOpen = false,
}: {
  text: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const preview = text.split("\n").map((l) => l.trim()).find(Boolean) || "";
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-zinc-500/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
            open && "rotate-90"
          )}
          aria-hidden="true"
        />
        <span className="shrink-0 text-[13px] leading-5 text-foreground">
          思考过程
        </span>
        {!open && (
          <span className="min-w-0 flex-1 truncate text-[12px] italic leading-4 text-zinc-400">
            {preview}
          </span>
        )}
      </button>
      <AnimatedCollapse open={open}>
        <div className="ml-[26px] mr-1 mt-0.5 mb-2.5 rounded-md bg-muted px-2.5 py-2">
          <p className="text-[12.5px] leading-relaxed text-foreground whitespace-pre-wrap">
            {text}
          </p>
        </div>
      </AnimatedCollapse>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TraceGroupPanel — self-contained demo wrapper around TraceGroupShell */
/* ------------------------------------------------------------------ */

export function TraceGroupPanel({
  title,
  stepCount,
  defaultOpen = true,
  children,
  live = false,
}: PropsWithChildren<{
  title: string;
  stepCount?: number;
  defaultOpen?: boolean;
  live?: boolean;
}>) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <TraceGroupShell
      open={open}
      onToggle={() => setOpen((v) => !v)}
      header={
        <>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-5 text-foreground">
            {title}
          </span>
          {live && (
            <Loader2
              className="size-3.5 shrink-0 animate-spin text-zinc-400"
              aria-label="进行中"
            />
          )}
          {typeof stepCount === "number" && (
            <span className="shrink-0 text-[11px] tabular-nums leading-4 text-zinc-400">
              {stepCount} 步
            </span>
          )}
        </>
      }
    >
      {children}
    </TraceGroupShell>
  );
}
