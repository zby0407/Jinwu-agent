"use client";

import { stripSwarmPrefix } from "@/lib/taskLink";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ExternalLink, X } from "@/components/kubai-icons";
import { useWorkspaceTasks } from "@/app/hooks/useWorkspaceTasks";
import type { DeploymentConfig } from "@/lib/config";
import { createTaskClient, isTaskClosed, type TaskClient, type TaskSwarmInfo, type WorkspaceTask } from "@/lib/tasks";
import { TaskActionDialog } from "./TaskDialogs";
import { ResultCard, StatusMark, SwarmBranches, TaskMarkdown } from "./TaskElements";

type TaskProps = { config: DeploymentConfig; onOpenTask: (id: string) => void };
type ResearchTask = WorkspaceTask & { swarm: TaskSwarmInfo };

function isResearchTask(task: WorkspaceTask, threadId: string): task is ResearchTask {
  return task.swarm?.role === "parent" && task.created_by.kind === "research" && task.created_by.thread_id === threadId;
}

const stages = {
  surveyed: "调研草稿", proposed: "方案待启动", running: "并行验证",
  awaiting_synthesis: "待汇总", completed: "已汇总", canceled: "已取消",
};

function stage(swarm: TaskSwarmInfo) {
  return swarm.status === "running" && swarm.progress.all_settled ? stages.awaiting_synthesis : stages[swarm.status];
}

export function ConversationTaskChip({ config, threadId, visible, onOpenTask }: TaskProps & { threadId: string | null; visible: boolean }) {
  return visible && threadId ? <ConversationTasks key={threadId} config={config} threadId={threadId} onOpenTask={onOpenTask} /> : null;
}

function ConversationTasks({ config, threadId, onOpenTask }: TaskProps & { threadId: string }) {
  const client = useMemo(() => createTaskClient(config), [config]);
  const { tasks, refresh, error } = useWorkspaceTasks(client, { conversation_thread_id: threadId }, null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const swarms = tasks.filter((task): task is ResearchTask => isResearchTask(task, threadId));
  const assigned = tasks.filter(task => task.assigned_thread_id === threadId && !isTaskClosed(task.status) && !isResearchTask(task, threadId));
  const current = swarms.find(task => task.id === expanded);

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest("[data-markdown-preview]")) return;
      if (!root.current?.contains(event.target as Node) && !document.querySelector('[role="dialog"][data-state="open"]')) setExpanded(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [expanded]);

  function close() {
    root.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
    setExpanded(null);
  }

  if (!swarms.length && !assigned.length) return null;
  return <div ref={root} className="task-conversation-chips" aria-label="关联任务" onKeyDown={event => {
    if (event.key === "Escape" && current && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) close();
  }}>
    <div className="task-chip-row">
      {swarms.map(({ id, status, title, swarm }) => (
        <button key={id} type="button" title={stripSwarmPrefix(title)} aria-expanded={id === expanded} onClick={() => setExpanded(id === expanded ? null : id)}>
          <StatusMark status={status} />
          <span className="task-chip-title"><span className="task-chip-code">{swarm.code}</span> · {stage(swarm)}{swarm.progress.total > 0 && ` ${swarm.progress.settled}/${swarm.progress.total}`}</span>
          <ChevronDown size={13} />
        </button>
      ))}
      {assigned.map(task => <button key={task.id} type="button" onClick={() => onOpenTask(task.id)}><StatusMark status={task.status} /><span className="task-chip-code">{task.code}</span><span className="task-chip-title">{stripSwarmPrefix(task.title)}</span></button>)}
    </div>
    {current && <SwarmProgress key={current.swarm.id} task={current} client={client} onOpenTask={onOpenTask} onClose={close} error={error} refresh={refresh} />}
  </div>;
}

function SwarmProgress({ task, client, onOpenTask, onClose, error, refresh }: {
  task: ResearchTask; client: TaskClient; onOpenTask: (id: string) => void; onClose: () => void; error: string; refresh: () => void;
}) {
  const [detail, setDetail] = useState<TaskSwarmInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const { swarm, result } = task;
  const { progress, proposal_count, paper_count } = swarm;
  const recommendation = swarm.recommended_branch ?? detail?.synthesis?.recommended_branch;

  useEffect(() => {
    const controller = new AbortController();
    client.get(task.id, controller.signal).then(({ task: fresh }) => {
      if (controller.signal.aborted) return;
      if (fresh.id !== task.id || fresh.swarm?.id !== task.swarm.id || fresh.swarm.role !== "parent") {
        setFailed(true);
        return;
      }
      setDetail(fresh.swarm);
      setFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [client, task]);

  return <section className="task-swarm-progress" aria-label="并行研究进度">
    <header>
      <h3>{stripSwarmPrefix(swarm.title || task.title)}</h3>
      <button type="button" className="task-icon-button" aria-label="收起并行研究" onClick={onClose}><X size={15} /></button>
    </header>
    <p className="task-swarm-meta" aria-live="polite">
      {stage(swarm)} · 文献 {paper_count} 篇
      {Boolean(proposal_count) && ` · ${proposal_count} 个方案`}
      {progress.total > 0 && ` · ${progress.settled}/${progress.total} 收敛`}
    </p>
    {swarm.status === "proposed" && detail?.status === "proposed" && !isTaskClosed(task.status) && detail.proposals?.length ? <>
      <ol className="task-swarm-proposals" aria-label="待验证方案">
        {detail.proposals.map(proposal => <li key={proposal.branch_key}>
          <h4><span className="task-code">{proposal.branch_key}</span> {proposal.title}</h4>
          <dl>
            <dt>假设</dt><dd>{proposal.hypothesis}</dd>
            <dt>对照</dt><dd>{proposal.control || "未指定"}</dd>
            <dt>判定标准</dt><dd>{proposal.success_criteria}</dd>
          </dl>
        </li>)}
      </ol>
      {!error && !failed && <p>如同意以上方案，可回复「/swarm 确认启动」。</p>}
    </> : null}
    {recommendation && recommendation !== "none" && <p>推荐分支：<strong>{recommendation}</strong></p>}
    {result ? <ResultCard result={result} client={client} /> : detail?.synthesis?.summary && <TaskMarkdown content={detail.synthesis.summary} />}
    {task.cancellation_reason && <p>取消原因：{task.cancellation_reason}</p>}
    {detail?.branches?.length ? <SwarmBranches branches={detail.branches} onSelectTask={onOpenTask} /> : null}
    {(error || failed) && <p role="alert" className="task-error">进度更新失败，<button type="button" onClick={refresh}>重新加载</button></p>}
    <footer>
      <button type="button" className="task-text-button" onClick={() => onOpenTask(task.id)}>查看父任务 {task.code}<ExternalLink size={12} /></button>
      {!isTaskClosed(task.status) && !["canceled", "completed"].includes(swarm.status) &&
        <button type="button" className="task-text-button" onClick={() => setCanceling(true)}>取消研究</button>}
    </footer>
    {canceling && <TaskActionDialog action="cancel" task={task} client={client} conversations={[]} onRefresh={refresh} onSaved={refresh} onClose={() => setCanceling(false)} />}
  </section>;
}
