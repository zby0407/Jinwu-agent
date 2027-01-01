"use client";

import { useContext, useEffect, useState, type CSSProperties } from "react";
import { useReducedMotion } from "framer-motion";
import { ClipboardCheck, FolderOpen, Gauge, GitBranch } from "@/components/kubai-icons";
import { GitGraphPanel } from "@/app/components/GitGraphPanel";
import { useQueryState } from "nuqs";
import { RealtimeActivityPanel } from "@/app/components/RealtimeActivityPanel";
import { ResourceMonitorPanel } from "@/app/components/ResourceMonitorPanel";
import { SidebarResizeHandle, type SidebarSize } from "@/app/components/SidebarResizeHandle";
import { WorkspacePanel } from "@/app/components/WorkspacePanel";
import { MarkdownSidebar } from "../hooks/useMarkdownSidebar";
import { SidebarTabs } from "./SidebarTabs";
import { SidebarBody } from "./MarkdownSidebar";
import { useOptionalRealtimeActivity } from "@/providers/RealtimeActivityProvider";

const tabs = [
  { id: "activity", label: "任务", Icon: ClipboardCheck },
  { id: "workspace", label: "工作区", Icon: FolderOpen },
  { id: "git", label: "git", Icon: GitBranch },
  { id: "resources", label: "资源监控", Icon: Gauge },
] as const;

const panelId = "chat-workspace-drawer";
export type InspectorTab = (typeof tabs)[number]["id"];

interface InspectorPanelProps {
  open: boolean;
  toolsOpen: boolean;
  deploymentUrl: string;
  apiKey?: string;
  size?: SidebarSize;
  onToggle: () => void;
}

export function InspectorPanel({ open, toolsOpen, deploymentUrl, apiKey, size, onToggle }: InspectorPanelProps) {
  const [threadId] = useQueryState("threadId");
  const activity = useOptionalRealtimeActivity();
  const runningSubAgents =
    (activity?.state.subAgentRuns.filter((run) => run.status === "running").length ?? 0) +
    (activity?.state.subAgents.length ?? 0);
  const reduceMotion = useReducedMotion();
  const slideDuration = reduceMotion ? 0 : 240;
  const sidebar = useContext(MarkdownSidebar);
  const [dragging, setDragging] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const canResize = open && !!size;

  useEffect(() => {
    if (!open) setPreviewExpanded(false);
  }, [open]);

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
      {toolsOpen && !size && !previewExpanded && (
        <button
          type="button"
          aria-label="返回对话"
          aria-controls={panelId}
          onClick={close}
          className="absolute inset-y-0 right-full w-[calc(100vw-var(--workspace-drawer-width))] bg-black/20 md:hidden"
        />
      )}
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
        {sidebar?.tabbed ? (
          <SidebarTabs label="研究工作区" open={open} expanded={previewExpanded} onExpand={setPreviewExpanded}
            tools={tabs.map(tool => tool.id === "activity" ? { ...tool, count: runningSubAgents, countLabel: runningSubAgents + " 个运行中" } : tool)}>
            {(tab, active) => {
              switch (tab) {
                case "workspace": return <div className="h-full min-h-0 p-3"><WorkspacePanel /></div>;
                case "git": return <GitGraphPanel threadId={threadId} deploymentUrl={deploymentUrl} apiKey={apiKey} />;
                case "activity": return <RealtimeActivityPanel />;
                case "resources": return <ResourceMonitorPanel key={deploymentUrl} active={active} deploymentUrl={deploymentUrl} apiKey={apiKey} />;
              }
            }}
          </SidebarTabs>
        ) : <SidebarBody>{null}</SidebarBody>}
      </div>
    </aside>
  );
}
