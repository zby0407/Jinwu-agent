"use client";

import { ArtifactLinks } from "./artifacts/ConversationArtifacts";
import React, { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, CircleAlert, CornerUpLeft } from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { TypingDots } from "./ChatBubble";
import { ConversationSpeaker } from "@/app/components/ConversationSpeaker";
import { compact, formatElapsedDuration } from "@/components/trace/TraceCard";
import {
  expertAssignment,
  expertDisplayName,
  formatSubAgentProgressDetail,
  formatSubAgentProgressLabel,
  type CodexSubAgentProgressEvent,
  type CodexSubAgentRun,
} from "@/lib/codexAssistantMessages";
import { cn } from "@/lib/utils";
import { useOptionalRealtimeActivity } from "@/providers/RealtimeActivityProvider";

type ConversationProps = {
  threadId?: string | null;
  mentionNames?: ReadonlySet<string>;
  onMention?: (name: string) => void;
};

function liveStep(event?: CodexSubAgentProgressEvent) {
  if (!event || event.type === "agent_start") return "正在准备";
  if (event.type === "child_message") return "正在输入";
  if (event.type === "tool_start") {
    if (/kb_|lit_|search/.test(event.name)) return "正在查阅资料";
    if (event.name === "shell command") return "正在执行命令";
    return "正在使用工具";
  }
  return "正在整理思路";
}

function LiveProgress({ run }: { run: CodexSubAgentRun }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!run.startedAtMs) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [run.startedAtMs]);
  const elapsed = run.startedAtMs && formatElapsedDuration(Math.max(0, now - run.startedAtMs));
  return (
    <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <TypingDots />
      <span role="status">{liveStep(run.progress.at(-1))}</span>
      {elapsed && <span className="ml-2 tabular-nums">{elapsed}</span>}
    </div>
  );
}

function ExpertReply({ text, threadId }: { text: string; threadId?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    const body = ref.current;
    if (!body) return;
    const observer = new ResizeObserver(() => setLong(body.scrollHeight > 260));
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div id={id} className={cn(long && !open && "max-h-[220px] overflow-hidden [mask-image:linear-gradient(black_78%,transparent)]")}
        onFocus={() => setOpen(true)}>
        <div ref={ref} data-jw-assistant-selectable="true">
          <MarkdownContent content={text} genuiSessionId={threadId ?? undefined} className="prose-sm text-[15px]" />
        </div>
      </div>
      {long && (
        <button type="button" className="mt-1 flex items-center gap-1 py-1 text-[13px] font-medium text-blue-700 hover:underline dark:text-blue-300"
          aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
          {open ? "收起回复" : "展开完整回复"}
          <ChevronDown aria-hidden className={cn("size-3.5", open && "rotate-180")} />
        </button>
      )}
    </>
  );
}

function ExecutionDetails({ task, run }: { task: string; run: CodexSubAgentRun }) {
  return (
    <div className="mt-2 max-h-64 space-y-3 overflow-y-auto border-l-2 border-border pl-3 text-xs leading-5 text-muted-foreground">
      {task && <section>
        <h4 className="font-medium text-foreground">任务指令</h4>
        <p className="whitespace-pre-wrap">{task}</p>
      </section>}
      {run.progress.length > 0 && <section>
        <h4 className="font-medium text-foreground">执行步骤 ({run.progress.length})</h4>
        <ol className="space-y-2">
          {run.progress.map((event, index) => {
            const detail = formatSubAgentProgressDetail(event).trim();
            return (
              <li key={index}>
                <div>{formatSubAgentProgressLabel(event)}</div>
                {detail && <pre className="whitespace-pre-wrap break-words text-[11px] leading-4">{compact(detail, 320)}</pre>}
              </li>
            );
          })}
        </ol>
      </section>}
      {run.error && <p className="whitespace-pre-wrap text-destructive">{run.error}</p>}
    </div>
  );
}

function ExpertMessage({
  run, invitation, threadId, mentionNames, onMention,
}: ConversationProps & { run: CodexSubAgentRun; invitation?: string }) {
  const activity = useOptionalRealtimeActivity();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const { expert, task } = expertAssignment(run);
  const name = expert?.slice(1) || expertDisplayName(run.agent);
  const running = run.status === "running";
  const failed = run.status === "failed";
  const latest = run.progress.findLast(event => event.type === "child_message" && event.output?.trim());
  const content = run.resultText || (running ? latest?.output : "");
  const canReply = mentionNames?.has(name) && onMention;
  const toggleProps = {
    "aria-expanded": expanded,
    "aria-controls": detailsId,
    onClick: () => setExpanded(value => !value),
  };
  return (
    <article
      id={`subagent-card-${run.id}`}
      data-testid="subagent-call-card"
      data-subagent-status={run.status}
      className={cn("min-w-0 scroll-m-12 rounded-xl transition-colors",
        activity?.highlightedSubAgentId === run.id && "bg-blue-500/5 ring-2 ring-blue-500/25")}
    >
      {invitation && (
        <div className="group-invitation">
          <span><span>金乌邀请</span> {invitation} 加入协作</span>
        </div>
      )}
      <ConversationSpeaker
        id={run.id}
        expert={name}
        label={<button type="button" {...toggleProps} title="查看任务和执行步骤">{expert || name}</button>}
        actions={
          <>
            <div className="group-message-actions">
              <button type="button" {...toggleProps}>
                <ChevronDown className={cn("size-3.5", expanded && "rotate-180")} aria-hidden />
                {expanded ? "收起过程" : "执行过程"}
              </button>
              {canReply && (
                <button type="button" onClick={() => onMention(name)} aria-label={`回复 @${name}`}>
                  <CornerUpLeft className="size-3.5" aria-hidden />回复
                </button>
              )}
              {activity && (
                <button type="button" onClick={() => activity.openSubAgentInInspector(run.id)} aria-label="查看详情" title="在右侧栏查看详情">
                  详情 <ArrowUpRight className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
            <div id={detailsId}>{expanded && <ExecutionDetails run={run} task={task} />}</div>
          </>
        }
      >
        {expanded && content && !running && <div className="mb-1 text-xs text-muted-foreground">返回结果</div>}
        {content && <ExpertReply text={content} threadId={threadId} />}
        <ArtifactLinks anchor={run.id} />
        {running && <LiveProgress run={run} />}
        {failed && <div className="flex items-start gap-2 text-sm text-red-700 dark:text-red-300">
          <CircleAlert className="mt-1 size-4 shrink-0" aria-hidden />
          <span>任务未完成{run.error && `，${compact(run.error, 120)}`}</span>
        </div>}
        {!content && !failed && !running && <p className="text-sm text-muted-foreground">任务已结束，未收到文字回复。</p>}
      </ConversationSpeaker>
    </article>
  );
}

export function SubAgentCallGroup({ runs, ...props }: ConversationProps & { runs: CodexSubAgentRun[] }) {
  if (!runs.length) return null;
  const invited = runs.filter(run => expertAssignment(run).automatic);
  const names = [...new Set(invited.map(run => expertAssignment(run).expert?.slice(1)))];
  return (
    <div className="min-w-0 space-y-4" data-testid="subagent-call-group">
      {runs.map(run => (
        <ExpertMessage key={run.id} run={run} {...props} invitation={run === invited[0] ? names.join("、") : undefined} />
      ))}
    </div>
  );
}
