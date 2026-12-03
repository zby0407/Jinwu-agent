"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import useSWR from "swr";
import { Plus, Search, BookOpen, Bot, BrainCircuit, CalendarClock, Database, Home, Orbit, Pin, Sun, Telescope, Wrench, Blocks } from "lucide-react";
import { WorkbenchSolarBrief } from "@/app/components/WorkbenchSolarBrief";
import { useThreads } from "@/app/hooks/useThreads";
import { fetchDataSources } from "@/lib/dataSources";
import { fetchKbOverview } from "@/lib/knowledgeBase";
import { formatCompactTime } from "@/lib/time";
import { useRuntimeStatus } from "@/providers/ClientProvider";

type Destination = { label: string; icon: React.ComponentType<{ className?: string }>; view?: string; note?: string };
const groups: { title: string; items: Destination[] }[] = [
  { title: "研究", items: [
    { label: "工作台", icon: Home, view: "home" },
    { label: "金乌科研助手", icon: Bot, view: "chat" },
    { label: "观测设施", icon: Telescope, view: "observatories" },
    { label: "太阳活动", icon: Sun, view: "solar" },
    { label: "数据中心", icon: Database, view: "data" },
    { label: "知识库", icon: BookOpen, view: "wiki" },
  ] },
  { title: "协同与工具", items: [
    { label: "模型管理", icon: Orbit, view: "models" },
    { label: "连接", icon: Wrench, view: "tools" },
    { label: "技能", icon: Blocks, view: "skills" },
    { label: "金乌记忆", icon: BrainCircuit, view: "memory" },
    { label: "定时任务", icon: CalendarClock, view: "schedule" },
  ] },
];

