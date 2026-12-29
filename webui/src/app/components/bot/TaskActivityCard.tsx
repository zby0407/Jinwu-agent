"use client";

import {
  DISPATCH_STATE_LABELS,
  parseTaskActivity,
  swarmHeadline,
  type SwarmActivityProgress,
  type SwarmSettledActivity,
  type TaskActivityEventItem,
} from "@/lib/taskActivity";
import { dispatchTaskLink, normalizeTaskCode, splitTaskLinks } from "@/lib/taskLink";

function ActivityText({ children, task }: {
  children: string;
  task?: { code: string | null; taskId: string | null };
}) {
  const primaryCode = task?.code && normalizeTaskCode(task.code);
  return splitTaskLinks(children).map(({ text, code }, index) => code ? (
    <a
      key={index}
      href={task?.taskId && code === primaryCode
        ? `?view=tasks&taskId=${encodeURIComponent(task.taskId)}`
        : `?view=tasks&taskCode=${code}`}
      title={`打开任务 ${code}`}
      onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        dispatchTaskLink(code);
      }}
    >
      {text}
    </a>
  ) : text);
}

function eventText(event: TaskActivityEventItem, code: string, title: string) {
  const actor = event.actorLabel ?? "";
  const who = /[a-z0-9]$/i.test(actor) ? `${actor} ` : actor;
  const task = code ? `任务 ${code}` : "任务";
  let action = `${who}${event.label}${code ? ` ${code}` : ""}`;
  if (event.type === "commented") {
    action = who ? `${who}评论了${task}` : `${task} 有了新评论`;
  } else if (event.type === "completed" && code) {
    action = `${who}为${task} 提交了交付`;
  } else if (event.type === "dispatch_updated") {
    const subject = code ? `${task} ` : task;
    action = who ? `${who}更新了${subject}的运行状态` : `${subject}运行状态更新`;
  }
  return [
    action,
    event.stateLabel,
    event.changedFields?.join("、"),
    title,
  ].filter(Boolean).join(" · ");
}

function progressText(progress: SwarmActivityProgress) {
  const counts = [
    progress.done && `已完成 ${progress.done}`,
    progress.finishedOpen && `待汇总 ${progress.finishedOpen}`,
    progress.interrupted && `已中断 ${progress.interrupted}`,
    progress.failed && `失败 ${progress.failed}`,
    progress.running && `运行中 ${progress.running}`,
    progress.canceled && `已取消 ${progress.canceled}`,
    progress.superseded && `已替代 ${progress.superseded}`,
  ].filter(Boolean);
  const headline = swarmHeadline(progress).label;
  if (!progress.total || progress.total === progress.done) return headline;
  if (progress.total === progress.failed || progress.total === progress.interrupted) return headline;
  return [`共 ${progress.total} 分支`, headline, ...counts].join("，");
}

function SwarmActivity({ swarm }: { swarm: SwarmSettledActivity }) {
  const title = swarm.title.replace(/^\[SWARM-\d+(?:[·•.\s][^\]\s]+)?\]\s*/i, "").trim() || swarm.title;
  const goal = <p><ActivityText>{swarm.goal}</ActivityText></p>;
  return (
    <>
      <p><ActivityText>{[swarm.code, title, progressText(swarm.progress)].filter(Boolean).join(" · ")}</ActivityText></p>
      {swarm.goal && (swarm.goal.length > 90
        ? <details><summary>研究目标</summary>{goal}</details>
        : goal)}
      {swarm.branches.length > 0 && (
        <div
          role="list"
          aria-label="集群分支状态"
        >
          {swarm.branches.map((branch, index) => {
            const line = [
              branch.taskCode,
              branch.title,
              DISPATCH_STATE_LABELS[branch.branchState] ?? branch.branchState,
              branch.branchKey,
              branch.literatureRefs.length && `${branch.literatureRefs.length} 文献`,
              branch.artifactCount && `${branch.artifactCount} 产物`,
              branch.conclusion,
            ].filter(Boolean).join(" · ");
            return (
              <p
                key={branch.taskId ?? index}
                role="listitem"
                title={branch.literatureRefs.join(", ")}
              >
                <ActivityText task={{ code: branch.taskCode, taskId: branch.taskId }}>{line}</ActivityText>
              </p>
            );
          })}
        </div>
      )}
    </>
  );
}

export function TaskActivityCard({ text }: { text: string }) {
  const parsed = parseTaskActivity(text);
  return (
    <div
      className="bot-task-activity"
      role="note"
      data-testid="bot-task-activity"
      data-kind={parsed.kind}
    >
      {parsed.kind === "task_events" && parsed.events.map((event, index) => (
        <p key={event.seq ?? index}>
          <ActivityText task={parsed}>{eventText(event, parsed.code, index === 0 ? parsed.title : "")}</ActivityText>
        </p>
      ))}
      {parsed.kind === "task_events" && parsed.events.length === 0 && (
        <p><ActivityText task={parsed}>{[parsed.code, parsed.title].filter(Boolean).join(" · ")}</ActivityText></p>
      )}
      {parsed.kind === "swarm_settled" && <SwarmActivity swarm={parsed} />}
      {parsed.kind === "fallback" && (parsed.prettyJson ? (
        <>
          {(parsed.code || parsed.title) && (
            <p><ActivityText>{[parsed.code, parsed.title].filter(Boolean).join(" · ")}</ActivityText></p>
          )}
          <details>
            <summary>查看详情</summary>
            <div><ActivityText>{parsed.prettyJson}</ActivityText></div>
          </details>
        </>
      ) : (
        <p><ActivityText>{parsed.raw}</ActivityText></p>
      ))}
    </div>
  );
}
