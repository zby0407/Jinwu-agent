"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  ClipboardList,
  History,
} from "@/components/kubai-icons";
import { type ScheduledTaskRun } from "@/app/hooks/useScheduledTasks";
import { useThreads, type ThreadItem } from "@/app/hooks/useThreads";
import {
  formatPercent,
  formatResetCountdown,
  formatWindowAmounts,
  quotaTone,
  summarizeCodingPlan,
  visibleCodingPlans,
  type CodingPlanUsageResponse,
} from "@/lib/codingPlanUsage";
import { createTaskClient, isTaskClosed, type WorkspaceTask } from "@/lib/tasks";
import { getConfig } from "@/lib/config";
import { formatCompactTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useRuntimeStatus } from "@/providers/ClientProvider";

type NavTarget =
  | { view: "memory"; tab: "identity" | "knowledge" | "history" }
  | { view: "schedule" }
  | { view: "tasks" }
  | { view: "workspace" };

type RangeKey = "now" | "week";

interface ResearchDashboardProps {
  onNavigate: (target: NavTarget) => void;
  onOpenThread: (id: string) => void;
  // False while another view (e.g. the task workspace) covers the mounted
  // chat: pause fetches, then refresh once the chat is visible again.
  visible?: boolean;
}

interface ExecEntry {
  id: string;
  created_at: string;
  agent: string;
  summary: string;
}

interface ObsNode {
  id: string;
  created_at: string;
  summary?: string;
  memory_type?: string;
}

interface DashboardData {
  obs: ObsNode[];
  exec: ExecEntry[];
  cronRuns: ScheduledTaskRun[];
  tasks: WorkspaceTask[];
  usage: CodingPlanUsageResponse | null;
  usageFailed: boolean;
}

