"use client";

import { useId, useState, type ComponentType, type ReactNode } from "react";
import { MessagePrimitive, type ThreadMessage, type ToolCallMessagePart } from "@assistant-ui/react";
import { ChevronDown, ChevronRight, MoreHorizontal } from "@/components/kubai-icons";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ChatBubble, TypingDots } from "../ChatBubble";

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

export function BotTrace({ message, status, hasAnswer, isFailed, Text, children }: {
  message: ThreadMessage;
  status: string;
  hasAnswer: boolean;
  isFailed: (part: ToolCallMessagePart) => boolean;
  Text: ComponentType<{ text: string }>;
  children: ReactNode;
}) {
  // Fold the live trace when the first visible answer arrives, even if the
  // user had opened it while waiting. Later answer deltas keep it stable.
  const phase = hasAnswer ? "answer" : "progress";
  const [expanded, setExpanded] = useState<typeof phase | null>(null);
  const open = expanded === phase;
  const stepsId = useId();
  const times = message.metadata.custom.stepTimes as Record<string, number | undefined>;
  const steps: { id: string; label: string; failed: boolean }[] = [];
  const updates: { id: string; text: string }[] = [];
  let failure = "";

  // Each text part already includes its streamed deltas. Tool boundaries
  // don't start new bubbles or clear the latest meaningful update.
  for (const part of message.content) {
    if (part.type === "text" && part.id && part.text.trim()) {
      updates.push({ id: part.id, text: part.text });
    } else if (part.type === "data" && part.name === "jw-image") {
      // The imageView tool arrives as an image rather than a tool-call.
      if (part.id) steps.push({ id: part.id, label: "查看图片", failed: false });
    } else if (part.type === "tool-call") {
      const item = part.artifact as { tool?: string } | undefined;
      const name = part.toolName === "mcpToolCall" ? item?.tool : part.toolName;
      const action = actions[name ?? ""] || (name === "commandExecution" ? "运行命令" : "处理任务");
      const failed = isFailed(part);
      const label = failed ? `${action}失败` : action;
      if (failed) failure = label;
      if (steps.at(-1)?.label !== label) steps.push({ id: part.toolCallId, label, failed });
    }
  }

  const running = !hasAnswer && status === "running";
  const latest = hasAnswer ? undefined : updates.at(-1);
  const history = latest ? updates.slice(0, -1) : updates;
  const failed = status === "failed" || status === "error";
  const state = (failed && failure) || states[status] || "已结束";
  const compact = !open && (running || (status === "completed" && hasAnswer));

  return (
    <MessagePrimitive.Root className={cn("min-w-0", compact ? "bot-trace-compact" : "mb-2")}>
      {message.role === "assistant" && (running || latest) && (
        <div className="bot-updates">
          <ChatBubble id={`progress:${message.metadata.runId ?? message.id}`} live={running}>
            {latest ? <Text text={latest.text} /> : (
              <>
                <span className="sr-only">金乌正在输入</span>
                <span className="flex h-5 items-center text-muted-foreground"><TypingDots /></span>
              </>
            )}
          </ChatBubble>
        </div>
      )}
      <button
        type="button"
        aria-expanded={open}
        title={open ? "收起过程" : "展开过程"}
        aria-controls={open ? stepsId : undefined}
        onClick={() => setExpanded(open ? null : phase)}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-[13px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
      >
        {compact ? (
          <>
            <span className="sr-only">展开过程</span>
            {running && latest ? <TypingDots /> : <MoreHorizontal className="size-4" aria-hidden="true" />}
          </>
        ) : (
          <>
            <span className={cn((failed || status === "interrupted") && "text-destructive")}>{state}</span>
            {failure && !failed && <span className="text-[var(--text-warning)]">· 含失败步骤</span>}
            <span aria-hidden="true">·</span>
            {open ? "收起过程" : "展开过程"}
            <ChevronDown aria-hidden="true" className={cn("size-3.5", open && "rotate-180")} />
          </>
        )}
      </button>
      {open && (
        <div id={stepsId} className="my-1 ml-1 border-l-2 border-border pl-3.5 text-sm leading-5">
          {history.length > 0 && (
            <ol aria-label="进度记录" className="m-0 mb-2 list-none space-y-1.5 p-0 text-muted-foreground [overflow-wrap:anywhere] [&_.prose]:text-sm">
              {history.map(update => (
                <li key={update.id}><Text text={update.text} /></li>
              ))}
            </ol>
          )}
          <ol aria-label="关键步骤" className="m-0 list-none p-0">
            {steps.slice(-6).map(step => {
              const time = times[step.id];
              return <li key={step.id} className="mb-0 flex items-baseline gap-2.5 py-1">
                {time && Number.isFinite(time) ? <time className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock.format(time)}</time> : null}
                <span className={cn("[overflow-wrap:anywhere]", step.failed && "text-destructive")}>{step.label}</span>
              </li>;
            })}
            {!steps.length && !updates.length && <li className="py-1">分析问题</li>}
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
