"use client";

import { useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  FlaskConical,
} from "@/components/kubai-icons";
import {
  DISPATCH_STATE_LABELS,
  parseTaskActivity,
  swarmBranchTone,
  swarmHeadline,
  type SwarmActivityProgress,
  type TaskActivityTone,
} from "@/lib/taskActivity";
import { dispatchTaskLink } from "@/lib/taskLink";

function stripSwarmPrefix(title: string): string {
  const cleaned = title
    .replace(/^\[SWARM-\d+(?:[·•.\s][^\]\s]+)?\]\s*/i, "")
    .trim();
  return cleaned || title;
}

function progressSummaryPills(
  progress: SwarmActivityProgress
): Array<{ label: string; tone: TaskActivityTone }> {
  const pills: Array<{ label: string; tone: TaskActivityTone }> = [
    { label: `共 ${progress.total} 分支`, tone: "muted" },
  ];
  if (progress.done > 0) pills.push({ label: `已完成 ${progress.done}`, tone: "ok" });
  if (progress.finishedOpen > 0)
    pills.push({ label: `待汇总 ${progress.finishedOpen}`, tone: "ok" });
  if (progress.interrupted > 0)
    pills.push({ label: `已中断 ${progress.interrupted}`, tone: "warn" });
  if (progress.failed > 0)
    pills.push({ label: `失败 ${progress.failed}`, tone: "error" });
  if (progress.running > 0)
    pills.push({ label: `运行中 ${progress.running}`, tone: "running" });
  if (progress.canceled > 0)
    pills.push({ label: `已取消 ${progress.canceled}`, tone: "muted" });
  return pills;
}

