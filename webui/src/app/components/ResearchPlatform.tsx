"use client";

import React, { useEffect, useState } from "react";
import { ReadOnlyMarkdown } from "./MarkdownSidebar";
import { MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import { isMarkdownFile } from "@/lib/fileLink";
import { cronRunFileUrl, fetchCronRunFileText } from "@/lib/cronMessages";
import { createPortal } from "react-dom";
import Image from "next/image";
import useSWR from "swr";
import { useQueryState } from "nuqs";
import { ArrowUpRight, BookOpen, Bot, ChevronRight, Database, FolderOpen, Home, Newspaper, Pin, Plus, Search, Sun, Telescope, Zap } from "@/components/kubai-icons";
import { WorkbenchSolarBrief } from "@/app/components/WorkbenchSolarBrief";
import {
  DeliverablePreview,
  WorkbenchMessageBanner,
  WorkbenchMessages,
  useWorkbenchMessages,
  type MessageFilter,
} from "@/app/components/WorkbenchMessages";
import { useThreads } from "@/app/hooks/useThreads";
import { needsAttention } from "@/lib/cronMessages";
import { fetchDataSources } from "@/lib/dataSources";
import { fetchKbOverview } from "@/lib/knowledgeBase";
import { formatCompactTime } from "@/lib/time";
import type { LiveSolarTarget } from "@/lib/solarLive";
import { useRuntimeStatus } from "@/providers/ClientProvider";

type Destination = { label: string; icon: React.ComponentType<{ className?: string }>; view?: string; note?: string };
const groups: { title: string; items: Destination[] }[] = [
  { title: "研究", items: [
    { label: "工作台", icon: Home, view: "home" },
    { label: "金乌科研助手", icon: Bot, view: "chat" },
    { label: "观测设施", icon: Telescope, view: "observatories" },
    { label: "太阳活动", icon: Sun, view: "solar" },
    { label: "数据中心", icon: Database, view: "data" },
    { label: "每日论文", icon: Newspaper, view: "papers" },
    { label: "知识库", icon: BookOpen, view: "wiki" },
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

const workbenchClock = {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
} as const;
const utcClock = new Intl.DateTimeFormat("en-GB", { ...workbenchClock, timeZone: "UTC" });
const utcPlus8Clock = new Intl.DateTimeFormat("en-GB", { ...workbenchClock, timeZone: "Etc/GMT-8" });

function WorkbenchTopline() {
  const [now, setNow] = useState<{ date: string; weekday: string; utc: string; utcPlus8: string; greeting: string } | null>(null);
  useEffect(() => {
    const render = () => {
      const current = new Date();
      const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" }).format(current);
      const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(current);
      setNow({
        date, weekday, utc: utcClock.format(current), utcPlus8: utcPlus8Clock.format(current),
        greeting: greetingFor(current.getHours()),
      });
    };
    render();
    const timer = window.setInterval(render, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="workbench-topline">
      <div className="workbench-topline-meta font-mono" suppressHydrationWarning>
        {now && <>
          <span>{now.date} · {now.weekday}</span>
          <span className="workbench-topline-clocks">
            <span>UTC {now.utc}</span>
            <span>UTC+8 {now.utcPlus8}</span>
          </span>
        </>}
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

function threadCategory(title: string): string | null {
  if (/调研|论文|综述|文献|survey|literature/i.test(title)) return "调研";
  if (/实验|试验|训练|experiment/i.test(title)) return "实验";
  if (/分析|预测|统计|analy[sz]|forecast/i.test(title)) return "分析";
  return null;
}

const researchStarters = [
  { label: "预测 24h 内耀斑", prompt: "请给出未来 24 小时的太阳耀斑预报报告。", icon: Zap },
  { label: "调研最新论文", prompt: "请调研太阳耀斑预测方向的最新论文，概述研究发现并附原文链接。", icon: BookOpen },
];

export function ResearchWorkbench({ onView, onNewResearch, onOpenThread, onOpenSolar, onOpenDraft }: {
  onView: (view: string) => void;
  onNewResearch: () => void;
  onOpenThread: (threadId: string) => void;
  onOpenSolar: (target: LiveSolarTarget) => void;
  onOpenDraft: (prompt: string) => void;
}) {
  const { backendReady } = useRuntimeStatus();
  const [, setTaskId] = useQueryState("taskId");
  const [, setCronId] = useQueryState("cronId");
  const { data, error, mutate, isValidating } = useThreads({ enabled: backendReady, limit: 12 });
  const { data: kbOverview } = useSWR(backendReady ? "/api/kb/overview" : null, fetchKbOverview, workbenchSwrOptions);
  const { data: dataSources } = useSWR(backendReady ? "/api/data-sources" : null, fetchDataSources, workbenchSwrOptions);
  const { data: cronMessages, error: cronMessagesError } = useWorkbenchMessages(backendReady);
  const [activeFeed, setActiveFeed] = useState<"threads" | "messages">("threads");
  const [messageFilter, setMessageFilter] = useState<MessageFilter>("all");
  const [previewFile, setPreviewFile] = useState<{ runId: string; name: string } | null>(null);
  const sidebar = React.useContext(MarkdownSidebar);
  function previewDelivery(runId: string, name: string) {
    if (!sidebar || !isMarkdownFile(name)) {
      setPreviewFile({ runId, name });
      return;
    }
    sidebar.open(close => <ReadOnlyMarkdown
      path={name}
      load={() => fetchCronRunFileText(runId, name)}
      download={<a className="rounded px-2 py-1 hover:bg-[var(--surface-hover)]" href={cronRunFileUrl(runId, name, true)} download>下载</a>}
      onClose={close}
    />);
  }
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const recentThreads = data?.[0] ?? [];
  const messageList = cronMessages ?? [];
  useEffect(() => {
    if (backendReady && cronMessages?.length) void mutate();
  }, [backendReady, cronMessages, mutate]);
  const messageCount = messageList.length;
  const deliverableCount = messageList.filter(item => item.deliverables.length > 0).length;
  const errorMessageCount = messageList.filter(needsAttention).length;
  const hasMessageError = errorMessageCount > 0;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = recentThreads
    .map(thread => ({ thread, state: threadStateLabel(thread.status, thread.needsUserInput) }))
    .filter(({ thread, state }) => (!filter || state?.text === filter) && thread.title.toLocaleLowerCase().includes(normalizedQuery));

  let recentStatus = "正在加载研究会话…";
  if (!backendReady) recentStatus = "后端未连接";
  else if (error) recentStatus = "无法加载研究会话";
  else if (data) recentStatus = recentThreads.length ? "没有匹配的研究" : "暂无研究会话";

  const showStarters = backendReady && data && !error && recentThreads.length === 0;
  const enabledSourceCount = dataSources?.sources.filter(source => source.enabled).length;

  return (
    <main className="research-page h-full overflow-hidden" aria-labelledby="workbench-title">
      <div className="workbench-sheet">
        <header className="workbench-topbar">
          <h2 id="workbench-title" className="sr-only">科研工作台</h2>
          <WorkbenchTopline />
          <div className="workbench-topbar-actions">
            {(kbOverview || enabledSourceCount != null) && (
              <div className="workbench-env-strip" aria-label="平台概览">
                {kbOverview && (
                  <button type="button" className="workbench-env-chip" onClick={() => onView("wiki")}>
                    <BookOpen className="size-3.5" aria-hidden="true" />
                    <span>知识库</span>
                    <strong className="font-mono">{kbOverview.entries}</strong>
                  </button>
                )}
                {enabledSourceCount != null && (
                  <button type="button" className="workbench-env-chip" onClick={() => onView("data")}>
                    <Database className="size-3.5" aria-hidden="true" />
                    <span>数据源</span>
                    <strong className="font-mono">{enabledSourceCount}</strong>
                  </button>
                )}
              </div>
            )}
            <button type="button" aria-label="新建研究任务" onClick={onNewResearch} className="workbench-primary-btn">
              <Plus className="size-4" aria-hidden="true" /> 新建研究
            </button>
          </div>
        </header>

        <div className="workbench-columns">
          <div className="workbench-workpanel">
            <section
              className="workbench-main-card"
              aria-labelledby={activeFeed === "threads" ? "recent-research-title" : "inbox-title"}
            >
              <h3
                id={activeFeed === "threads" ? "recent-research-title" : "inbox-title"}
                className="sr-only"
              >
                {activeFeed === "threads" ? "会话记录" : "消息"}
              </h3>
              <div className="workbench-card-head">
                <div className="workbench-feed-tabs" role="tablist" aria-label="工作区动态">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeFeed === "threads"}
                    className="workbench-feed-tab"
                    onClick={() => { setMessageFilter("all"); setActiveFeed("threads"); }}
                  >
                    <span>会话记录</span>
                    {recentThreads.length > 0 && (
                      <span className="workbench-feed-count font-mono">{recentThreads.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeFeed === "messages"}
                    className="workbench-feed-tab"
                    onClick={() => setActiveFeed("messages")}
                  >
                    <span>消息</span>
                    {messageCount > 0 && (
                      <span className="workbench-feed-count font-mono" data-alert={hasMessageError || undefined}>
                        {messageCount}
                      </span>
                    )}
                  </button>
                </div>

                {activeFeed === "threads" ? (
                  <div className="workbench-head-controls">
                    <label className="workbench-search">
                      <Search className="size-3.5 shrink-0" aria-hidden="true" />
                      <input aria-label="搜索会话记录" placeholder="搜索研究标题…" value={query} onChange={event => setQuery(event.target.value)} />
                    </label>
                    <select aria-label="筛选会话状态" className="workbench-thread-filter" value={filter} onChange={event => setFilter(event.target.value)}>
                      <option value="">全部状态</option>
                      <option>运行中</option>
                      <option>待确认</option>
                      <option>异常</option>
                    </select>
                  </div>
                ) : (
                  messageCount > 0 && (
                    <div className="inbox-filter-bar" role="group" aria-label="筛选消息">
                      {([
                        { id: "all", label: "全部", count: messageCount },
                        { id: "error", label: "待处理", count: errorMessageCount },
                        { id: "deliverables", label: "含交付物", count: deliverableCount },
                      ] as const).map(item => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={messageFilter === item.id}
                          className="inbox-filter-pill"
                          onClick={() => setMessageFilter(item.id)}
                        >
                          <span>{item.label}</span>
                          <span className="inbox-filter-count font-mono">{item.count}</span>
                        </button>
                      ))}
                    </div>
                  )
                )}
              </div>

              {activeFeed === "threads" ? (
                <div className="workbench-threads-region">
                  {filtered.length > 0 ? (
                    <ul className="workbench-thread-list">
                      {filtered.map(({ thread, state }) => {
                        const category = threadCategory(thread.title);
                        const desc = thread.description?.trim();
                        const showDesc = Boolean(desc && desc !== thread.title.trim());
                        return (
                          <li key={thread.id}>
                            <button type="button" onClick={() => onOpenThread(thread.id)} className="workbench-thread-row">
                              <span className="workbench-thread-summary">
                                <span className="workbench-thread-title-line">
                                  <span className="workbench-thread-title">
                                    {thread.pinned && <Pin className="size-3.5 shrink-0 text-[var(--brand)]" aria-label="已置顶" />}
                                    <span className="truncate" title={thread.title}>{thread.title}</span>
                                  </span>
                                  {category && <span className="workbench-thread-category">{category}</span>}
                                  {state && <span className="research-status" data-state={state.tone}>{state.text}</span>}
                                </span>
                                {showDesc && (
                                  <span className="workbench-thread-description" title={desc}>{desc}</span>
                                )}
                              </span>
                              <span className="workbench-thread-right">
                                <time className="font-mono" dateTime={thread.updatedAt.toJSON() ?? undefined}>{formatCompactTime(thread.updatedAt)}</time>
                                <ChevronRight className="workbench-thread-chevron size-3.5" aria-hidden="true" />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="workbench-list-status">
                      {showStarters && <span className="workbench-empty-icon"><FolderOpen className="size-6" aria-hidden="true" /></span>}
                      <p role="status">{recentStatus}</p>
                      {showStarters && (
                        <p className="workbench-empty-help">从下方快速开始入口选择示例，或直接新建研究。</p>
                      )}
                      {backendReady && error && (
                        <button type="button" className="workbench-action" disabled={isValidating} onClick={() => void mutate()}>重试</button>
                      )}
                    </div>
                  )}

                  {cronMessages && cronMessages.length > 0 && (
                    <WorkbenchMessageBanner
                      messages={cronMessages}
                      onOpenAll={() => setActiveFeed("messages")}
                      onPreview={previewDelivery}
                    />
                  )}
                </div>
              ) : (
                <WorkbenchMessages
                  enabled={backendReady}
                  onOpenSource={message => {
                    if (message.taskId) {
                      void setTaskId(message.taskId);
                      onView("tasks");
                    } else if (message.threadId) onOpenThread(message.threadId);
                    else if (message.trigger === "reminder") onView("bot");
                    else if (["upload", "kb_upload"].includes(message.trigger)) onView("wiki");
                    else {
                      void setCronId(message.jobId);
                      onView("schedule");
                    }
                  }}
                  messages={cronMessages}
                  error={cronMessagesError}
                  filter={messageFilter}
                  onPreview={previewDelivery}
                />
              )}
            </section>

            <footer className="workbench-quickstart" aria-label="快速开始">
              <span className="workbench-quickstart-kicker">快速开始</span>
              <div className="workbench-quickstart-actions">
                {researchStarters.map(({ icon: Icon, label, prompt }) => (
                  <button key={label} type="button" className="workbench-starter" onClick={() => onOpenDraft(prompt)}>
                    <Icon className="size-3.5" aria-hidden="true" /> {label}
                    <ArrowUpRight className="size-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </footer>
          </div>

          <WorkbenchSolarBrief backendReady={backendReady} onOpenSolar={onOpenSolar} />
        </div>
      </div>
      {previewFile && (
        <DeliverablePreview
          runId={previewFile.runId}
          name={previewFile.name}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </main>
  );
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
