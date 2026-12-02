"use client";

import React, { createContext, useContext, useEffect, useState, type PropsWithChildren } from "react";
import {
  ActionBarPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
  type ThreadMessage,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import {
  Archive,
  Bot,
  Brain,
  CheckCircle2,
  ChevronRight,
  Copy,
  CircleDashed,
  FilePenLine,
  Globe,
  ListChecks,
  Pencil,
  Terminal,
  Undo2,
  Wrench,
  XCircle,
} from "lucide-react";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { cn } from "@/lib/utils";

type JsonObject = Record<string, unknown>;

type CodexThreadRenderContextValue = {
  threadId: string | null;
  onEditUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  onWithdrawUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  messageActionsDisabled?: boolean;
};

const CodexThreadRenderContext = createContext<CodexThreadRenderContextValue>({ threadId: null });

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringifyDetail(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) || "";
  } catch {
    return String(value);
  }
}

function UserTextPart({ text }: TextMessagePartProps) {
  return <p className="whitespace-pre-wrap break-words text-sm leading-6">{text}</p>;
}

function AssistantTextPart({ text }: TextMessagePartProps) {
  const { threadId } = useContext(CodexThreadRenderContext);
  return (
    <MarkdownContent
      content={text}
      className="prose-sm max-w-none text-sm leading-6"
      genuiSessionId={threadId ?? undefined}
    />
  );
}

function ReasoningPart({ text, unstable_redacted }: ReasoningMessagePartProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-border/70 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
        aria-expanded={open}
      >
        <Brain className="size-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium">思考过程</span>
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      {open && (
        <div className="max-h-72 overflow-y-auto px-3 pb-3 text-xs leading-5 text-muted-foreground">
          {unstable_redacted ? (
            <p className="italic">模型未暴露可显示的推理内容。</p>
          ) : (
            <p className="whitespace-pre-wrap break-words">{text}</p>
          )}
        </div>
      )}
    </div>
  );
}

function compact(value: string, length = 96): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

function toolIcon(toolName: string) {
  if (toolName === "commandExecution") return Terminal;
  if (toolName === "fileChange") return FilePenLine;
  if (toolName === "plan") return ListChecks;
  if (toolName === "webSearch") return Globe;
  if (toolName === "contextCompaction") return Archive;
  return Wrench;
}

