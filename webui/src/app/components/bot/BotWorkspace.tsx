"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MarkdownSidebar } from "../../hooks/useMarkdownSidebar";
import type { DeploymentConfig } from "@/lib/config";
import { createTaskClient, isTaskClosed, type TaskResponse, type TaskStatus, type WorkspaceTask } from "@/lib/tasks";
import { useBotOverview } from "@/app/hooks/useBotOverview";
import type { SidebarSize } from "@/app/components/SidebarResizeHandle";
import { CreateTaskDialog, TaskActionDialog, type TaskAction } from "@/app/components/tasks/TaskDialogs";
import "@/app/components/tasks/tasks.css";
import { BotRail } from "./BotRail";
import "./bot.css";

export const botRailSlotId = "bot-rail-slot";

export function BotWorkspace({ config, open, onClose, panelSize, onOpenThread, onOpenFullMemory }: {
  config: DeploymentConfig;
  open: boolean;
  onClose: () => void;
  panelSize?: SidebarSize;
  onOpenThread: (id: string) => void;
  onOpenFullMemory?: () => void;
}) {
  const taskClient = useMemo(() => createTaskClient(config), [config]);
  const overview = useBotOverview(config);
  const { openTool } = useContext(MarkdownSidebar)!;
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<{ kind: TaskAction; task: WorkspaceTask } | null>(null);
  const [mutationError, setMutationError] = useState("");
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const focusPanel = useRef(false);
  const claimFocus = useCallback(() => { const claim = focusPanel.current; focusPanel.current = false; return claim; }, []);

  useEffect(() => setPanelSlot(document.getElementById(botRailSlotId)), []);

  const openTask = useCallback((id: string) => {
    focusPanel.current = true;
    openTool("task:" + id);
  }, [openTool]);

  function accept(_response: TaskResponse) {
    setMutationError("");
    overview.refresh();
    window.dispatchEvent(new Event("jw-thread-list-refresh"));
  }

  async function changeStatus(task: WorkspaceTask, status: TaskStatus) {
    if (busyTask || task.status === status) return;
    setMutationError("");
    if (isTaskClosed(task.status) && isTaskClosed(status)) {
      setMutationError("请先重开任务，再修改为其他终态。");
      return;
    }
    if (status === "done" || status === "canceled") {
      setAction({ kind: status === "done" ? "complete" : "cancel", task });
      return;
    }
    setBusyTask(task.id);
    try {
      let current = task;
      if (isTaskClosed(current.status)) {
        const response = await taskClient.reopen(task.id, { expected_revision: task.revision });
        accept(response);
        current = response.task;
      }
      if (current.status !== status) accept(await taskClient.update(task.id, { expected_revision: current.revision, status }));
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : "更新状态失败，请重试");
      overview.refresh();
    } finally { setBusyTask(null); }
  }

  const tasks = overview.overview?.tasks ?? [];
  const deliveries = overview.overview?.deliverables ?? [];
  const swarms = overview.overview?.swarms ?? [];
  const botInfo = overview.overview?.bot ?? null;
  const error = mutationError || overview.error;

  return <>
    {panelSlot && createPortal(<BotRail
      open={open}
      size={panelSize}
      revision={overview.revision}
      botInfo={botInfo}
      tasks={tasks}
      deliveries={deliveries}
      swarms={swarms}
      conversations={overview.conversations}
      loading={overview.loading}
      error={error}
      client={taskClient}
      claimFocus={claimFocus}
      onClose={onClose}
      onSelectTask={openTask}
      onCreateTask={() => setCreating(true)}
      onAction={(kind, task) => setAction({ kind, task })}
      onStatus={(task, status) => void changeStatus(task, status)}
      onSaved={accept}
      onRefresh={() => { overview.refresh(); setMutationError(""); }}
      onOpenThread={onOpenThread}
      onOpenFullMemory={onOpenFullMemory}
    />, panelSlot)}
    {creating && <CreateTaskDialog client={taskClient} onClose={() => setCreating(false)} onSaved={response => { accept(response); setCreating(false); openTask(response.task.id); }} />}
    {action && <TaskActionDialog key={`${action.kind}-${action.task.id}`} action={action.kind} task={action.task} client={taskClient} conversations={overview.conversations} onSaved={accept} onRefresh={overview.refresh} onClose={() => setAction(null)} />}
  </>;
}
