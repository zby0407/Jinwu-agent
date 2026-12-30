"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  LoaderCircle as Loader2,
  Network,
  Pin,
  RotateCw as RefreshCw,
  Sparkles,
} from "@/components/kubai-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  historyEventColor,
  historyEventLabel,
  kindLabel,
  memoryTypeLabel,
  nodeColor,
  normalizeScope,
  scopeColor,
  scopeLabel,
} from "@/lib/observationGraph";
import { cn } from "@/lib/utils";

export interface ExecEntryClient {
  id: string;
  created_at: string;
  agent: string;
  session_id: string;
  project_id: string;
  project_name?: string;
  summary: string;
  obs_ids: string[];
  path: string;
}

export interface ObsItemClient {
  key: string;
  id: string;
  created_at: string;
  summary: string;
  memory_type: string;
  scope: string;
  scope_id?: string;
  project_name?: string;
  obs_kind?: string;
  status?: string;
  pinned?: boolean;
}

export interface AuditEventClient {
  id: string;
  memory_id: string;
  scope: string;
  scope_id: string;
  project_name?: string;
  event: string;
  old_content: string;
  new_content: string;
  reason: string;
  actor: string;
  created_at: string;
}

export interface MemoryLayerStatsClient {
  bot: { active: number; invalidated: number; profiles: number };
  project: {
    active: number;
    invalidated: number;
    profiles: number;
    empty_templates: number;
  };
  global: { active: number; invalidated: number; profiles: number };
  totals: {
    active: number;
    invalidated: number;
    pinned: number;
    hindsight_active: number;
    hindsight_invalidated: number;
    deductions: number;
    inductions: number;
  };
  by_type: {
    semantic: number;
    procedural: number;
    episodic: number;
  };
}

export type TimelineItem =
  | ({ kind: "execution" } & ExecEntryClient)
  | ({ kind: "observation" } & ObsItemClient)
  | ({ kind: "audit" } & AuditEventClient);

interface HistoryTabProps {
  items: TimelineItem[] | null;
  stats?: MemoryLayerStatsClient | null;
  truncated: boolean;
  loading: boolean;
  error: string | null;
  highlightExecId?: string | null;
  onRefresh: () => void;
  onNavigateToObs: (obsKeyOrId: string) => void;
}

type CategoryFilter = "all" | "audit" | "observation" | "execution";
type ScopeFilter = "all" | "bot" | "project" | "global";

const AUDIT_EVENT_OPTIONS = [
  "ADD",
  "UPDATE",
  "REINFORCE",
  "SUPERSEDE",
  "INVALIDATE",
  "RESTORE",
  "CONSOLIDATE_INVALIDATE",
  "HINDSIGHT_PRUNE",
  "PROMOTE",
  "PROFILE_UPDATE",
] as const;

function formatTimelineStamp(iso: string): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    if (isToday(iso)) {
      return new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(d);
    }
    const now = new Date();
    return new Intl.DateTimeFormat("zh-CN", {
      month: "short",
      day: "numeric",
      ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    }).format(d);
  } catch {
    return iso;
  }
}

function isToday(iso: string): boolean {
  try {
    const d = new Date(iso);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  } catch {
    return false;
  }
}

