"use client";

import React, { useState, useEffect, useCallback, useRef, Suspense } from "react";
import Image from "next/image";
import { parseAsInteger, parseAsStringLiteral, useQueryState, useQueryStates } from "nuqs";
import { getConfig, saveConfig, DeploymentConfig, DEFAULT_ASSISTANT_ID } from "@/lib/config";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ClientProvider } from "@/providers/ClientProvider";
import { Menu, MessagesSquare, PanelLeftClose, PanelLeftOpen } from "@/components/kubai-icons";
import {
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { ThreadList } from "@/app/components/ThreadList";
import { ChatProvider } from "@/providers/ChatProvider";
import { CodexChatInterface, type ProjectPrompt } from "@/app/components/ChatInterface";
import { ChatSurface } from "@/app/components/ChatDotBackground";
import { SkillsMarketplace } from "@/app/components/SkillsMarketplace";
import { MemoryPanel } from "@/app/components/MemoryPanel";
import { DailyPapersView } from "@/app/components/DailyPapersView";
import { KnowledgePanel } from "@/app/components/KnowledgePanel";
import { ScheduledTasksPanel } from "@/app/components/ScheduledTasksPanel";
import { HealthIndicator } from "@/app/components/HealthIndicator";
import { GatewayUserChip } from "@/app/components/GatewayUserChip";
import { useGatewayMe } from "@/lib/gatewayMode";
import { installGatewayAuthRedirect } from "@/lib/gatewayMode";
import { useMemoryActivity } from "@/app/hooks/useMemoryActivity";
import { RealtimeActivityBridge } from "@/app/components/RealtimeActivityBridge";
import { RealtimeActivityProvider } from "@/providers/RealtimeActivityProvider";
import { setThreadAutoApprove } from "@/lib/autoApprove";
import { InspectorPanel, type InspectorTab } from "@/app/components/InspectorPanel";
import { MarkdownSidebar, useMarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import { SidebarResizeHandle } from "@/app/components/SidebarResizeHandle";
import { PlatformNavigation, ResearchWorkbench, PlatformPlaceholder } from "@/app/components/ResearchPlatform";
import { PlatformSettings, resolveSettingsSection } from "@/app/components/PlatformSettings";
import { SubAgentSettings } from "@/app/components/SubAgentSettings";
import { ProjectsSettings } from "@/app/components/ProjectsSettings";
import { ProjectHome } from "@/app/components/ProjectHome";
import { Connections } from "@/app/components/Connections";
import { ModelManagement } from "@/app/components/ModelManagement";
import { DataCenter } from "@/app/components/DataCenter";
import { UsageStatistics } from "@/app/components/UsageStatistics";
import { SolarActivity, type SolarTab } from "@/app/components/SolarActivity";
import { liveSolarSections, type LiveSolarTarget } from "@/lib/solarLive";
import type { ChatDraft } from "@/lib/researchMessage";
import { ConversationTaskChip, taskPanelSlotId, TaskWorkspace } from "@/app/components/tasks/TaskWorkspace";
import { BotWorkspace, botRailSlotId } from "@/app/components/bot/BotWorkspace";
import { BotHeader } from "@/app/components/bot/BotHeader";
import { BotEmptyState } from "@/app/components/bot/BotEmptyState";
import { useBotInfo } from "@/app/hooks/useBotInfo";
import { DEFAULT_PROJECT_ID, getActiveProjectId, PROJECT_DELETED_EVENT, setActiveProjectId } from "@/lib/projectSelection";
import { TASK_LINK_EVENT, type TaskLinkDetail } from "@/lib/taskLink";
import { createTaskClient } from "@/lib/tasks";

const historySidebarId = "research-history-sidebar";
const compactNavigationWidth = 60;
const historyMinWidth = 224;
const workspaceMinWidth = 304;
const chatMinWidthWithWorkspace = 260;
const desktopCanvasSpacing = 24;
const fitWidth = (width: number, min: number, max: number) => Math.max(min, Math.min(max, width));

interface HomePageInnerProps {
  config: DeploymentConfig;
  handleSaveConfig: (config: DeploymentConfig) => void;
}

function HomePageInner({
  config,
  handleSaveConfig,
}: HomePageInnerProps) {
  const gatewayMe = useGatewayMe();
  const [threadId, setThreadId] = useQueryState("threadId");
  const [view, setView] = useQueryState("view");
  const [taskId, setTaskId] = useQueryState("taskId");
  const [projectId, setProjectId] = useQueryState("projectId");
  const [solarTab, setSolarTab] = useQueryState("solarTab", parseAsStringLiteral<SolarTab>(["live", "cycle"]).withDefault("live"));
  const [solarTarget, setSolarTarget] = useQueryStates({
    solarSection: parseAsStringLiteral(liveSolarSections),
    solarRegion: parseAsInteger,
    solarRange: parseAsStringLiteral(["24h"]),
  });
  const selectSolarTarget = useCallback((target: LiveSolarTarget) => {
    void setSolarTarget({
      solarSection: target.section ?? null,
      solarRegion: target.region ?? null,
      solarRange: target.range ?? null,
    });
  }, [setSolarTarget]);
  const [inspector, setInspector] = useQueryState("inspector");
  const [inspectorTab, setInspectorTab] = useQueryState("inspectorTab");
  const legacyInspectorTab = view === "workspace" ? "workspace" : view === "artifacts" ? "git" : null;
  const botView = view === "bot";
  const showChat = view === null || legacyInspectorTab !== null || botView;
  const settingsSection = resolveSettingsSection(view);
  const navigationView = showChat && !botView ? null : view;
  const compactNavigation = showChat || Boolean(settingsSection) || navigationView === "tasks" || navigationView === "project" || navigationView === "bot" || navigationView === "solar" || navigationView === "wiki" || navigationView === "papers";
  const sessionsSidebarVisible = showChat || view === "tasks" || view === "project";
  const [hasAgentTasks, setHasAgentTasks] = useState(false);
  const [dismissedInspectorThread, setDismissedInspectorThread] = useState<string | null>(null);
  const bot = useBotInfo(config);
  const botThreadId = bot.info?.thread_id ?? null;
  const [viewedBotThreadId, setViewedBotThreadId] = useState<string | null>(null);
  const activeBotThreadId = viewedBotThreadId ?? botThreadId;
  const botThreadReady = !botView || (Boolean(activeBotThreadId) && threadId === activeBotThreadId);
  const [botRailOpen, setBotRailOpen] = useState(false);
  const botComposer = useRef<{ setText: (text: string) => void; focus: () => void } | null>(null);
  const registerBotComposer = useCallback((api: { setText: (text: string) => void; focus: () => void } | null) => {
    botComposer.current = api;
  }, []);
  const activeInspectorTab: InspectorTab = legacyInspectorTab ?? (
    inspectorTab === "artifacts" ? "git" :
      inspectorTab === "git" || inspectorTab === "workspace" || inspectorTab === "resources" ? inspectorTab : "activity"
  );
  const [memoryTab, setMemoryTab] = useQueryState("memoryTab");
  const [memoryObs, setMemoryObs] = useQueryState("memoryObs");
  const [memoryExec, setMemoryExec] = useQueryState("memoryExec");
  const { markSeen: markMemorySeen } = useMemoryActivity();
  const [mobileSidebar, setMobileSidebar] = useState<"navigation" | "history" | null>(null);
  const closeMobileSidebar = useCallback(() => setMobileSidebar(null), []);
  const returningChatView = useCallback(() => (
    threadId && (threadId === bot.info?.thread_id || (viewedBotThreadId !== null && threadId === viewedBotThreadId))
      ? "bot"
      : null
  ), [bot.info?.thread_id, threadId, viewedBotThreadId]);
  const navigate = useCallback((target: string) => {
    setView(target === "chat" ? returningChatView() : target);
    if (target === "solar") {
      void setSolarTab(null);
      selectSolarTarget({});
    }
    closeMobileSidebar();
  }, [closeMobileSidebar, returningChatView, selectSolarTarget, setSolarTab, setView]);
  const openSolarTarget = useCallback((target: LiveSolarTarget) => {
    void setView("solar");
    void setSolarTab(null);
    selectSolarTarget(target);
  }, [selectSolarTarget, setSolarTab, setView]);

  const refreshThreads = useRef<(() => void) | null>(null);
  const registerHistoryRefresh = useCallback((refresh: (() => void) | null) => {
    refreshThreads.current = refresh;
  }, []);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [preferredHistoryWidth, setPreferredHistoryWidth] = useState<number | null>(null);
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [preferredWorkspaceWidth, setPreferredWorkspaceWidth] = useState<number | null>(null);
  const isDesktopLayout = viewportWidth >= 768;
  // Only auto-open alongside the chat. A mobile drawer would cover the messages.
  const showTasksByDefault = isDesktopLayout && hasAgentTasks && inspector === null &&
    activeInspectorTab === "activity" && dismissedInspectorThread !== threadId;
  const inspectorOpen = showChat && !botView && (inspector === "1" || legacyInspectorTab !== null || showTasksByDefault);
  const markdown = useMarkdownSidebar(JSON.stringify([view, threadId, botView ? null : taskId, projectId]), showChat ? {
    initial: botView ? (taskId ? "task:" + taskId : undefined) :
      legacyInspectorTab || (inspectorTab ? activeInspectorTab : undefined),
    defaultTool: !botView && hasAgentTasks && inspector === null && dismissedInspectorThread !== threadId ? "activity" : undefined,
    onSelect: key => {
      if (botView) {
        setBotRailOpen(true);
        void setTaskId(key.startsWith("task:") ? key.slice(5) : null);
      } else {
        void setInspector("1");
        // A preview is transient. Keep the underlying tool as the reload target.
        if (key === "new") void setInspectorTab(null);
        else if (["activity", "workspace", "git", "resources"].includes(key)) void setInspectorTab(key);
      }
    },
    onEmpty: () => {
      if (botView) {
        setBotRailOpen(false);
        void setTaskId(null);
      } else {
        setDismissedInspectorThread(threadId);
        void setInspector(null);
        void setInspectorTab(null);
      }
    },
  } : undefined);
  const { openTool } = markdown;
  useEffect(() => {
    if (botView && taskId) setBotRailOpen(true);
  }, [botView, taskId]);
  const historyMaxWidth = Math.max(historyMinWidth,
    Math.min(448, viewportWidth - compactNavigationWidth - 360));
  const historyDefault = fitWidth(Math.round(viewportWidth * 0.22), historyMinWidth, 272);
  const historyWidth = fitWidth(
    preferredHistoryWidth ?? historyDefault,
    historyMinWidth,
    historyMaxWidth
  );
  const chatRoom = viewportWidth - compactNavigationWidth - historyWidth - desktopCanvasSpacing;
  const workspaceMaxWidth = Math.min(560, Math.max(0,
    chatRoom - chatMinWidthWithWorkspace,
  ));
  const workspaceMin = Math.min(workspaceMinWidth, workspaceMaxWidth);
  const workspaceDefault = viewportWidth >= 1100
    ? fitWidth(Math.round(viewportWidth * 0.29), workspaceMinWidth, 416)
    : 352;
  const workspaceWidth = fitWidth(preferredWorkspaceWidth ?? workspaceDefault, workspaceMin, workspaceMaxWidth);
  const [chatSessionRevision, setChatSessionRevision] = useState(0);
  const [chatDraft, setChatDraft] = useState<ChatDraft | ProjectPrompt>("");
  useEffect(() => {
    const updateLayout = () => {
      const width = window.innerWidth;
      setViewportWidth(width);
      if (width >= 768) closeMobileSidebar();
    };

    updateLayout();
    window.addEventListener("resize", updateLayout);
    return () => window.removeEventListener("resize", updateLayout);
  }, [closeMobileSidebar]);

  useEffect(() => {
    if (settingsSection === "memory") markMemorySeen();
  }, [markMemorySeen, settingsSection]);

  useEffect(() => {
    if (!legacyInspectorTab) return;
    void setInspectorTab(legacyInspectorTab);
    void setInspector("1");
    void setView(null);
  }, [legacyInspectorTab, setInspector, setInspectorTab, setView]);

  useEffect(() => {
    if (!botView) return;
    if (window.matchMedia("(min-width: 768px)").matches) setBotRailOpen(true);
    const timer = window.setInterval(() => refreshThreads.current?.(), 15_000);
    return () => window.clearInterval(timer);
  }, [botView]);

  useEffect(() => {
    if (!botView) return;
    if (!activeBotThreadId || activeBotThreadId === threadId) return;
    setThreadAutoApprove(null, false);
    void setThreadId(activeBotThreadId);
    setChatSessionRevision((revision) => revision + 1);
  }, [activeBotThreadId, botView, setThreadId, threadId]);

  const openInspectorTab = useCallback((tab: InspectorTab) => {
    if (showChat && !botView) openTool(tab);
    else {
      void setInspectorTab(tab);
      void setInspector("1");
    }
  }, [showChat, botView, openTool, setInspector, setInspectorTab]);
  const openSubAgentActivity = useCallback(() => openInspectorTab("activity"), [openInspectorTab]);
  const toggleInspector = useCallback(() => {
    if (!markdown.tabbed && markdown.preview) {
      markdown.requestClose();
      return;
    }
    if (inspectorOpen) setDismissedInspectorThread(threadId);
    void setInspector(inspectorOpen ? null : "1");
  }, [inspectorOpen, setInspector, markdown, threadId]);

  const showResearch = useCallback(() => navigate("chat"), [navigate]);
  const startNewChat = useCallback(() => {
    setThreadAutoApprove(null, false);
    setViewedBotThreadId(null);
    setThreadId(null);
    setView(null);
    setChatDraft("");
    setChatSessionRevision((revision) => revision + 1);
  }, [setThreadId, setView]);
  const startNewChatInProject = useCallback((pid: string) => {
    setActiveProjectId(pid);
    startNewChat();
  }, [startNewChat]);
  const openProjectHome = useCallback((pid: string) => {
    const targetId = pid?.trim() || DEFAULT_PROJECT_ID;
    setActiveProjectId(targetId);
    void setProjectId(targetId);
    void setView("project");
    closeMobileSidebar();
  }, [closeMobileSidebar, setProjectId, setView]);
  useEffect(() => {
    const onProjectDeleted = (event: Event) => {
      const detail = (
        event as CustomEvent<{ projectId?: string; deletedThreadIds?: string[] }>
      ).detail;
      const deletedIds = detail?.deletedThreadIds ?? [];
      if (threadId && deletedIds.includes(threadId)) {
        setThreadAutoApprove(null, false);
        void setThreadId(null);
        setChatDraft("");
        setChatSessionRevision((revision) => revision + 1);
      }
      if (detail?.projectId && detail.projectId === projectId) {
        void setProjectId(DEFAULT_PROJECT_ID);
      }
    };
    window.addEventListener(PROJECT_DELETED_EVENT, onProjectDeleted);
    return () => window.removeEventListener(PROJECT_DELETED_EVENT, onProjectDeleted);
  }, [projectId, setProjectId, setThreadId, threadId]);
  useEffect(() => {
    const client = createTaskClient(config);
    let cancelled = false;
    const onOpenTaskLink = (event: Event) => {
      const { code, taskId } = (event as CustomEvent<TaskLinkDetail>).detail ?? {};
      if (!code) return;
      const open = (id: string) => {
        if (view === "bot") openTool("task:" + id);
        else {
          void setTaskId(id);
          void setView("tasks");
        }
      };
      if (taskId) return open(taskId);
      const targetUpper = code.toUpperCase();
      void (async () => {
        try {
          let result = await client.list({ q: code });
          let matched = result.items.find(item => item.code.toUpperCase() === targetUpper);
          if (!matched) {
            result = await client.list({});
            matched = result.items.find(item => item.code.toUpperCase() === targetUpper);
          }
          if (cancelled) return;
          if (!matched) {
            toast.error(`未找到任务 ${code}`);
            return;
          }
          open(matched.id);
        } catch {
          if (!cancelled) toast.error(`无法打开任务 ${code}`);
        }
      })();
    };
    window.addEventListener(TASK_LINK_EVENT, onOpenTaskLink);
    return () => {
      cancelled = true;
      window.removeEventListener(TASK_LINK_EVENT, onOpenTaskLink);
    };
  }, [config, openTool, setTaskId, setView, view]);
  const openResearchDraft = useCallback((draft: ChatDraft) => {
    if (typeof draft !== "string" && "paper" in draft) {
      // Keep the mounted composer and its uploads. When leaving the bot, let
      // that same composer clear the old session before applying the paper.
      if (returningChatView() === "bot") {
        setThreadAutoApprove(null, false);
        void setThreadId(null);
      }
      void setView(null);
    } else {
      startNewChat();
    }
    setChatDraft(draft);
  }, [returningChatView, setThreadId, setView, startNewChat]);
  const handleDashboardNav = useCallback(
    (
      target:
        | {
            view: "memory";
            tab: "identity" | "knowledge" | "history";
            obsId?: string;
            execId?: string;
          }
        | { view: "schedule" }
        | { view: "tasks" }
        | { view: "workspace" }
        | { view: "projects" }
    ) => {
      if (target.view === "memory") {
        setMemoryTab(target.tab);
        setMemoryObs(target.obsId ?? null);
        setMemoryExec(target.execId ?? null);
        setView("memory");
      } else if (target.view === "schedule") {
        setView("schedule");
      } else if (target.view === "tasks") {
        setView("tasks");
      } else if (target.view === "projects") {
        setView("projects");
      } else {
        openInspectorTab("workspace");
      }
    },
    [openInspectorTab, setMemoryExec, setMemoryObs, setMemoryTab, setView]
  );
  const selectThread = useCallback(
    async (id: string) => {
      setThreadAutoApprove(null, false);
      setViewedBotThreadId(null);
      setChatDraft("");
      setView(null);
      const sameThread = threadId === id;
      await setThreadId(id);
      // Only force a fresh ChatProvider mount when the thread actually
      // changes. Clicking the active thread row (e.g. to return to chat from
      // the Memory view) used to bump the revision unconditionally, which
      // tore down ChatInterface and forced useStream to re-fetch the full
      // thread `/history` — defeating the keep-chat-mounted layout.
      if (!sameThread) {
        setChatSessionRevision((revision) => revision + 1);
      }
    },
    [setThreadId, setView, threadId]
  );

  const openBotConversation = useCallback(() => {
    setThreadAutoApprove(null, false);
    setChatDraft("");
    setViewedBotThreadId(null);
    void setView("bot");
    const botThreadId = bot.info?.thread_id;
    if (botThreadId && botThreadId !== threadId) {
      void setThreadId(botThreadId);
      setChatSessionRevision((revision) => revision + 1);
    }
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) setBotRailOpen(true);
  }, [bot.info?.thread_id, setThreadId, setView, threadId]);

  const selectBotConversation = useCallback((targetThreadId: string) => {
    const activeId = bot.info?.thread_id ?? null;
    setThreadAutoApprove(null, false);
    setChatDraft("");
    setViewedBotThreadId(targetThreadId === activeId ? null : targetThreadId);
    if (targetThreadId !== threadId) {
      void setThreadId(targetThreadId);
      setChatSessionRevision((revision) => revision + 1);
    }
  }, [bot.info?.thread_id, setThreadId, threadId]);

  const startNewBotConversation = useCallback(async () => {
    const activeId = bot.info?.thread_id ?? null;
    if (!activeId) return;
    try {
      await bot.newConversation();
      setViewedBotThreadId(null);
      setChatDraft("");
      void setThreadId(activeId);
      setChatSessionRevision((revision) => revision + 1);
      window.dispatchEvent(new Event("jw-thread-list-refresh"));
      await bot.refresh();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "新建 bot 对话失败，请重试。");
    }
  }, [bot, setThreadId]);

  const activateBotConversation = useCallback(async (targetThreadId: string) => {
    const activeId = bot.info?.thread_id ?? null;
    if (!activeId) return;
    try {
      await bot.activateConversation(targetThreadId);
      setViewedBotThreadId(null);
      void setThreadId(activeId);
      setChatSessionRevision((revision) => revision + 1);
      window.dispatchEvent(new Event("jw-thread-list-refresh"));
      await bot.refresh();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "切换 bot 对话失败，请重试。");
    }
  }, [bot, setThreadId]);

  const deleteBotHistoryConversation = useCallback(async (targetThreadId: string) => {
    try {
      await bot.deleteConversation(targetThreadId);
      if (viewedBotThreadId === targetThreadId) {
        setViewedBotThreadId(null);
        const activeId = bot.info?.thread_id ?? null;
        if (activeId) {
          void setThreadId(activeId);
          setChatSessionRevision((revision) => revision + 1);
        }
      }
      window.dispatchEvent(new Event("jw-thread-list-refresh"));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "删除历史对话失败，请重试。");
    }
  }, [bot, setThreadId, viewedBotThreadId]);

  const sidebarFooter = (
    <div className="platform-sidebar-footer">
      <HealthIndicator deploymentUrl={config.deploymentUrl} onReconnect={(url) => handleSaveConfig({ ...config, deploymentUrl: url })} />
      <GatewayUserChip me={gatewayMe} settingsActive={Boolean(settingsSection)} onSettings={() => navigate("settings")} />
    </div>
  );

  return (
    <>
      <div className="flex h-screen flex-col">
        <header className="platform-header flex h-14 items-center justify-between border-b border-[var(--canvas-border)] bg-[var(--canvas-bg)] px-3 sm:px-5 md:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <Dialog open={isDesktopLayout === false && mobileSidebar === "navigation"} onOpenChange={open => setMobileSidebar(open ? "navigation" : null)}>
              <DialogTrigger asChild>
                <Button variant="ghost" size="icon" className="md:hidden" aria-label="打开平台导航"><Menu className="size-5" /></Button>
              </DialogTrigger>
              <DialogContent className="platform-mobile-drawer" aria-describedby={undefined}>
                <DialogTitle className="shrink-0 px-4 pb-2 pt-5">平台导航</DialogTitle>
                <PlatformNavigation view={navigationView} onView={navigate} onClose={closeMobileSidebar} />
                {sidebarFooter}
              </DialogContent>
            </Dialog>
            <button
              type="button"
              className="platform-brand-home shrink-0 rounded-full"
              aria-label="返回工作台"
              title="返回工作台"
              onClick={() => navigate("home")}
            >
              <Image src="/jw-logo.jpg" alt="" width={30} height={30} className="size-8 rounded-full object-cover" priority />
            </button>
            <h1 className="truncate text-sm font-semibold tracking-wide text-foreground sm:text-base">怀柔基地 · 金乌智能科研平台</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {(showChat || view === "tasks" || view === "project" || view === "bot") && (
              <Dialog open={isDesktopLayout === false && mobileSidebar === "history"} onOpenChange={open => setMobileSidebar(open ? "history" : null)}>
                <DialogTrigger asChild>
                  <Button variant="ghost" size="icon" className="md:hidden" aria-label="打开研究会话"><MessagesSquare className="size-5" /></Button>
                </DialogTrigger>
                <DialogContent className="platform-mobile-drawer" aria-describedby={undefined}>
                  <DialogTitle className="shrink-0 px-4 pb-2 pt-5">研究会话</DialogTitle>
                  <div className="min-h-0 flex-1">
                    <ThreadList onNewChat={startNewChat} onNewChatInProject={startNewChatInProject} onOpenProjectHome={openProjectHome} onManageProjects={() => navigate("projects")} onThreadSelect={async id => { await selectThread(id); closeMobileSidebar(); }} onOpenBot={() => { openBotConversation(); closeMobileSidebar(); }} botInfo={bot.info} onClose={closeMobileSidebar} onMutateReady={registerHistoryRefresh} />
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </header>

        <div className="platform-shell relative flex-1 overflow-hidden bg-[var(--shell-bg)]">
          <MarkdownSidebar.Provider value={markdown}>
          <RealtimeActivityProvider onOpenInspectorActivity={openSubAgentActivity}>
            <div className="relative z-10 flex h-full min-w-0">
              {isDesktopLayout && (
                <>
                  <aside className="platform-primary-sidebar flex h-full shrink-0 flex-col bg-transparent" data-compact={compactNavigation}>
                    <div className="platform-sidebar-brand-row">
                      <button
                        type="button"
                        className={`platform-sidebar-brand platform-brand-home${sessionsSidebarVisible ? " platform-brand-toggle" : ""}`}
                        aria-label={sessionsSidebarVisible ? (historyCollapsed ? "展开左侧会话栏" : "折叠左侧会话栏") : "返回工作台"}
                        title={sessionsSidebarVisible ? (historyCollapsed ? "展开左侧会话栏" : "折叠左侧会话栏") : "返回工作台"}
                        aria-expanded={sessionsSidebarVisible ? !historyCollapsed : undefined}
                        aria-controls={sessionsSidebarVisible ? historySidebarId : undefined}
                        onClick={sessionsSidebarVisible ? () => setHistoryCollapsed(collapsed => !collapsed) : () => navigate("home")}
                      >
                        <span className="relative inline-flex size-7 shrink-0 items-center justify-center">
                          <Image src="/jw-logo.jpg" alt="" width={26} height={26} className="size-7 rounded-full object-cover" priority />
                          {sessionsSidebarVisible && (
                            historyCollapsed
                              ? <PanelLeftOpen className="platform-brand-toggle-icon size-[18px]" aria-hidden="true" />
                              : <PanelLeftClose className="platform-brand-toggle-icon size-[18px]" aria-hidden="true" />
                          )}
                        </span>
                        <span className="platform-sidebar-brand-text">金乌智能科研平台</span>
                      </button>
                    </div>
                    <PlatformNavigation view={navigationView} compact={compactNavigation} onView={navigate} />
                    {sidebarFooter}
                  </aside>
                  <aside
                    id={historySidebarId}
                    aria-label="研究会话"
                    hidden={!sessionsSidebarVisible}
                    data-collapsed={historyCollapsed || undefined}
                    className="platform-history-sidebar relative h-full min-h-0 shrink-0 border-l border-black/[0.04] bg-transparent dark:border-white/[0.05]"
                    style={{ width: historyCollapsed ? 0 : historyWidth }}
                  >
                    <ThreadList onNewChat={startNewChat} onNewChatInProject={startNewChatInProject} onOpenProjectHome={openProjectHome} onManageProjects={() => navigate("projects")} onThreadSelect={selectThread} onOpenBot={openBotConversation} botInfo={bot.info} onMutateReady={registerHistoryRefresh} />
                    {sessionsSidebarVisible && !historyCollapsed && (
                      <SidebarResizeHandle
                        side="left"
                        label="调整左侧会话栏宽度"
                        controls={historySidebarId}
                        size={{ width: historyWidth, minWidth: historyMinWidth, maxWidth: historyMaxWidth, onResize: setPreferredHistoryWidth }}
                      />
                    )}
                  </aside>
                </>
              )}
            <div className="platform-canvas-frame relative z-10 flex min-w-0 flex-1 overflow-hidden md:p-2 md:pl-1.5">
              <ResizablePanelGroup
                direction="horizontal"
                autoSaveId="jw-chat"
                className="platform-main-canvas relative z-10 min-w-0 flex-1 overflow-hidden bg-[var(--canvas-bg)] md:rounded-2xl md:border md:border-[var(--canvas-border)] md:shadow-[var(--canvas-shadow)]"
              >
                <ResizablePanel id="chat" className="relative flex min-w-0 flex-col" order={2}>
                {/* Chat stays mounted across view switches. We hide it via
                  `display:none` (rather than unmounting) so flipping to
                  Skills/Memory and back is instant — no thread re-fetch, no
                  message-list rebuild, and any in-flight run keeps streaming
                  in the background. Cost is bounded: only the *current*
                  thread's state is held; no accumulation per switch. */}
                <ChatSurface visible={showChat}>
                    {botView && <BotHeader
                      info={bot.info}
                      activeThreadId={activeBotThreadId}
                      conversations={bot.conversations}
                      conversationsLoading={bot.conversationsLoading}
                      railOpen={botRailOpen}
                      railLabel={botRailOpen ? "收起右侧栏" : "展开右侧栏"}
                      onToggleRail={() => setBotRailOpen(open => !open)}
                      resuming={bot.resuming}
                      mutatingConversation={bot.mutatingConversation}
                      onResume={() => { void bot.resume(); }}
                      onOpenHistory={() => { void bot.refreshConversations(); }}
                      onSelectConversation={selectBotConversation}
                      onNewConversation={startNewBotConversation}
                      onActivateConversation={activateBotConversation}
                      onBackToCurrent={() => {
                        setViewedBotThreadId(null);
                        if (botThreadId && botThreadId !== threadId) {
                          void setThreadId(botThreadId);
                          setChatSessionRevision((revision) => revision + 1);
                        }
                      }}
                      onDeleteConversation={deleteBotHistoryConversation}
                    />}
                    <ConversationTaskChip config={config} threadId={threadId} visible={showChat && !botView} onOpenTask={id => { void setTaskId(id); void setView("tasks"); }} />
                    {botThreadReady ? <ChatProvider
                      key={chatSessionRevision}
                      onHistoryRevalidate={() => refreshThreads.current?.()}
                    >
                      <CodexChatInterface
                        initialDraft={chatDraft}
                        botView={botView}
                        emptyState={botView ? <BotEmptyState onUsePrompt={text => { botComposer.current?.setText(text); botComposer.current?.focus(); }} /> : undefined}
                        onComposerReady={botView ? registerBotComposer : undefined}
                        onNavigate={handleDashboardNav}
                        onOpenThread={selectThread}
                        onOpenProjectHome={openProjectHome}
                        onToggleWorkspace={botView ? undefined : toggleInspector}
                        workspaceOpen={!botView && inspectorOpen}
                        visible={showChat}
                      />
                      <RealtimeActivityBridge onTaskPresenceChange={setHasAgentTasks} />
                    </ChatProvider> : <div className="bot-connecting" role="status">
                      <span>{bot.error ? `无法连接金乌 bot：${bot.error}` : "正在连接金乌 bot…"}</span>
                      {bot.error && <button type="button" className="bot-text-button" onClick={() => { void bot.refresh(); }}>重试</button>}
                    </div>}
                </ChatSurface>
                {view === "tasks" && <TaskWorkspace config={config} panelSize={isDesktopLayout ? { width: workspaceWidth, minWidth: workspaceMin, maxWidth: workspaceMaxWidth, onResize: setPreferredWorkspaceWidth } : undefined} onOpenThread={selectThread} onBack={showResearch} />}
                {view === "project" && (
                  <ProjectHome
                    key={projectId || getActiveProjectId()}
                    projectId={projectId || getActiveProjectId()}
                    onSelectProject={openProjectHome}
                    onStartChatInProject={(pid, text, files, mentions) => {
                      startNewChatInProject(pid);
                      if (text) setChatDraft({ projectId: pid, text, files, mentions, onConsumed: () => setChatDraft("") });
                    }}
                    onOpenThread={selectThread}
                    onOpenTask={(id) => {
                      void setTaskId(id);
                      void setView("tasks");
                    }}
                    onOpenTasksBoard={() => navigate("tasks")}
                    onManageProjects={() => navigate("projects")}
                  />
                )}
                {view === "bot" && <BotWorkspace config={config} open={botRailOpen} onClose={() => setBotRailOpen(false)} panelSize={isDesktopLayout ? { width: workspaceWidth, minWidth: workspaceMin, maxWidth: workspaceMaxWidth, onResize: setPreferredWorkspaceWidth } : undefined} onOpenThread={selectThread} onOpenFullMemory={() => navigate("memory")} />}
                {view === "home" && <ResearchWorkbench onView={navigate} onNewResearch={startNewChat} onOpenThread={selectThread}
                  onOpenSolar={openSolarTarget} onOpenDraft={openResearchDraft} />}
                {view === "observatories" && <PlatformPlaceholder title="观测设施" description="仪器实时遥测与设施控制尚未接入。可在数据中心查看已配置的科学数据接口。" image="/platform/huairou-telescope.jpg" onChat={showResearch} />}
                {view === "solar" && <SolarActivity tab={solarTab} onTab={setSolarTab} onSelectLive={selectSolarTarget} onAskJinwu={openResearchDraft} liveTarget={{
                  section: solarTarget.solarSection ?? undefined,
                  region: solarTarget.solarRegion ?? undefined,
                  range: solarTarget.solarRange ?? undefined,
                }} />}
                {view === "data" && <DataCenter />}
                {settingsSection && (
                  <PlatformSettings active={settingsSection} onSelect={navigate}>
                    {settingsSection === "models" && <main className="h-full overflow-y-auto" aria-label="模型管理"><ModelManagement /></main>}
                    {settingsSection === "subagents" && <SubAgentSettings />}
                    {settingsSection === "projects" && <ProjectsSettings onStartChatInProject={startNewChatInProject} onOpenProjectHome={openProjectHome} />}
                    {settingsSection === "tools" && <Connections />}
                    {settingsSection === "skills" && <SkillsMarketplace />}
                    {settingsSection === "memory" && (
                      <MemoryPanel
                        initialTab={memoryTab as "identity" | "knowledge" | "history" | null}
                        initialObsId={memoryObs}
                        initialExecId={memoryExec}
                      />
                    )}
                    {settingsSection === "schedule" && <ScheduledTasksPanel />}
                    {settingsSection === "usage" && <main className="h-full overflow-y-auto" aria-label="用量统计"><div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8"><UsageStatistics /></div></main>}
                  </PlatformSettings>
                )}
                {view === "wiki" && (
                  <KnowledgePanel onAskJinwu={openResearchDraft} />
                )}
                {view === "papers" && (
                  <DailyPapersView
                    onAskJinwu={openResearchDraft}
                    onOpenWiki={() => navigate("wiki")}
                  />
                )}
              </ResizablePanel>

              </ResizablePanelGroup>
              {!botView && view !== "tasks" && (showChat || markdown.preview) && (
                <InspectorPanel
                  open={inspectorOpen || (!showChat && !!markdown.preview)}
                  toolsOpen={inspectorOpen}
                  deploymentUrl={config.deploymentUrl}
                  apiKey={config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY}
                  size={isDesktopLayout ? { width: workspaceWidth, minWidth: workspaceMin, maxWidth: workspaceMaxWidth, onResize: setPreferredWorkspaceWidth } : undefined}
                  onToggle={toggleInspector}
                />
              )}
              {view === "tasks" && <div id={taskPanelSlotId} className="contents" />}
              {view === "bot" && <div id={botRailSlotId} className="contents" />}
            </div>
            </div>
          </RealtimeActivityProvider>
          </MarkdownSidebar.Provider>
        </div>
      </div>
    </>
  );
}

function HomePageContent() {
  const [config, setConfig] = useState<DeploymentConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [assistantId, setAssistantId] = useQueryState("assistantId");

  // The desktop shell owns the local endpoint, including alternate ports.
  // Browser deployments keep a saved endpoint and use detection on first visit.
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    void (async () => {
      let resolved: DeploymentConfig | null = null;
      try {
        resolved = getConfig();
        const response = await fetch("/api/jw-config", { signal: controller.signal, cache: "no-store" });
        const detected = response.ok ? await response.json() : null;
        if (detected?.gatewayManaged) {
          // Multi-user gateway deployment: the agent runtime is mounted on the
          // same origin under /be, and the gateway owns authentication. The
          // saved single-user endpoint must not win over the same-origin mount.
          resolved = {
            ...(resolved ?? { deploymentUrl: "", assistantId: DEFAULT_ASSISTANT_ID }),
            deploymentUrl: `${window.location.origin}/be`,
            assistantId: DEFAULT_ASSISTANT_ID,
          };
          saveConfig(resolved);
          installGatewayAuthRedirect();
        } else {
          // Single-user mode: the Next server proxies /be to the local
          // backend (same pattern as the gateway mount), so the browser only
          // ever talks to its own origin. No CORS, no saved-address drift, no
          // probing or auto-reconnect machinery.
          resolved = {
            deploymentUrl: `${window.location.origin}/be`,
            assistantId: DEFAULT_ASSISTANT_ID,
          };
          if (!cancelled) saveConfig(resolved);
        }
      } catch { /* Saved browser configuration remains usable offline. */ }
      finally { clearTimeout(timeout); }
      if (cancelled) return;
      if (!resolved) {
        resolved = {
          deploymentUrl: `${window.location.origin}/be`,
          assistantId: DEFAULT_ASSISTANT_ID,
        };
      }
      setConfig(resolved);
      setLoadingConfig(false);
      if (!assistantId) setAssistantId(resolved.assistantId);
    })();
    return () => { cancelled = true; clearTimeout(timeout); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If config changes, update the assistantId
  useEffect(() => {
    if (config && !assistantId) {
      setAssistantId(config.assistantId);
    }
  }, [config, assistantId, setAssistantId]);

  const handleSaveConfig = useCallback((newConfig: DeploymentConfig) => {
    saveConfig(newConfig);
    setConfig(newConfig);
  }, []);

  const langsmithApiKey =
    config?.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";

  if (!config) {
    if (loadingConfig) return <div className="flex h-screen items-center justify-center">正在加载连接设置…</div>;
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold">无法初始化连接设置</h1>
          <p className="mt-2 text-muted-foreground">请确认本地金乌后端已启动后刷新页面。</p>
        </div>
      </div>
    );
  }

  return (
    <ClientProvider
      deploymentUrl={config.deploymentUrl}
      apiKey={langsmithApiKey}
    >
      <HomePageInner
        config={config}
        handleSaveConfig={handleSaveConfig}
      />
    </ClientProvider>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center">
          <p className="text-muted-foreground">加载中…</p>
        </div>
      }
    >
      <HomePageContent />
    </Suspense>
  );
}