function toolTitle(props: ToolCallMessagePartProps): string {
  const args = isObject(props.args) ? props.args : {};
  const artifact = isObject(props.artifact) ? props.artifact : {};
  if (props.toolName === "commandExecution") {
    if (typeof args.command === "string" && args.command.trim()) {
      return `执行 ${compact(args.command.trim().split("\n")[0], 120)}`;
    }
    return "运行命令";
  }
  if (props.toolName === "fileChange") {
    const count = typeof args.files === "number" ? args.files : undefined;
    return count ? `更新 ${count} 个文件` : "更新文件";
  }
  if (props.toolName === "plan") return "更新执行计划";
  if (props.toolName === "webSearch") {
    const query = typeof args.query === "string" ? args.query : "";
    return query ? `搜索 ${compact(query, 80)}` : "搜索网络";
  }
  if (props.toolName === "contextCompaction") return "压缩上下文";
  if (typeof artifact.type === "string" && artifact.type !== props.toolName) return artifact.type;
  return props.toolName.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

function detailSections(props: ToolCallMessagePartProps): Array<{ title: string; content: string; mono?: boolean }> {
  const sections: Array<{ title: string; content: string; mono?: boolean }> = [];
  const args = isObject(props.args) ? props.args : {};
  const result = isObject(props.result) ? props.result : {};
  if (typeof args.command === "string" && args.command.trim()) {
    sections.push({ title: "命令", content: args.command, mono: true });
  }
  if (typeof args.cwd === "string" && args.cwd.trim()) {
    sections.push({ title: "工作目录", content: args.cwd, mono: true });
  }
  if (typeof result.output === "string" && result.output.trim()) {
    sections.push({ title: "输出", content: result.output, mono: true });
  }
  if (Array.isArray(result.changes)) {
    const content = result.changes
      .map((change) => {
        if (!isObject(change)) return stringifyDetail(change);
        const path = typeof change.path === "string" ? change.path : "(unknown path)";
        const diff = typeof change.diff === "string" ? change.diff : stringifyDetail(change);
        return `${path}\n${diff}`;
      })
      .join("\n\n");
    sections.push({ title: "文件变更", content, mono: true });
  }
  if (Array.isArray(result.progress) && result.progress.length > 0) {
    sections.push({ title: "进度", content: result.progress.map(String).join("\n"), mono: true });
  }
  if (typeof result.text === "string" && result.text.trim()) {
    sections.push({ title: "内容", content: result.text });
  }
  if (
    sections.length === 0 &&
    props.result !== undefined &&
    (!isObject(props.result) || Object.keys(props.result).length > 0)
  ) {
    sections.push({ title: "结果", content: stringifyDetail(props.result), mono: true });
  }
  if (sections.length === 0 && Object.keys(args).length > 0) {
    sections.push({ title: "参数", content: stringifyDetail(args), mono: true });
  }
  return sections;
}

function CodexToolPart(props: ToolCallMessagePartProps) {
  const running = props.result === undefined || props.isPreliminary === true;
  const failed = props.isError === true;
  const [open, setOpen] = useState(running || failed);
  useEffect(() => {
    if (running || failed) {
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [running, failed]);
  const Icon = toolIcon(props.toolName);
  const StatusIcon = failed ? XCircle : running ? CircleDashed : CheckCircle2;
  const sections = detailSections(props);

  return (
    <div className="border-b border-border/70 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60"
        aria-expanded={open}
      >
        <Icon className="mt-0.5 size-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words text-xs font-medium leading-5 text-foreground">
          {toolTitle(props)}
        </span>
        <span className={cn(
          "mt-0.5 shrink-0 text-[10px] font-medium",
          failed ? "text-destructive" : running ? "text-[var(--color-warning)]" : "text-muted-foreground"
        )}>
          {failed ? "失败" : running ? "执行中" : "完成"}
        </span>
        <StatusIcon
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            failed ? "text-destructive" : running ? "animate-spin text-[var(--color-warning)]" : "text-[var(--color-success)]"
          )}
          aria-hidden="true"
        />
        <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      {open && sections.length > 0 && (
        <div className="space-y-2 px-3 pb-3">
          {sections.map((section) => (
            <div key={section.title}>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{section.title}</div>
              {section.mono ? (
                <pre className="max-h-64 overflow-auto rounded-md bg-muted/70 p-2 text-[11px] leading-5 text-foreground whitespace-pre-wrap break-words">{section.content}</pre>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground whitespace-pre-wrap break-words">{section.content}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}


function subagentDetails(props: ToolCallMessagePartProps): {
  agent: string;
  task: string;
  state: string;
  progress: JsonObject[];
  resultText: string;
  error: string;
  toolCount: number;
} {
  const args = isObject(props.args) ? props.args : {};
  const result = isObject(props.result) ? props.result : {};
  const final = isObject(result.result) ? result.result : {};
  const progress = Array.isArray(result.progress)
    ? result.progress.filter((entry): entry is JsonObject => isObject(entry))
    : [];
  const ends = progress.filter((entry) => entry.type === "tool_end").length;
  const starts = progress.filter((entry) => entry.type === "tool_start").length;
  const resultText = typeof final.result === "string"
    ? final.result
    : final.status || Object.keys(final).length > 0
      ? stringifyDetail(final)
      : "";
  return {
    agent: typeof args.agent === "string" ? args.agent : "subagent",
    task: typeof args.task === "string" ? args.task : "",
    state: typeof result.state === "string" ? result.state : "",
    progress,
    resultText,
    error: typeof result.error === "string" ? result.error : "",
    toolCount: ends || starts,
  };
}

function SubagentToolPart(props: ToolCallMessagePartProps) {
  const running = props.result === undefined || props.isPreliminary === true;
  const failed = props.isError === true;
  const [open, setOpen] = useState(running || failed);
  useEffect(() => {
    if (running || failed) {
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [running, failed]);
  const details = subagentDetails(props);
  const StatusIcon = failed ? XCircle : running ? CircleDashed : CheckCircle2;

  return (
    <div className="border-b border-border/70 last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60"
        aria-expanded={open}
      >
        <Bot className="mt-0.5 size-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-xs font-medium leading-5 text-foreground">
            子 Agent · {details.agent}
          </span>
          {details.task && (
            <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">
              {compact(details.task.replace(/\s+/g, " "), 120)}
            </span>
          )}
        </span>
        {details.toolCount > 0 && (
          <span className="mt-0.5 shrink-0 text-[10px] text-muted-foreground">
            用了 {details.toolCount} 个工具
          </span>
        )}
        <span className={cn(
          "mt-0.5 shrink-0 text-[10px] font-medium",
          failed ? "text-destructive" : running ? "text-[var(--color-warning)]" : "text-muted-foreground"
        )}>
          {failed ? "失败" : running ? "执行中" : "已完成"}
        </span>
        <StatusIcon
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            failed ? "text-destructive" : running ? "animate-spin text-[var(--color-warning)]" : "text-[var(--color-success)]"
          )}
          aria-hidden="true"
        />
        <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3">
          {details.task && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">任务</div>
              <p className="text-xs leading-5 text-muted-foreground whitespace-pre-wrap break-words">{details.task}</p>
            </div>
          )}
          {details.progress.length > 0 && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">执行过程</div>
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-md bg-muted/60 p-2">
                {details.progress.map((event, index) => {
                  const isEnd = event.type === "tool_end";
                  const isStart = event.type === "agent_start";
                  const isLifecycle = event.type === "child_reasoning" || event.type === "child_message" || event.type === "child_item";
                  const eventName = typeof event.name === "string" ? event.name : "tool";
                  const label = isStart
                    ? "启动子 Agent"
                    : isLifecycle
                      ? eventName
                      : `${isEnd ? "完成" : "调用"} ${eventName}`;
                  const detail = isStart ? event.threadId : isEnd || isLifecycle ? event.output : event.input;
                  return (
                    <div key={index} className="flex items-start gap-2 text-[11px] leading-5">
                      <span className={cn(
                        "mt-0.5 size-1.5 shrink-0 rounded-full",
                        isEnd || isStart ? "bg-[var(--color-success)]" : "bg-[var(--brand)]"
                      )} />
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-foreground">{label}</span>
                        {typeof detail === "string" && detail.trim() && (
                          <pre className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{compact(detail, 500)}</pre>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {details.resultText && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">结果</div>
              <MarkdownContent content={details.resultText} className="prose-sm max-w-none text-xs leading-5" />
            </div>
          )}
          {details.error && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-destructive">错误</div>
              <pre className="max-h-48 overflow-auto rounded-md bg-destructive/10 p-2 text-[11px] leading-5 text-destructive whitespace-pre-wrap break-words">{details.error}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CodexAnyToolPart(props: ToolCallMessagePartProps) {
  if (props.toolName === "jwSubagent") return <SubagentToolPart {...props} />;
  return <CodexToolPart {...props} />;
}

function ToolGroup({ children }: PropsWithChildren<{ startIndex: number; endIndex: number }>) {
  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border bg-card/70 shadow-sm">
      {children}
    </div>
  );
}

function ReasoningGroup({ children }: PropsWithChildren<{ startIndex: number; endIndex: number }>) {
  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border bg-card/70 shadow-sm">
      {children}
    </div>
  );
}

function userText(message: ThreadMessage): string {
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

function UserMessage({ message }: { message: ThreadMessage }) {
  const {
    onEditUserMessage,
    onWithdrawUserMessage,
    messageActionsDisabled,
  } = useContext(CodexThreadRenderContext);
  const text = userText(message);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [submitting, setSubmitting] = useState(false);

  const submitEdit = async () => {
    const next = draft.trim();
    if (!next || submitting || !onEditUserMessage) return;
    setSubmitting(true);
    try {
      await onEditUserMessage(message.id, next);
      setEditing(false);
    } catch {
      // The parent reports the transport/runtime error; keep the editor open so
      // the user does not lose the revised prompt.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MessagePrimitive.Root className="group mb-5 flex justify-end">
      <div className="min-w-0 max-w-[85%]">
        <div className={cn(
          "rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-primary-foreground shadow-sm",
          editing && "w-[min(36rem,72vw)] max-w-full"
        )}>
          {editing ? (
            <div>
              <textarea
                value={draft}
                autoFocus
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void submitEdit();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setDraft(text);
                    setEditing(false);
                  }
                }}
                aria-label="编辑消息"
                className="min-h-20 w-full resize-y rounded-md border border-white/20 bg-white/10 px-2.5 py-2 text-sm leading-6 text-primary-foreground outline-none placeholder:text-primary-foreground/60 focus:border-white/40"
              />
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(text);
                    setEditing(false);
                  }}
                  disabled={submitting}
                  className="rounded-full px-2.5 py-1 text-xs text-primary-foreground/80 transition-colors hover:bg-white/10 hover:text-primary-foreground disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void submitEdit()}
                  disabled={submitting || !draft.trim()}
                  className="rounded-full bg-card px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-card/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? "发送中…" : "保存并发送"}
                </button>
              </div>
            </div>
          ) : (
            <MessagePrimitive.Parts components={{ Text: UserTextPart }} />
          )}
        </div>
        {!editing && (
          <ActionBarPrimitive.Root className="mt-1 flex justify-end gap-1 opacity-75 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            <ActionBarPrimitive.Copy
              copiedDuration={1600}
              aria-label="复制消息"
              title="复制消息"
              className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[copied]:text-[var(--color-success)]"
            >
              <Copy className="size-3.5" aria-hidden="true" />
              复制
            </ActionBarPrimitive.Copy>
            <button
              type="button"
              aria-label="编辑消息"
              title="编辑消息：在气泡内修改并重新发送"
              disabled={messageActionsDisabled || !onEditUserMessage}
              onClick={() => {
                setDraft(text);
                setEditing(true);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Pencil className="size-3.5" aria-hidden="true" />
              编辑
            </button>
            <button
              type="button"
              aria-label="撤回消息"
              title="撤回消息：回退到该轮对话之前，并把提示词填入输入框"
              disabled={messageActionsDisabled || !onWithdrawUserMessage}
              onClick={() => void onWithdrawUserMessage?.(message.id, text)}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="size-3.5" aria-hidden="true" />
              撤回
            </button>
          </ActionBarPrimitive.Root>
        )}
      </div>
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className="mb-5 flex justify-start">
      <div className="min-w-0 max-w-[92%] flex-1 text-foreground">
        <MessagePrimitive.Parts
          components={{
            Text: AssistantTextPart,
            Reasoning: ReasoningPart,
            ToolGroup,
            ReasoningGroup,
            tools: { Fallback: CodexAnyToolPart },
          }}
        />
      </div>
    </MessagePrimitive.Root>
  );
}

function TraceMessage() {
  return (
    <MessagePrimitive.Root className="mb-5 flex justify-start">
      <div className="min-w-0 max-w-[92%] flex-1 overflow-hidden rounded-lg border border-border bg-card/70 text-foreground shadow-sm">
        <MessagePrimitive.Parts
          components={{
            Reasoning: ReasoningPart,
            tools: { Fallback: CodexAnyToolPart },
          }}
        />
      </div>
    </MessagePrimitive.Root>
  );
}

export function CodexAssistantThread({
  threadId,
  onEditUserMessage,
  onWithdrawUserMessage,
  messageActionsDisabled,
}: {
  threadId: string | null;
  onEditUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  onWithdrawUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  messageActionsDisabled?: boolean;
}) {
  return (
    <CodexThreadRenderContext.Provider value={{ threadId, onEditUserMessage, onWithdrawUserMessage, messageActionsDisabled }}>
      <ThreadPrimitive.Root className="contents">
        <ThreadPrimitive.Messages>
          {({ message }) => {
            if (message.role === "user") return <UserMessage message={message} />;
            return message.metadata.custom.jwKind === "codex-trace" ? <TraceMessage /> : <AssistantMessage />;
          }}
        </ThreadPrimitive.Messages>
      </ThreadPrimitive.Root>
    </CodexThreadRenderContext.Provider>
  );
}