export function PlatformNavigation({ view, compact = false, onView, onClose }: {
  view: string | null;
  compact?: boolean;
  onView: (view: string) => void;
  onClose?: () => void;
}) {
  const [hint, setHint] = useState<{ label: string; left: number; top: number } | null>(null);
  const showHint = (button: HTMLButtonElement, label: string) => {
    if (!compact) return;
    const bounds = button.getBoundingClientRect();
    setHint({ label, left: bounds.right + 10, top: bounds.top + bounds.height / 2 });
  };

  return (
    <nav aria-label="平台导航" data-compact={compact} className="platform-navigation min-h-0 overflow-y-auto" onScroll={() => setHint(null)}>
      {groups.map(group => (
        <div key={group.title} className="platform-navigation-group">
          <h2 className="platform-navigation-heading" aria-hidden={compact || undefined}>
            <span>{group.title}</span>
          </h2>
          <div className="platform-navigation-items">
            {group.items.map(item => (
              <button key={item.label} type="button"
                aria-label={item.label}
                aria-current={item.view === (view ?? "chat") ? "page" : undefined}
                onPointerEnter={event => { if (event.pointerType === "mouse") showHint(event.currentTarget, item.label); }}
                onPointerLeave={() => setHint(null)}
                onFocus={event => { if (event.currentTarget.matches(":focus-visible")) showHint(event.currentTarget, item.label); }}
                onBlur={() => setHint(null)}
                onKeyDown={event => { if (event.key === "Escape") setHint(null); }}
                onClick={() => {
                  setHint(null);
                  if (item.view) onView(item.view);
                  onClose?.();
                }}
                className="platform-navigation-button platform-blue-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <item.icon className="size-[18px] shrink-0" aria-hidden="true" />
                <span aria-hidden="true" className="platform-navigation-label">{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {compact && hint && createPortal(
        <span role="tooltip" className="platform-navigation-hint" style={{ left: hint.left, top: hint.top }}>
          {hint.label}
        </span>, document.body
      )}
    </nav>
  );
}

function greetingFor(hour: number) {
  if (hour < 6) return "凌晨好";
  if (hour < 9) return "早上好";
  if (hour < 12) return "上午好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function WorkbenchTopline() {
  const [now, setNow] = useState<{ date: string; weekday: string; utc: string; greeting: string } | null>(null);
  useEffect(() => {
    const render = () => {
      const current = new Date();
      const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }).format(current);
      const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(current);
      const utc = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(current);
      setNow({ date, weekday, utc, greeting: greetingFor(current.getHours()) });
    };
    render();
    const timer = window.setInterval(render, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="workbench-topline">
      <div className="workbench-topline-meta font-mono" suppressHydrationWarning>
        {now ? `${now.date} · ${now.weekday} · UTC ${now.utc}` : ""}
      </div>
      <h2 className="workbench-greeting">{now?.greeting ?? ""}</h2>
    </div>
  );
}

const workbenchSwrOptions = {
  revalidateOnFocus: false,
  shouldRetryOnError: false,
};

function threadStateLabel(status: string, needsUserInput: boolean) {
  if (needsUserInput || status === "interrupted") return { text: "待确认", tone: "busy" as const };
  if (status === "busy") return { text: "运行中", tone: "busy" as const };
  if (status === "error") return { text: "异常", tone: "error" as const };
  return null;
}

export function ResearchWorkbench({ onView, onNewResearch, onOpenThread }: {
  onView: (view: string) => void;
  onNewResearch: () => void;
  onOpenThread: (threadId: string) => void;
}) {
  const { backendReady } = useRuntimeStatus();
  const { data, error, mutate, isValidating } = useThreads({ enabled: backendReady, limit: 8 });
  const { data: kbOverview } = useSWR(backendReady ? "/api/kb/overview" : null, fetchKbOverview, workbenchSwrOptions);
  const { data: dataSources } = useSWR(backendReady ? "/api/data-sources" : null, fetchDataSources, workbenchSwrOptions);
  const [query, setQuery] = useState("");
  const recentThreads = data?.[0] ?? [];
  const filtered = recentThreads.filter(thread => thread.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  let recentStatus = "正在加载研究会话…";
  if (!backendReady) recentStatus = "后端未连接";
  else if (error) recentStatus = "无法加载研究会话";
  else if (data) recentStatus = query ? "没有匹配的研究" : "暂无研究会话";

  const enabledSourceCount = dataSources?.sources.filter(source => source.enabled).length;

  return <main className="research-page h-full overflow-y-auto" aria-labelledby="workbench-title">
    <h2 id="workbench-title" className="sr-only">科研工作台</h2>
    <div className="workbench-sheet">
      <WorkbenchSolarBrief backendReady={backendReady} onView={onView} />

      <section className="workbench-workpanel" aria-labelledby="recent-research-title">
        <div className="workbench-topbar">
          <WorkbenchTopline />
          <button type="button" aria-label="新建研究任务" onClick={onNewResearch} className="workbench-primary-btn">
            <Plus className="size-3.5" aria-hidden="true" /> 新建研究
          </button>
        </div>

        <div className="workbench-thread-head">
          <h3 id="recent-research-title" className="workbench-thread-title-group">
            最近研究
            {filtered.length > 0 && <span className="workbench-count-badge font-mono">{filtered.length}</span>}
          </h3>
          <label className="workbench-search">
            <Search className="size-3.5 shrink-0" aria-hidden="true" />
            <input aria-label="筛选最近研究" placeholder="搜索研究标题…" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
        </div>

        {filtered.length > 0 ? (
          <ul className="workbench-thread-list">
            {filtered.map(thread => {
              const state = threadStateLabel(thread.status, thread.needsUserInput);
              return (
                <li key={thread.id}>
                  <button type="button" onClick={() => onOpenThread(thread.id)} className="workbench-thread-row">
                    <span className="workbench-thread-left">
                      {thread.pinned
                        ? <Pin className="size-3.5 shrink-0 text-[var(--brand)]" aria-label="已置顶" />
                        : <span className="workbench-thread-dot" aria-hidden="true" />}
                      <span className="workbench-thread-name truncate" title={thread.title}>{thread.title}</span>
                    </span>
                    <span className="workbench-thread-right">
                      {state && <span className="research-status" data-state={state.tone}>{state.text}</span>}
                      <time className="font-mono" dateTime={thread.updatedAt.toJSON() ?? undefined}>{formatCompactTime(thread.updatedAt)}</time>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div role="status" className="workbench-list-status">
            <span>{recentStatus}</span>
            {backendReady && error && (
              <button type="button" className="workbench-action ml-3" disabled={isValidating} onClick={() => void mutate()}>
                重试
              </button>
            )}
          </div>
        )}

        <div className="workbench-sheet-footer">
          <span className="workbench-overview" aria-label="平台概览">
            平台概览
            {kbOverview && (
              <button type="button" className="workbench-overview-link" onClick={() => onView("wiki")}>
                知识库 {kbOverview.entries} 条目
              </button>
            )}
            {enabledSourceCount != null && (
              <button type="button" className="workbench-overview-link" onClick={() => onView("data")}>
                {enabledSourceCount} 个数据源在线
              </button>
            )}
          </span>
          <span className="font-mono">{backendReady ? "本机服务就绪" : "服务连接中"}</span>
        </div>
      </section>
    </div>
  </main>;
}

export function PlatformPlaceholder({ title, description, onChat, image }: { title: string; description: string; onChat: () => void; image?: string }) {
  return <main className="platform-workbench h-full overflow-y-auto bg-background p-6 text-foreground">
    <div className="mx-auto max-w-3xl pt-4 sm:pt-8">
      {image && <div className="relative mb-5 h-44 overflow-hidden rounded-2xl sm:h-60"><Image src={image} alt="怀柔基地观测设施实景" fill sizes="(max-width: 768px) 100vw, 768px" className="object-cover object-center" /></div>}
      <div className="rounded-xl border border-border bg-card p-6 sm:p-8">
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
        <button type="button" onClick={onChat} className="platform-blue-hover mt-5 rounded-lg border border-sky-700 px-3 py-2 text-sm text-[var(--brand)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700">前往科研助手</button>
      </div>
    </div>
  </main>;
}
