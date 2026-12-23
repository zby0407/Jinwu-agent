"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useReducedMotion } from "framer-motion";
import { Bot, ChevronRight, FolderOpen, Gauge, GitBranch } from "@/components/kubai-icons";
import { GitGraphPanel } from "@/app/components/GitGraphPanel";
import { useQueryState } from "nuqs";
import { RealtimeActivityPanel } from "@/app/components/RealtimeActivityPanel";
import { ResourceMonitorPanel } from "@/app/components/ResourceMonitorPanel";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import { WorkspacePanel } from "@/app/components/WorkspacePanel";
import { SidebarBody } from "./MarkdownSidebar";
import { useOptionalRealtimeActivity } from "@/providers/RealtimeActivityProvider";

const tabs = [
  { id: "workspace", label: "工作区", Icon: FolderOpen },
  { id: "git", label: "git", Icon: GitBranch },
  { id: "activity", label: "子 Agent 活动", Icon: Bot },
  { id: "resources", label: "资源监控", Icon: Gauge },
] as const;

const panelId = "chat-workspace-drawer";
export type InspectorTab = (typeof tabs)[number]["id"];

interface InspectorPanelProps {
  open: boolean;
  toolsOpen: boolean;
  tab: InspectorTab;
  deploymentUrl: string;
  apiKey?: string;
  size?: SidebarSize;
  onTabChange: (tab: InspectorTab) => void;
  onToggle: () => void;
}

export function InspectorPanel({ open, toolsOpen, tab, deploymentUrl, apiKey, size, onTabChange, onToggle }: InspectorPanelProps) {
  const [threadId] = useQueryState("threadId");
  const activity = useOptionalRealtimeActivity();
  const runningSubAgents =
    (activity?.state.subAgentRuns.filter((run) => run.status === "running").length ?? 0) +
    (activity?.state.subAgents.length ?? 0);
  const reduceMotion = useReducedMotion();
  const slideDuration = reduceMotion ? 0 : 240;
  const [keepContent, setKeepContent] = useState(toolsOpen);
  const [dragging, setDragging] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const canResize = open && !!size;

  useEffect(() => {
    if (toolsOpen) {
      setKeepContent(true);
      return;
    }
    setPreviewExpanded(false);
    // Keep the selected tab visible while the drawer slides out.
    const timer = window.setTimeout(() => setKeepContent(false), slideDuration);
    return () => window.clearTimeout(timer);
  }, [toolsOpen, slideDuration]);

  useEffect(() => {
    if (!canResize) setDragging(false);
  }, [canResize]);

  const dockStyle = {
    "--workspace-drawer-width": size ? `${size.width}px` : undefined,
    "--workspace-slide-duration": canResize && dragging ? "0ms" : `${slideDuration}ms`,
    position: previewExpanded ? "absolute" : undefined,
    inset: previewExpanded ? 0 : undefined,
    zIndex: previewExpanded ? 30 : undefined,
    width: previewExpanded ? "100%" : undefined,
    marginLeft: previewExpanded ? 0 : undefined,
  } as CSSProperties;

  const close = () => {
    document.getElementById("workspace-sidebar-toggle")?.focus();
    setPreviewExpanded(false);
    onToggle();
  };

  return (
    <aside
      className="chat-workspace-dock"
      data-open={open}
      data-preview-expanded={previewExpanded || undefined}
      style={dockStyle}
      aria-label="研究工具"
      onKeyDown={event => {
        if (
          event.key !== "Escape" || event.defaultPrevented || !open ||
          !event.currentTarget.contains(event.target as Node)
        ) return;
        event.preventDefault();
        if (previewExpanded) {
          setPreviewExpanded(false);
          return;
        }
        close();
      }}
    >
      {open && size && !previewExpanded && (
        <SidebarResizeHandle
          side="right"
          label="调整右侧工作区宽度"
          controls={panelId}
          size={size}
          onDraggingChange={setDragging}
        />
      )}
      <div id={panelId} className="chat-workspace-drawer" inert={!open} aria-hidden={!open}>
        <SidebarBody>
        {(toolsOpen || keepContent) && (
          <>
            <div className="flex shrink-0 items-center gap-1 border-b border-[var(--canvas-border)] bg-[var(--surface-subtle)] p-1.5">
              <div role="tablist" aria-label="研究工作区" className="chat-inspector-tabs flex min-w-0 flex-1 items-center gap-1">
                {tabs.map(({ id, label, Icon }, index) => (
                  <button
                    key={id}
                    id={`${panelId}-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    aria-controls={`${panelId}-content`}
                    tabIndex={tab === id ? 0 : -1}
                    onClick={() => {
                      if (id !== "workspace") setPreviewExpanded(false);
                      onTabChange(id);
                    }}
                    onKeyDown={event => {
                      const next = ({
                        ArrowLeft: (index + tabs.length - 1) % tabs.length,
                        ArrowRight: (index + 1) % tabs.length,
                        Home: 0,
                        End: tabs.length - 1,
                      } as Record<string, number>)[event.key];
                      if (typeof next !== "number") return;
                      event.preventDefault();
                      if (tabs[next].id !== "workspace") setPreviewExpanded(false);
                      onTabChange(tabs[next].id);
                      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
                    }}
                    className="flex min-h-8 min-w-0 flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-all hover:bg-[var(--surface-hover)] hover:text-foreground aria-selected:bg-[var(--canvas-bg)] aria-selected:text-foreground aria-selected:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="truncate">{label}</span>
                    {id === "activity" && runningSubAgents > 0 && (
                      <span
                        className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-foreground/12 px-1 text-[10px] font-semibold leading-none text-foreground tabular-nums"
                        aria-label={`${runningSubAgents} 个子 Agent 运行中`}
                      >
                        {runningSubAgents}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="收起右侧工作区"
                aria-controls={panelId}
                title="收起右侧工作区"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-[var(--surface-hover)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div id={`${panelId}-content`} role="tabpanel" aria-labelledby={`${panelId}-${tab}`} className="min-h-0 flex-1 overflow-hidden">
              {tab === "workspace" && <div className="h-full min-h-0 p-3"><WorkspacePanel previewExpanded={previewExpanded} onPreviewExpandedChange={setPreviewExpanded} /></div>}
              {tab === "git" && <GitGraphPanel threadId={threadId} deploymentUrl={deploymentUrl} apiKey={apiKey} />}
              {tab === "activity" && <RealtimeActivityPanel />}
              {tab === "resources" && (
                <ResourceMonitorPanel key={deploymentUrl} active={open} deploymentUrl={deploymentUrl} apiKey={apiKey} />
              )}
            </div>
          </>
        )}
        </SidebarBody>
      </div>
    </aside>
  );
}
