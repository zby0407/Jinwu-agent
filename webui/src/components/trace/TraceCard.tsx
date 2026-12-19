"use client";

/**
 * Capy-inspired minimal execution trace — quiet, borderless linear flow.
 *
 * Hierarchy comes from restrained typography, subtle hairlines, and generous
 * breathing room rather than nested boxes or colored chips:
 *  - `TraceGroupShell` renders a low-noise centered divider line
 *    (`─── Worked for Xm Ys · N 步 ───`) that toggles the linear step stream.
 *  - `TraceStepRow` renders a single quiet clickable line with an inline
 *    chevron and a clean low-contrast monospace detail block when expanded.
 *  - `AnimatedCollapse` and `CardMonoBlock` remain shared primitives across
 *    ActionGroup, ToolCallBox, CodexAssistantThread, and /trace-demo.
 */

import React, { type PropsWithChildren, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Globe, LoaderCircle as Loader2, SquareTerminal, Wrench, type KubaiIconComponent as LucideIcon } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";

export type CardStatus = "running" | "complete" | "error" | "interrupted";
export type ToolKind = "terminal" | "file" | "web" | "generic";

export function compact(value: string, length = 96): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

/** Format milliseconds into a compact Capy-style duration (`13s`, `8m 7s`). */
export function formatElapsedDuration(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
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
      className="size-3.5 shrink-0 text-muted-foreground/75"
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
        className="size-3.5 shrink-0 animate-spin text-muted-foreground"
        aria-label="执行中"
      />
    );
  }
  if (status === "error") {
    return (
      <span className="shrink-0 text-[11.5px] leading-4 text-red-500 dark:text-red-400">
        {STATUS_TEXT.error}
      </span>
    );
  }
  if (status === "interrupted") {
    return (
      <span className="shrink-0 text-[11.5px] font-medium leading-4 text-amber-600 dark:text-amber-400">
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
/* Mono detail blocks — quiet Capy-style terminal panel, no heavy box   */
/* ------------------------------------------------------------------ */

export function CardMonoBlock({
  label,
  value,
  tone = "default",
  className,
  children,
}: PropsWithChildren<{
  label?: string;
  value?: string;
  tone?: "default" | "error";
  className?: string;
}>) {
  return (
    <div className={className}>
      {label && (
        <div className="mb-1 text-[10.5px] font-medium tracking-wide text-muted-foreground/80">
          {label}
        </div>
      )}
      {value !== undefined ? (
        <pre
          className={cn(
            "max-h-60 overflow-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap break-words",
            tone === "error"
              ? "text-red-600/90 dark:text-red-400/90"
              : "text-foreground/90"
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
/* TraceStepRow — Capy-style minimal single-line row.                   */
/* No card border, quiet muted title + truncated meta/summary + inline  */
/* chevron, expanding into a calm low-contrast monospace panel.         */
/* ------------------------------------------------------------------ */

export function TraceStepRow({
  kind,
  icon,
  name,
  meta,
  summary,
  badge,
  status = "complete",
  duration,
  open = false,
  onToggle,
  expandable = true,
  className,
  children,
}: PropsWithChildren<{
  kind?: ToolKind;
  /** Custom icon — kept for compatibility; rendered subtly on hover/state. */
  icon?: LucideIcon;
  name: React.ReactNode;
  /** Secondary mono fragment next to the tool name — command, path… */
  meta?: string | null;
  /** One-line muted summary visible in collapsed state. */
  summary?: string | null;
  /** Optional inline badge (e.g. GitHub-style +N -M diffstat pills). */
  badge?: React.ReactNode;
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
          "-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          interactive
            ? "cursor-pointer hover:bg-muted/50"
            : "cursor-default"
        )}
      >
        {IconCmp ? (
          <IconCmp
            className="size-3.5 shrink-0 text-muted-foreground/70"
            aria-hidden="true"
          />
        ) : (
          <ToolKindIcon kind={kind ?? "generic"} />
        )}
        <span
          className={cn(
            "shrink-0 text-[13px] leading-5 transition-colors",
            open
              ? "font-medium text-foreground/95"
              : "font-normal text-muted-foreground group-hover/row:text-foreground"
          )}
        >
          {name}
        </span>
        {meta && (
          <code className="min-w-0 flex-1 truncate font-mono text-[12px] leading-4 text-muted-foreground/75">
            {meta}
          </code>
        )}
        {!meta && summary && (
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[12px] leading-4",
              status === "error"
                ? "text-red-500/90 dark:text-red-400/90"
                : "text-muted-foreground/75"
            )}
            title={summary}
          >
            {summary}
          </span>
        )}
        {!meta && !summary && <span className="min-w-0 flex-1" />}
        {badge}
        {duration && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums leading-4 text-muted-foreground/65">
            {duration}
          </span>
        )}
        <RowStatus status={status} />
        {interactive && (
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-150 motion-reduce:transition-none",
              !open && "-rotate-90"
            )}
            aria-hidden="true"
          />
        )}
      </button>
      {open && interactive && children ? (
        <div className="my-1.5 ml-5 space-y-2.5 rounded-lg border border-border/55 bg-muted/45 px-3.5 py-2.5 dark:border-white/[0.07] dark:bg-[#131820]">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TraceGroupShell — Capy-style centered hairline divider header.       */
/* No outer box border; expands cleanly into a quiet vertical stream.   */
/* ------------------------------------------------------------------ */

export function TraceGroupShell({
  open,
  onToggle,
  active = false,
  header,
  className,
  children,
}: PropsWithChildren<{
  open: boolean;
  onToggle: () => void;
  active?: boolean;
  /** Content of the divider toggle, centered between subtle hairlines. */
  header: React.ReactNode;
  className?: string;
}>) {
  return (
    <section className={cn("my-2.5", className)} data-active={active || undefined}>
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-border/55" aria-hidden="true" />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-current={active ? "step" : undefined}
          className={cn(
            "group/trace inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-[12.5px] leading-5 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active
              ? "bg-muted/70 font-medium text-foreground ring-1 ring-border/70 hover:bg-muted/85"
              : "text-muted-foreground hover:bg-muted/55 hover:text-foreground"
          )}
        >
          {header}
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/65 transition-transform duration-150 motion-reduce:transition-none group-hover/trace:text-foreground",
              !open && "-rotate-90"
            )}
            aria-hidden="true"
          />
        </button>
        <div className="h-px flex-1 bg-border/55" aria-hidden="true" />
      </div>
      {open && (
        <div className="mt-2 space-y-0.5 pl-0.5">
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
              : "text-muted-foreground"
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
/* Reasoning note — quiet Capy-style `Thought for Xs` disclosure        */
/* ------------------------------------------------------------------ */

export function ReasoningNote({
  text,
  duration,
  defaultOpen = false,
}: {
  text: string;
  duration?: string | null;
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
        className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="shrink-0 text-[13px] leading-5 text-muted-foreground">
          {duration ? `思考过程 · ${duration}` : "思考过程"}
        </span>
        {!open && (
          <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground/70">
            {preview}
          </span>
        )}
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-150",
            open && "rotate-90"
          )}
          aria-hidden="true"
        />
      </button>
      <AnimatedCollapse open={open}>
        <div className="my-1.5 ml-3 border-l-2 border-border/60 pl-3 py-0.5">
          <p className="text-[12.5px] leading-[1.7] text-muted-foreground whitespace-pre-wrap">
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
  duration,
  defaultOpen = true,
  children,
  live = false,
}: PropsWithChildren<{
  title: string;
  stepCount?: number;
  duration?: string | null;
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
          {live && (
            <Loader2
              className="size-3 shrink-0 animate-spin text-muted-foreground"
              aria-label="进行中"
            />
          )}
          <span className="truncate font-normal">
            {duration ? `${title} · ${duration}` : title}
          </span>
          {typeof stepCount === "number" && (
            <span className="shrink-0 tabular-nums text-muted-foreground/70">
              · {stepCount} 步
            </span>
          )}
        </>
      }
    >
      {children}
    </TraceGroupShell>
  );
}