interface AgentShare {
  agent: string;
  count: number;
  share: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

async function readJson<T>(response: Response): Promise<T | null> {
  const data = (await response.json().catch(() => null)) as T | null;
  return response.ok ? data : null;
}

function timeValue(iso: string): number {
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : 0;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "刚刚" / "42 分钟前" / "19 小时前", then compact dates for older items. */
function formatAgo(date: Date, now = new Date()): string {
  if (!Number.isFinite(date.getTime())) return "";
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 60_000) return "刚刚";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return formatCompactTime(date, now);
}

async function fetchWorkspaceTasks(): Promise<WorkspaceTask[]> {
  const config = getConfig();
  if (!config) return [];
  const client = createTaskClient({
    deploymentUrl: config.deploymentUrl,
    langsmithApiKey: config.langsmithApiKey,
  });
  const page = await client.list({});
  return page.items;
}

async function fetchCronRuns(): Promise<ScheduledTaskRun[]> {
  const config = getConfig();
  if (!config) return [];
  const apiKey =
    config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  const response = await fetch(
    `${config.deploymentUrl.replace(/\/+$/, "")}/api/cron/runs?offset=0&limit=100`,
    {
      cache: "no-store",
      headers: apiKey ? { "X-Api-Key": apiKey } : {},
    }
  );
  if (!response.ok) return [];
  const payload = await readJson<{ records?: ScheduledTaskRun[] }>(response);
  return Array.isArray(payload?.records) ? payload.records : [];
}

async function fetchCodingPlanUsage(): Promise<CodingPlanUsageResponse | null> {
  const config = getConfig();
  if (!config?.deploymentUrl) return null;
  const response = await fetch(
    `${config.deploymentUrl.replace(/\/+$/, "")}/api/coding-plan-usage`,
    { cache: "no-store" }
  ).catch(() => null);
  if (!response || !response.ok) return null;
  return readJson<CodingPlanUsageResponse>(response);
}

function InfoCard({
  title,
  icon: TitleIcon,
  className,
  action,
  children,
}: {
  title: string;
  icon: typeof Bot;
  className?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col rounded-2xl bg-muted p-4 text-left sm:p-5",
        className
      )}
    >
      <header className="flex items-center gap-1.5">
        <TitleIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
        {action ? <span className="ml-auto">{action}</span> : null}
      </header>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function EmptyLine({ text }: { text: string }) {
  return (
    <p className="px-1 py-1 text-xs leading-5 text-muted-foreground">{text}</p>
  );
}

/** Horizontal bar card from the reference: icon + label + circular count. */
function RowStatCard({
  label,
  icon: Icon,
  iconClass,
  count,
  hint,
  onClick,
}: {
  label: string;
  icon: typeof Bot;
  iconClass: string;
  count: number;
  hint: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <Icon className={cn("size-4 shrink-0", iconClass)} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
        {label}
      </span>
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-xs font-semibold tabular-nums shadow-sm",
          count > 0 ? "text-foreground" : "text-muted-foreground"
        )}
      >
        {count}
      </span>
    </>
  );
  const className =
    "flex w-full items-center gap-3 rounded-2xl bg-muted px-4 py-3 text-left";
  const aria = `${label}：${count}，${hint}`;
  if (!onClick) {
    return (
      <div className={className} title={hint} aria-label={aria}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      aria-label={aria}
      className={cn(
        className,
        "transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      {body}
    </button>
  );
}

function quotaBarClass(tone: ReturnType<typeof quotaTone>): string {
  switch (tone) {
    case "critical":
      return "bg-red-500";
    case "warning":
      return "bg-amber-500";
    case "error":
      return "bg-muted-foreground/50";
    default:
      return "bg-[var(--brand)]";
  }
}

function UsageCard({
  usage,
  usageFailed,
}: {
  usage: CodingPlanUsageResponse | null;
  usageFailed: boolean;
}) {
  const plans = visibleCodingPlans(usage?.plans);
  const plan = plans[0];
  const summary = plan ? summarizeCodingPlan(plan) : null;
  const title = plan ? `${plan.label} · 套餐用量` : "套餐用量";
  return (
    <InfoCard title={title} icon={Bot}>
      {usageFailed ? (
        <EmptyLine text="暂时无法读取套餐用量，稍后会自动重试。" />
      ) : !plan ? (
        <EmptyLine text="还没有连接中的套餐，连接后这里会展示用量。" />
      ) : !summary ? (
        <EmptyLine
          text={plan.error || "这个套餐暂时没有可用的用量窗口。"}
        />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {summary.window.label} · 已使用{" "}
            <span className="font-semibold text-foreground">
              {formatPercent(summary.percent)}
            </span>
          </p>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-background/70">
            <div
              className={cn(
                "h-full rounded-full",
                quotaBarClass(quotaTone(summary.percent, plan.status))
              )}
              style={{ width: `${Math.min(100, Math.max(0, summary.percent))}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {formatWindowAmounts(summary.window)}
            {summary.window.resetAt
              ? ` · ${formatResetCountdown(summary.window.resetAt)}`
              : ""}
          </p>
        </>
      )}
    </InfoCard>
  );
}

function ContinueCard({
  threads,
  loading,
  total,
  onOpenThread,
}: {
  threads: ThreadItem[];
  loading: boolean;
  total: number;
  onOpenThread: (id: string) => void;
}) {
  return (
    <InfoCard
      title="值得继续"
      icon={History}
      action={
        <span className="text-[11px] tabular-nums text-muted-foreground/80">
          {loading ? "…" : `${total} 个会话`}
        </span>
      }
    >
      {loading ? (
        <EmptyLine text="正在读取会话…" />
      ) : threads.length === 0 ? (
        <EmptyLine text="还没有可以继续的会话，在下方发条消息开始第一段对话吧。" />
      ) : (
        <div className="space-y-0.5">
          {threads.map((thread) => {
            const when = formatAgo(thread.updatedAt);
            return (
              <button
                key={thread.id}
                type="button"
                onClick={() => onOpenThread(thread.id)}
                title={`打开会话：${thread.title}`}
                aria-label={`打开会话：${thread.title}${when ? `，${when}` : ""}`}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <History
                  className="size-3.5 shrink-0 text-[var(--brand)]"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                  {thread.title}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/85">
                  {when}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </InfoCard>
  );
}

function heatLevel(count: number): string {
  // Tailwind v3 无法给任意 var() 颜色加透明度修饰符（bg-[var(--brand)]/70 不生成 CSS），
  // 层级用实心品牌色 + opacity 工具类表达。
  if (count <= 0) return "bg-background/70";
  if (count <= 2) return "bg-[var(--brand)] opacity-25";
  if (count <= 5) return "bg-[var(--brand)] opacity-45";
  if (count <= 9) return "bg-[var(--brand)] opacity-70";
  return "bg-[var(--brand)]";
}

function ActivityStatCard({
  total,
  execWeek,
  obsWeek,
  cronWeek,
  daily,
  now,
  onNavigate,
}: {
  total: number;
  execWeek: number;
  obsWeek: number;
  cronWeek: number;
  daily: Map<string, number>;
  now: Date;
  onNavigate: ResearchDashboardProps["onNavigate"];
}) {
  const mdFmt = new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
  const days = Array.from(
    { length: 28 },
    (_, i) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - 27 + i)
  );
  return (
    <InfoCard title="近 7 天活动" icon={Activity}>
      <p className="text-2xl font-semibold leading-none tabular-nums text-foreground">
        {total}
        <span className="ml-1 text-xs font-medium text-muted-foreground">
          次
        </span>
      </p>
      <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <button type="button" className="hover:text-foreground hover:underline" aria-label={`打开金乌记忆历史记录，执行 ${execWeek} 次`} onClick={() => onNavigate({ view: "memory", tab: "history" })}>
          执行 {execWeek}
        </button>
        <button type="button" className="hover:text-foreground hover:underline" aria-label={`打开金乌记忆图谱，观察 ${obsWeek} 次`} onClick={() => onNavigate({ view: "memory", tab: "knowledge" })}>
          观察 {obsWeek}
        </button>
        <button type="button" className="hover:text-foreground hover:underline" aria-label={`打开定时任务，执行 ${cronWeek} 次`} onClick={() => onNavigate({ view: "schedule" })}>
          定时 {cronWeek}
        </button>
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground/80">近 4 周每日活动</p>
      <div
        role="img"
        aria-label="近 4 周每日活动热力图"
        className="mt-1.5 grid w-fit grid-cols-7 gap-1.5"
      >
        {days.map((day) => {
          const count = daily.get(localDayKey(day)) ?? 0;
          return (
            <span
              key={localDayKey(day)}
              title={`${mdFmt.format(day)} · ${count} 条活动`}
              aria-hidden="true"
              className={cn("size-3 rounded-[4px]", heatLevel(count))}
            />
          );
        })}
      </div>
    </InfoCard>
  );
}

function PartnersCard({
  shares,
  className,
}: {
  shares: { total: number; items: AgentShare[] };
  className?: string;
}) {
  return (
    <InfoCard
      title="搭档"
      icon={Bot}
      className={className}
      action={
        <span className="text-[11px] tabular-nums text-muted-foreground/80">
          近 7 天 {shares.total} 次执行
        </span>
      }
    >
      {shares.items.length === 0 ? (
        <EmptyLine text="近 7 天还没有智能体执行记录。" />
      ) : (
        <div className="space-y-2">
          {shares.items.map(({ agent, share }) => (
            <div key={agent} className="flex items-center gap-3">
              <span
                className="w-28 shrink-0 truncate text-xs font-medium text-foreground"
                title={agent}
              >
                {agent}
              </span>
              <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-background/70">
                <span
                  className="block h-full rounded-full bg-[var(--brand)]"
                  style={{ width: `${Math.max(2, share * 100)}%` }}
                />
              </span>
              <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {Math.round(share * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </InfoCard>
  );
}

export function ResearchDashboard({
  onNavigate,
  onOpenThread,
  visible = true,
}: ResearchDashboardProps) {
  const { agentRuntime } = useRuntimeStatus();
  const { data: threadPages, isLoading: threadsLoading } = useThreads({
    limit: 100,
  });
  const [range, setRange] = useState<RangeKey>("now");
  const [collapsed, setCollapsed] = useState(false);
  const [data, setData] = useState<DashboardData | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    // The chat surface stays mounted (display:none) under other views, so
    // counts would go stale after task edits there; refetch on return.
    if (!visible) return;
    const reqId = ++reqRef.current;
    (async () => {
      try {
        const [obsRes, execRes, workspaceTasks, cronRuns, usage] =
          await Promise.all([
            fetch("/api/memory/observations", { cache: "no-store" }).catch(
              () => null
            ),
            fetch("/api/memory/executions", { cache: "no-store" }).catch(
              () => null
            ),
            fetchWorkspaceTasks().catch(() => [] as WorkspaceTask[]),
            fetchCronRuns().catch(() => [] as ScheduledTaskRun[]),
            fetchCodingPlanUsage(),
          ]);
        const obs = obsRes
          ? await readJson<{ nodes?: ObsNode[] }>(obsRes)
          : null;
        const exec = execRes
          ? await readJson<{ entries?: ExecEntry[] }>(execRes)
          : null;
        if (reqRef.current !== reqId) return;
        setData({
          obs: Array.isArray(obs?.nodes) ? obs.nodes : [],
          exec: Array.isArray(exec?.entries) ? exec.entries : [],
          cronRuns,
          tasks: workspaceTasks,
          usage,
          usageFailed: usage === null,
        });
      } catch {
        if (reqRef.current === reqId) {
          setData({
            obs: [],
            exec: [],
            cronRuns: [],
            tasks: [],
            usage: null,
            usageFailed: true,
          });
        }
      }
    })();
  }, [agentRuntime, visible]);

  const threads = useMemo(() => (threadPages ?? []).flat(), [threadPages]);
  const waiting = useMemo(
    () =>
      threads
        .filter((t) => t.needsUserInput || t.status === "interrupted")
        .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime()),
    [threads]
  );
  const running = useMemo(
    () =>
      threads
        .filter((t) => t.status === "busy")
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    [threads]
  );
  const recentThreads = useMemo(
    () =>
      [...threads]
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, 3),
    [threads]
  );
  const dailyActivity = useMemo(() => {
    const map = new Map<string, number>();
    const bump = (iso: string) => {
      const ms = timeValue(iso);
      if (!ms) return;
      const key = localDayKey(new Date(ms));
      map.set(key, (map.get(key) ?? 0) + 1);
    };
    for (const entry of data?.exec ?? []) bump(entry.created_at);
    for (const node of data?.obs ?? []) bump(node.created_at);
    for (const run of data?.cronRuns ?? []) bump(run.started_at);
    return map;
  }, [data]);

  if (!data) return null;

  const now = new Date();
  const weekCutoff = now.getTime() - WEEK_MS;
  const execWeek = data.exec.filter(
    (entry) => timeValue(entry.created_at) >= weekCutoff
  );
  const obsWeekCount = data.obs.filter(
    (node) => timeValue(node.created_at) >= weekCutoff
  ).length;
  const cronWeekCount = data.cronRuns.filter(
    (run) => timeValue(run.started_at) >= weekCutoff
  ).length;

  const agentCounts = new Map<string, number>();
  for (const entry of execWeek) {
    const name = entry.agent || "agent";
    agentCounts.set(name, (agentCounts.get(name) ?? 0) + 1);
  }
  const agentShares = {
    total: execWeek.length,
    items: [...agentCounts.entries()]
      .map(([agent, count]) => ({
        agent,
        count,
        share: execWeek.length > 0 ? count / execWeek.length : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4),
  };

  const openTasks = data.tasks.filter((t) => !isTaskClosed(t.status));
  const activeTasks = openTasks.filter(
    (t) => t.status === "in_progress" || t.status === "in_review"
  );
  const completedWeekCount = data.tasks.filter(
    (t) => t.completed_at && timeValue(t.completed_at) >= weekCutoff
  ).length;

  const last7Days = Array.from(
    { length: 7 },
    (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
  );
  const weekActivityTotal = last7Days.reduce(
    (sum, day) => sum + (dailyActivity.get(localDayKey(day)) ?? 0),
    0
  );

  const pendingTotal = waiting.length + running.length + activeTasks.length;
  const nowSuffix = threadsLoading
    ? "读取中"
    : pendingTotal > 0
      ? `${pendingTotal} 项待处理`
      : "一切就绪";

  const pillClass =
    "rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="mt-6 w-full max-w-xl sm:mt-8">
      <div className="relative flex items-center justify-center">
        <div
          role="group"
          aria-label="信息时间范围"
          className="flex items-center gap-1 rounded-full bg-muted p-1"
        >
          <button
            type="button"
            aria-pressed={range === "now"}
            onClick={() => {
              setRange("now");
              setCollapsed(false);
            }}
            className={cn(
              pillClass,
              range === "now"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            现在
            <span className="ml-1 text-muted-foreground">
              · {nowSuffix}
            </span>
          </button>
          <button
            type="button"
            aria-pressed={range === "week"}
            onClick={() => {
              setRange("week");
              setCollapsed(false);
            }}
            className={cn(
              pillClass,
              range === "week"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <span className="flex items-center gap-1.5">
              最近 7 天
              <span
                className="hidden items-center gap-[3px] sm:flex"
                aria-hidden="true"
              >
                {[...last7Days].reverse().map((day) => (
                  <span
                    key={localDayKey(day)}
                    className={cn(
                      "size-1.5 rounded-[2px]",
                      (dailyActivity.get(localDayKey(day)) ?? 0) > 0
                        ? "bg-[var(--brand)] opacity-70"
                        : "bg-foreground/15"
                    )}
                  />
                ))}
              </span>
              <span className="text-muted-foreground">
                · {weekActivityTotal} 条
              </span>
            </span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
          aria-controls="welcome-dashboard-body"
          title={collapsed ? "展开信息卡" : "收起信息卡"}
          className="absolute right-0 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? (
            <ChevronDown className="size-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>

      <div
        id="welcome-dashboard-body"
        className={collapsed ? "hidden" : undefined}
      >
        {range === "now" ? (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            <div className="flex flex-col gap-2.5">
              <RowStatCard
                label="需要你处理"
                icon={CircleAlert}
                iconClass="text-orange-500"
                count={waiting.length}
                hint={
                  waiting.length > 0
                    ? "打开等待最久的一条会话"
                    : "现在没有等待你处理的会话"
                }
                onClick={
                  waiting.length > 0
                    ? () => onOpenThread(waiting[0].id)
                    : undefined
                }
              />
              <RowStatCard
                label="运行中"
                icon={Activity}
                iconClass="text-blue-500"
                count={running.length}
                hint={
                  running.length > 0
                    ? "打开最新一个运行中的会话"
                    : "现在没有正在运行的会话"
                }
                onClick={
                  running.length > 0
                    ? () => onOpenThread(running[0].id)
                    : undefined
                }
              />
              <RowStatCard
                label="进行中任务"
                icon={ClipboardList}
                iconClass="text-[var(--brand)]"
                count={activeTasks.length}
                hint={
                  openTasks.length > 0
                    ? `任务工作区共 ${openTasks.length} 个待办`
                    : "任务工作区暂无待办"
                }
                onClick={() => onNavigate({ view: "tasks" })}
              />
            </div>
            <div className="flex flex-col gap-2.5">
              <UsageCard usage={data.usage} usageFailed={data.usageFailed} />
              <ContinueCard
                threads={recentThreads}
                loading={threadsLoading}
                total={threads.length}
                onOpenThread={onOpenThread}
              />
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <ActivityStatCard
                total={weekActivityTotal}
                execWeek={execWeek.length}
                obsWeek={obsWeekCount}
                cronWeek={cronWeekCount}
                daily={dailyActivity}
                now={now}
                onNavigate={onNavigate}
              />
              <div className="flex flex-col gap-2.5">
                <InfoCard title="用得最多的智能体" icon={Bot}>
                  {agentShares.items[0] ? (
                    <>
                      <p className="truncate text-lg font-semibold text-foreground">
                        {agentShares.items[0].agent}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        占近 7 天执行的{" "}
                        {Math.round(agentShares.items[0].share * 100)}%
                      </p>
                    </>
                  ) : (
                    <EmptyLine text="近 7 天还没有智能体执行记录。" />
                  )}
                </InfoCard>
                <button
                  type="button"
                  onClick={() => onNavigate({ view: "tasks" })}
                  aria-label={`近 7 天完成的任务：${completedWeekCount} 个`}
                  className="flex min-w-0 flex-col rounded-2xl bg-muted p-4 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
                >
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    近 7 天完成的任务
                  </h3>
                  <p className="mt-3 text-2xl font-semibold leading-none tabular-nums text-foreground">
                    {completedWeekCount}
                    <span className="ml-1 text-xs font-medium text-muted-foreground">
                      个
                    </span>
                  </p>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {completedWeekCount > 0
                      ? "在任务工作区标记完成"
                      : "完成后会出现在这里"}
                  </p>
                </button>
              </div>
            </div>
            <PartnersCard className="mt-2.5" shares={agentShares} />
          </div>
        )}
      </div>
    </div>
  );
}