export function TaskActivityCard({ text }: { text: string }) {
  const [goalExpanded, setGoalExpanded] = useState(false);
  const [rawExpanded, setRawExpanded] = useState(false);
  const parsed = parseTaskActivity(text);

  if (parsed.kind === "swarm_settled") {
    const headline = swarmHeadline(parsed.progress);
    const percent =
      parsed.progress.total > 0
        ? Math.min(
            100,
            Math.round((parsed.progress.settled / parsed.progress.total) * 100)
          )
        : 0;
    const displayTitle = stripSwarmPrefix(parsed.title || parsed.code);
    const pills = progressSummaryPills(parsed.progress);

    return (
      <div
        className="bot-task-activity"
        role="note"
        data-testid="bot-task-activity"
        data-kind="swarm_settled"
        data-tone={headline.tone}
      >
        <div className="bot-activity-head">
          <span className="bot-activity-kind">
            <FlaskConical size={12} aria-hidden="true" />
            <span>任务动态</span>
          </span>
          <span className="bot-activity-code">{parsed.code}</span>
          <span className="bot-activity-headline" data-tone={headline.tone}>
            {headline.label}
          </span>
        </div>

        <div className="bot-activity-body">
          <div className="bot-activity-title" title={parsed.title}>
            {displayTitle}
          </div>

          {parsed.progress.total > 0 && (
            <div className="bot-activity-progress">
              <span className="bot-activity-progress-track" aria-hidden="true">
                <span
                  className="bot-activity-progress-fill"
                  data-tone={headline.tone}
                  style={{ width: `${percent}%` }}
                />
              </span>
              <div className="bot-activity-kpis">
                {pills.map((pill) => (
                  <span
                    key={pill.label}
                    className="bot-activity-kpi"
                    data-tone={pill.tone}
                  >
                    {pill.label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {parsed.goal && (
            <div className="bot-activity-goal">
              <p data-expanded={goalExpanded ? "true" : "false"}>{parsed.goal}</p>
              {parsed.goal.length > 90 && (
                <button
                  type="button"
                  className="bot-activity-goal-toggle"
                  aria-expanded={goalExpanded}
                  onClick={() => setGoalExpanded((value) => !value)}
                >
                  {goalExpanded ? (
                    <>
                      <ChevronDown size={11} aria-hidden="true" />
                      <span>收起目标</span>
                    </>
                  ) : (
                    <>
                      <ChevronRight size={11} aria-hidden="true" />
                      <span>展开目标</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {parsed.branches.length > 0 && (
            <div className="bot-activity-branches" role="list" aria-label="集群分支状态">
              {parsed.branches.map((branch) => {
                const tone = swarmBranchTone(branch.branchState);
                const stateLabel =
                  DISPATCH_STATE_LABELS[branch.branchState] ?? branch.branchState;
                return (
                  <div
                    key={branch.branchKey || branch.taskCode || branch.title}
                    className="bot-activity-branch"
                    role="listitem"
                  >
                    <div className="bot-activity-branch-main">
                      <span
                        className="bot-activity-branch-dot"
                        data-tone={tone}
                        aria-hidden="true"
                      />
                      {branch.taskCode ? (
                        <button
                          type="button"
                          className="bot-activity-task-link"
                          onClick={() => dispatchTaskLink(branch.taskCode!)}
                          title={`打开任务 ${branch.taskCode}`}
                        >
                          {branch.taskCode}
                        </button>
                      ) : null}
                      <span
                        className="bot-activity-branch-title"
                        title={branch.title || branch.branchKey}
                      >
                        {branch.title || branch.branchKey}
                      </span>
                      <span className="bot-activity-branch-state" data-tone={tone}>
                        {stateLabel}
                      </span>
                    </div>

                    <div className="bot-activity-branch-meta">
                      {branch.branchKey && (
                        <span className="bot-activity-branch-key">
                          {branch.branchKey}
                        </span>
                      )}
                      {branch.literatureRefs.length > 0 && (
                        <span
                          className="bot-activity-branch-chip"
                          title={branch.literatureRefs.join(", ")}
                        >
                          <BookOpen size={10} aria-hidden="true" />
                          <span>{branch.literatureRefs.length} 文献</span>
                        </span>
                      )}
                      {branch.artifactCount > 0 && (
                        <span className="bot-activity-branch-chip">
                          <FileText size={10} aria-hidden="true" />
                          <span>{branch.artifactCount} 产物</span>
                        </span>
                      )}
                    </div>

                    {branch.conclusion && (
                      <p className="bot-activity-branch-conclusion">
                        {branch.conclusion}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (parsed.kind === "task_events") {
    const primaryTone: TaskActivityTone = parsed.events.some(
      (event) => event.type === "completed"
    )
      ? "ok"
      : parsed.events.some((event) => event.state === "failed")
        ? "error"
        : parsed.events.some((event) => event.state === "interrupted")
          ? "warn"
          : "muted";

    return (
      <div
        className="bot-task-activity"
        role="note"
        data-testid="bot-task-activity"
        data-kind="task_events"
        data-tone={primaryTone}
      >
        <div className="bot-activity-head">
          <span className="bot-activity-kind">
            <ClipboardList size={12} aria-hidden="true" />
            <span>任务动态</span>
          </span>
          {parsed.code && (
            <button
              type="button"
              className="bot-activity-task-link"
              onClick={() => dispatchTaskLink(parsed.code)}
              title={`打开任务 ${parsed.code}`}
            >
              {parsed.code}
            </button>
          )}
          {parsed.title && (
            <span className="bot-activity-head-title" title={parsed.title}>
              {parsed.title}
            </span>
          )}
        </div>
        <div className="bot-activity-events">
          {parsed.events.map((event, idx) => {
            const eventTone: TaskActivityTone =
              event.type === "completed"
                ? "ok"
                : event.state === "failed"
                  ? "error"
                  : event.state === "interrupted"
                    ? "warn"
                    : event.state === "running"
                      ? "running"
                      : "muted";
            return (
              <div
                key={event.seq ?? `${event.type}-${idx}`}
                className="bot-activity-event"
              >
                <span
                  className="bot-activity-branch-dot"
                  data-tone={eventTone}
                  aria-hidden="true"
                />
                {event.actorLabel && (
                  <span className="bot-activity-event-actor">
                    {event.actorLabel}
                  </span>
                )}
                <span className="bot-activity-event-label">{event.label}</span>
                {event.stateLabel && (
                  <span className="bot-activity-branch-state" data-tone={eventTone}>
                    {event.stateLabel}
                  </span>
                )}
                {event.changedFields && (
                  <span className="bot-activity-event-fields">
                    {event.changedFields.join("、")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className="bot-task-activity"
      role="note"
      data-testid="bot-task-activity"
      data-kind="fallback"
      data-tone="muted"
    >
      <div className="bot-activity-head">
        <span className="bot-activity-kind">
          <ClipboardList size={12} aria-hidden="true" />
          <span>任务动态</span>
        </span>
        {parsed.code && (
          <button
            type="button"
            className="bot-activity-task-link"
            onClick={() => dispatchTaskLink(parsed.code!)}
            title={`打开任务 ${parsed.code}`}
          >
            {parsed.code}
          </button>
        )}
        {parsed.title && (
          <span className="bot-activity-head-title" title={parsed.title}>
            {parsed.title}
          </span>
        )}
      </div>
      {parsed.raw && (
        <div className="bot-activity-body">
          {parsed.prettyJson ? (
            <>
              <button
                type="button"
                className="bot-activity-goal-toggle"
                aria-expanded={rawExpanded}
                onClick={() => setRawExpanded((value) => !value)}
              >
                {rawExpanded ? (
                  <>
                    <ChevronDown size={11} aria-hidden="true" />
                    <span>收起详情</span>
                  </>
                ) : (
                  <>
                    <ChevronRight size={11} aria-hidden="true" />
                    <span>查看详情</span>
                  </>
                )}
              </button>
              {rawExpanded && (
                <pre className="bot-activity-pre">{parsed.prettyJson}</pre>
              )}
            </>
          ) : (
            <p className="bot-activity-fallback-text">{parsed.raw}</p>
          )}
        </div>
      )}
    </div>
  );
}