function LayerStatsBanner({
  stats,
  items,
}: {
  stats?: MemoryLayerStatsClient | null;
  items: TimelineItem[];
}) {
  const auditCount = items.filter((i) => i.kind === "audit").length;
  const cells = stats
    ? [
        {
          n: stats.bot.active,
          label: "Bot 活跃",
          accent: scopeColor("bot"),
        },
        {
          n: stats.project.active,
          label: "项目活跃",
          accent: scopeColor("project"),
        },
        {
          n: stats.global.active,
          label: "全局活跃",
          accent: scopeColor("global"),
        },
        {
          n: stats.totals.hindsight_active,
          label: "经验规则",
          accent: "#f59e0b",
        },
        {
          n: stats.totals.invalidated,
          label: "已失效",
          accent: "#f43f5e",
        },
        {
          n: auditCount,
          label: "审计事件",
          accent: "var(--brand)",
        },
      ]
    : [
        {
          n: items.filter((i) => i.kind === "observation").length,
          label: "观察记录",
          accent: "var(--brand)",
        },
        {
          n: items.filter((i) => i.kind === "execution").length,
          label: "执行记录",
          accent: "var(--brand)",
        },
        {
          n: auditCount,
          label: "审计事件",
          accent: "var(--brand)",
        },
      ];

  return (
    <div className="grid flex-shrink-0 grid-cols-3 border-b border-border sm:grid-cols-6">
      {cells.map((s) => (
        <div
          key={s.label}
          className="flex flex-col items-center gap-1 border-b border-r border-border py-2.5 last:border-r-0 sm:border-b-0"
        >
          <span
            className="text-lg font-bold leading-none tabular-nums"
            style={{ color: s.accent }}
          >
            {s.n}
          </span>
          <span className="text-[11px] leading-none text-muted-foreground">
            {s.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function TimelineRow({
  created_at,
  dotColor,
  children,
}: {
  created_at: string;
  dotColor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <time
        dateTime={created_at}
        className="w-14 flex-shrink-0 pt-3 text-right text-xs tabular-nums leading-none text-muted-foreground"
      >
        {formatTimelineStamp(created_at)}
      </time>

      <div className="relative flex w-3 flex-shrink-0 justify-center">
        <span
          className="absolute bottom-0 left-1/2 top-0 w-px -translate-x-1/2 bg-border"
          aria-hidden="true"
        />
        <span
          className="z-10 mt-3 size-2.5 rounded-full border-2 border-[var(--color-surface)]"
          style={{ background: dotColor }}
        />
      </div>

      {children}
    </div>
  );
}

function AuditCard({
  ev,
  onNavigateToObs,
}: {
  ev: AuditEventClient;
  onNavigateToObs: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const color = historyEventColor(ev.event);
  const hasDetails = Boolean(ev.reason || ev.old_content || ev.new_content);
  const summaryPreview =
    ev.reason || ev.new_content || ev.old_content || ev.memory_id || ev.event;
  const canJump = /^O-[0-9a-f]{8,}$/i.test(ev.memory_id);

  return (
    <TimelineRow
      created_at={ev.created_at}
      dotColor={color}
    >
      <div className="hover:border-[var(--brand)]/40 mb-2 min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-[var(--color-surface)] transition-colors">
        <div className="flex items-center gap-2 px-3 py-2">
          <span
            className="flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
            style={{ background: color }}
            title={ev.event}
          >
            {historyEventLabel(ev.event)}
          </span>
          <span
            className="flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
            style={{ background: scopeColor(ev.scope) }}
          >
            {scopeLabel(ev.scope)}
            {ev.scope === "project" && (ev.project_name || ev.scope_id)
              ? ` · ${ev.project_name || ev.scope_id}`
              : ev.scope === "bot" && ev.scope_id
              ? ` · ${ev.scope_id}`
              : ""}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">
            {summaryPreview}
          </span>
          {canJump && (
            <button
              type="button"
              onClick={() => onNavigateToObs(ev.memory_id)}
              className="flex-shrink-0 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-[var(--brand)] transition-colors hover:bg-accent"
              title={`在图谱中定位 ${ev.memory_id}`}
            >
              {ev.memory_id.slice(0, 10)}…
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-label={open ? "收起审计详情" : "展开审计详情"}
              className="flex-shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform duration-200",
                  open && "rotate-180"
                )}
                aria-hidden="true"
              />
            </button>
          )}
        </div>

        {open && hasDetails && (
          <div className="space-y-2 border-t border-border px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
              <span>事件：{ev.event}</span>
              {ev.actor && <span>执行者：{ev.actor}</span>}
              {ev.memory_id && (
                <span className="font-mono">ID：{ev.memory_id}</span>
              )}
            </div>
            {ev.reason && (
              <p className="text-foreground">
                <span className="font-medium text-muted-foreground">原因：</span>
                {ev.reason}
              </p>
            )}
            {ev.old_content && (
              <div className="rounded border border-rose-500/20 bg-rose-500/5 p-2">
                <p className="mb-1 text-[10px] font-semibold uppercase text-rose-600 dark:text-rose-400">
                  变更前
                </p>
                <p className="whitespace-pre-wrap break-words text-xs text-foreground">
                  {ev.old_content}
                </p>
              </div>
            )}
            {ev.new_content && (
              <div className="rounded border border-emerald-500/20 bg-emerald-500/5 p-2">
                <p className="mb-1 text-[10px] font-semibold uppercase text-emerald-600 dark:text-emerald-400">
                  变更后
                </p>
                <p className="whitespace-pre-wrap break-words text-xs text-foreground">
                  {ev.new_content}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </TimelineRow>
  );
}

function EntryCard({
  entry,
  onNavigateToObs,
  defaultOpen = false,
}: {
  entry: ExecEntryClient;
  onNavigateToObs: (id: string) => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = () => setOpen((o) => !o);
  const cardRef = useRef<HTMLDivElement>(null);
  const label = `${open ? "收起" : "展开"}${entry.agent} 的执行记录：${
    entry.summary
  }`;

  useEffect(() => {
    if (!defaultOpen) return;
    setOpen(true);
    cardRef.current?.scrollIntoView({ block: "center" });
  }, [defaultOpen]);

  return (
    <TimelineRow
      created_at={entry.created_at}
      dotColor="var(--brand)"
    >
      <div
        ref={cardRef}
        className={`hover:border-[var(--brand)]/40 mb-2 min-w-0 flex-1 overflow-hidden rounded-lg border bg-[var(--color-surface)] transition-colors ${
          defaultOpen ? "border-[var(--brand)]/40" : "border-border"
        }`}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={toggle}
          className="flex w-full items-center gap-2 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="flex-shrink-0 text-sm font-medium text-foreground">
            {entry.agent || "subagent"}
          </span>
          {(entry.project_name || entry.project_id) && (
            <span className="flex-shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {entry.project_name || entry.project_id}
            </span>
          )}
          {!open && (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {entry.summary}
            </span>
          )}
          <ChevronDown
            className={`ml-auto size-3.5 flex-shrink-0 text-muted-foreground transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>

        <div
          className="grid transition-[grid-template-rows] duration-200"
          style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        >
          {open && (
            <div className="overflow-hidden">
              {entry.project_id && (
                <p className="px-3 pb-2 font-mono text-[11px] text-muted-foreground">
                  {entry.project_name
                    ? `${entry.project_name} (${entry.project_id})`
                    : entry.project_id}
                </p>
              )}
              <p className="border-t border-border px-3 py-3 text-sm leading-relaxed text-foreground">
                {entry.summary}
              </p>
              {entry.obs_ids.length > 0 && (
                <div className="border-t border-border px-3 py-2.5">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    关联观察
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {entry.obs_ids.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigateToObs(id);
                        }}
                        className="border-[var(--brand)]/40 rounded border bg-background px-2 py-0.5 font-mono text-[11px] text-[var(--brand)] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={`在记忆图谱中定位 ${id}`}
                        aria-label={`在记忆图谱中定位观察 ${id}`}
                      >
                        {id.slice(0, 14)}…
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </TimelineRow>
  );
}

function ObsCard({
  obs,
  onNavigateToObs,
}: {
  obs: ObsItemClient;
  onNavigateToObs: (keyOrId: string) => void;
}) {
  const color = nodeColor(obs.memory_type);
  const isInvalid = obs.status === "invalidated";

  return (
    <TimelineRow
      created_at={obs.created_at}
      dotColor={color}
    >
      <button
        type="button"
        onClick={() => onNavigateToObs(obs.key || obs.id)}
        title="在记忆图谱中查看"
        aria-label={`在记忆图谱中查看观察：${obs.summary}`}
        className={cn(
          "hover:border-[var(--brand)]/40 mb-2 min-w-0 flex-1 cursor-pointer overflow-hidden rounded-lg border border-dashed border-border bg-[var(--color-surface)] px-3 py-2.5 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isInvalid && "opacity-60"
        )}
      >
        <div className="flex items-center gap-1.5">
          <span
            className="flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
            style={{ background: scopeColor(obs.scope) }}
          >
            {scopeLabel(obs.scope)}
            {obs.scope === "project" && obs.project_name
              ? ` · ${obs.project_name}`
              : ""}
          </span>
          <span
            className="flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
            style={{ background: color }}
          >
            {memoryTypeLabel(obs.memory_type)}
          </span>
          {obs.obs_kind && obs.obs_kind !== "observation" && (
            <span className="inline-flex flex-shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              <Sparkles className="size-2.5" aria-hidden="true" />
              {kindLabel(obs.obs_kind)}
            </span>
          )}
          {obs.pinned && (
            <Pin
              className="size-3 flex-shrink-0 text-violet-500"
              aria-label="已置顶"
            />
          )}
          {isInvalid && (
            <span className="flex-shrink-0 rounded bg-rose-500/15 px-1 py-0.5 text-[10px] text-rose-600 dark:text-rose-400">
              已失效
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">
            {obs.summary}
          </span>
          <Network
            className="ml-auto size-3.5 flex-shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
      </button>
    </TimelineRow>
  );
}

export function HistoryTab({
  items,
  stats,
  truncated,
  loading,
  error,
  highlightExecId,
  onRefresh,
  onNavigateToObs,
}: HistoryTabProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [eventFilter, setEventFilter] = useState<string>("all");

  const filteredItems = useMemo(() => {
    if (!items) return [];
    return items.filter((item) => {
      if (categoryFilter !== "all" && item.kind !== categoryFilter) return false;
      if (scopeFilter !== "all") {
        if (item.kind === "execution") {
          if (scopeFilter !== "project") return false;
        } else if (normalizeScope(item.scope) !== scopeFilter) {
          return false;
        }
      }
      if (eventFilter !== "all") {
        if (item.kind !== "audit") return false;
        if (item.event.toUpperCase() !== eventFilter) return false;
      }
      return true;
    });
  }, [items, categoryFilter, scopeFilter, eventFilter]);

  if (loading && !items) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2
          className="size-4 animate-spin"
          aria-hidden="true"
        />
        正在加载历史记录…
      </div>
    );
  }
  if (error && !items) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
        <p className="text-sm text-destructive">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <RefreshCw
            className="size-3.5"
            aria-hidden="true"
          />
          重试
        </button>
      </div>
    );
  }

  const safeItems = items ?? [];
  const CATEGORIES: Array<{ id: CategoryFilter; label: string }> = [
    { id: "all", label: "全部" },
    { id: "audit", label: "审计事件" },
    { id: "observation", label: "观察记录" },
    { id: "execution", label: "执行记录" },
  ];
  const SCOPES: Array<{ id: ScopeFilter; label: string }> = [
    { id: "all", label: "全部层级" },
    { id: "bot", label: "Bot" },
    { id: "project", label: "项目" },
    { id: "global", label: "全局" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <LayerStatsBanner stats={stats} items={safeItems} />

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
            role="group"
            aria-label="按记录类型筛选"
          >
            {CATEGORIES.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={categoryFilter === id}
                onClick={() => {
                  setCategoryFilter(id);
                  if (id !== "all" && id !== "audit") setEventFilter("all");
                }}
                className={cn(
                  "rounded px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  categoryFilter === id
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
            role="group"
            aria-label="按记忆层级筛选历史"
          >
            {SCOPES.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={scopeFilter === id}
                onClick={() => setScopeFilter(id)}
                className={cn(
                  "rounded px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  scopeFilter === id
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {(categoryFilter === "all" || categoryFilter === "audit") && (
            <select
              aria-label="按审计事件类型筛选"
              value={eventFilter}
              onChange={(e) => {
                const v = e.target.value;
                setEventFilter(v);
                if (v !== "all" && categoryFilter !== "audit") {
                  setCategoryFilter("audit");
                }
              }}
              className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="all">全部事件类型</option>
              {AUDIT_EVENT_OPTIONS.map((ev) => (
                <option key={ev} value={ev}>
                  {historyEventLabel(ev)} ({ev})
                </option>
              ))}
            </select>
          )}
        </div>

        <span className="text-xs text-muted-foreground">
          {filteredItems.length} 条记录
        </span>
      </div>

      {filteredItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          {safeItems.length === 0
            ? "暂无活动记录。"
            : "当前筛选条件下暂无匹配记录。"}
        </div>
      ) : (
        <ScrollArea
          type="always"
          className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block [&_[data-slot=scroll-area-viewport]>div]:!w-full"
        >
          <div className="p-4">
            <div>
              {filteredItems.map((item) =>
                item.kind === "execution" ? (
                  <EntryCard
                    key={`e-${item.id}`}
                    entry={item}
                    onNavigateToObs={onNavigateToObs}
                    defaultOpen={highlightExecId === item.id}
                  />
                ) : item.kind === "audit" ? (
                  <AuditCard
                    key={`a-${item.id}`}
                    ev={item}
                    onNavigateToObs={onNavigateToObs}
                  />
                ) : (
                  <ObsCard
                    key={`o-${item.key || item.id}`}
                    obs={item}
                    onNavigateToObs={onNavigateToObs}
                  />
                )
              )}
            </div>
            {truncated && (
              <p className="mt-2 text-center text-xs text-muted-foreground">
                正在显示最新的 {filteredItems.length} 条记录。
              </p>
            )}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
