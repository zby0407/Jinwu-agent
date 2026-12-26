"use client";

import { useContext, useId, useState, type ComponentType, type ReactNode } from "react";
import { MessagePrimitive, type ThreadMessage, type ToolCallMessagePart } from "@assistant-ui/react";
import { ChevronDown, ChevronRight } from "@/components/kubai-icons";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { BotBubbleRef, useBotBubbleMotion } from "./useBotBubbleMotion";

const actions: Record<string, string> = {
  jw_bot_tasks: "查看任务进度",
  jw_bot_task: "查看任务详情",
  jw_bot_task_create: "创建任务",
  jw_bot_task_dispatch: "派发任务",
  jw_bot_task_comment: "跟进任务",
  jw_bot_task_close: "整理任务交付",
  jw_bot_task_cancel: "取消任务",
  jw_bot_lit_search: "检索相关文献",
  jw_bot_conversations: "查找执行会话",
  jw_bot_dispatch_models: "查看可用模型",
  jw_bot_schedule: "处理定时任务",
  jw_bot_swarms: "查看并行任务",
  jw_bot_swarm_status: "核对各组进度",
  jw_bot_swarm_survey: "调研文献和知识库",
  jw_bot_swarm_propose: "拟定对比方案",
  jw_bot_swarm_launch: "启动并行任务",
  jw_bot_swarm_cancel: "取消并行任务",
  jw_bot_swarm_synthesize: "汇总各组结果",
  webSearch: "搜索资料",
  fileChange: "更新文件",
  plan: "整理执行计划",
  jwSubagent: "跟进子任务",
};

const states: Record<string, string> = {
  running: "运行中",
  waiting: "待你确认",
  interrupted: "已中断",
  canceled: "已取消",
  completed: "已完成",
  failed: "执行失败",
  error: "执行失败",
};

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

export function BotBubbleMotion({ children }: { children: ReactNode }) {
  const enter = useBotBubbleMotion();
  return <BotBubbleRef.Provider value={enter}>{children}</BotBubbleRef.Provider>;
}

export function BotBubble({ id, children, live, actionable }: {
  id: string;
  children: ReactNode;
  live?: boolean;
  actionable?: boolean;
}) {
  const bubbleRef = useContext(BotBubbleRef);
  return (
    <div
      ref={bubbleRef}
      data-bubble-id={id}
      tabIndex={actionable ? -1 : undefined}
      data-testid="bot-agent-bubble"
      role={live ? "status" : undefined}
      className="bot-incoming w-fit min-w-0 text-foreground [overflow-wrap:anywhere]"
    >
      {children}
    </div>
  );
}

export function BotTrace({ message, status, isFailed, Text, children }: {
  message: ThreadMessage;
  status: string;
  isFailed: (part: ToolCallMessagePart) => boolean;
  Text: ComponentType<{ text: string }>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const stepsId = useId();
  const times = message.metadata.custom.stepTimes as Record<string, number | undefined>;
  const steps: { id: string; label: string; failed: boolean }[] = [];
  const bubbles: { id: string; text: string }[] = [];
  let current: { id: string; text: string } | undefined;
  let progress = "正在分析问题";
  let failure = "";

  // A tool ends the current utterance, not the turn. Keep the full ordered
  // record below, without turning individual deltas or reasoning into bubbles.
  for (const part of message.content) {
    if (part.type === "text" && part.id && part.text.trim()) {
      if (current) {
        current.text += `\n\n${part.text}`;
      } else {
        current = { id: part.id, text: part.text };
        bubbles.push(current);
      }
    } else if (part.type === "data" && part.name === "jw-image") {
      // The imageView tool arrives as an image rather than a tool-call.
      current = undefined;
      if (part.id) steps.push({ id: part.id, label: "查看图片", failed: false });
    } else if (part.type === "tool-call") {
      current = undefined;
      const item = part.artifact as { tool?: string } | undefined;
      const name = part.toolName === "mcpToolCall" ? item?.tool : part.toolName;
      const action = actions[name ?? ""] || (name === "commandExecution" ? "运行命令" : "处理任务");
      const pending = part.isPreliminary || part.result === undefined;
      const failed = isFailed(part);
      const label = failed ? `${action}失败` : action;
      if (failed) failure = label;
      progress = pending ? `正在${action}` : "正在整理结果";
      if (steps.at(-1)?.label !== label) steps.push({ id: part.toolCallId, label, failed });
    }
  }

  const running = status === "running";
  const failed = status === "failed" || status === "error";
  const state = (failed && failure) || states[status] || "已结束";

  return (
    <MessagePrimitive.Root className="mb-2 min-w-0">
      <div className="bot-updates space-y-1">
        {bubbles.map((bubble, index) => (
          <BotBubble key={bubble.id} id={bubble.id} live={running && index === bubbles.length - 1}>
            <Text text={bubble.text} />
          </BotBubble>
        ))}
        {running && !bubbles.length && message.role === "assistant" && (
          <BotBubble id={`progress:${message.metadata.runId}`} live>{progress}</BotBubble>
        )}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? stepsId : undefined}
        onClick={() => setOpen(value => !value)}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-[13px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
      >
        {running && <span aria-hidden="true" className="mr-0.5 flex gap-[3px]">
          {[0, 1, 2].map(i => <span key={i} className="size-[5px] rounded-full bg-current motion-safe:animate-pulse" style={{ animationDelay: `${i * 150}ms` }} />)}
        </span>}
        <span className={cn((failed || status === "interrupted") && "text-destructive")}>{state}</span>
        {failure && !failed && <span className="text-[var(--text-warning)]">· 含失败步骤</span>}
        <span aria-hidden="true">·</span>
        {open ? "收起过程" : "展开过程"}
        <ChevronDown aria-hidden="true" className={cn("size-3.5", open && "rotate-180")} />
      </button>
      {open && (
        <div id={stepsId} className="my-1 ml-1 border-l-2 border-border pl-3.5 text-sm leading-5">
          <ol aria-label="关键步骤" className="m-0 list-none p-0">
            {steps.slice(-6).map(step => {
              const time = times[step.id];
              return <li key={step.id} className="mb-0 flex items-baseline gap-2.5 py-1">
                {time && Number.isFinite(time) ? <time className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock.format(time)}</time> : null}
                <span className={cn("[overflow-wrap:anywhere]", step.failed && "text-destructive")}>{step.label}</span>
              </li>;
            })}
            {!steps.length && <li className="py-1">分析问题</li>}
          </ol>
          <Dialog>
            <DialogTrigger className="inline-flex min-h-9 items-center gap-1 rounded text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-400">
              查看执行记录<ChevronRight aria-hidden="true" className="size-3.5" />
            </DialogTrigger>
            <DialogContent aria-describedby={undefined} className="sm:max-w-2xl">
              <DialogTitle className="text-base">执行记录</DialogTitle>
              <div className="min-w-0 space-y-0.5">{children}</div>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </MessagePrimitive.Root>
  );
}
