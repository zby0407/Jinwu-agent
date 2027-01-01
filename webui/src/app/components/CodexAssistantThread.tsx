"use client";

import { ArtifactLinks, ArtifactReviewBubble } from "./artifacts/ConversationArtifacts";
import { expertDisplayName } from "@/lib/codexAssistantMessages";

import React, { createContext, useContext, useEffect, useId, useRef, useState, type PropsWithChildren } from "react";
import {
  ActionBarPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type DataMessagePartProps,
  type ImageMessagePartProps,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
  type ThreadMessage,
  type ToolCallMessagePart,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { Archive, Bot, Brain, Check, ChevronLeft, ChevronRight, Copy, ExternalLink, Globe, ListChecks, LoaderCircle as Loader2, MessageSquareText, Pencil, PencilLine as FilePenLine, Quote, RotateCcw, Terminal, Undo2, Wrench } from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { GenuiProvider, useGenuiAction } from "@/app/components/GenuiProvider";
import { ObjectMentions } from "./ObjectMentions";
import { ChatAttachment } from "@/app/components/ChatAttachment";
import { PaperReferenceCard } from "@/app/components/PaperReferenceCard";
import { SolarDataReference } from "@/app/components/solar/SolarDataReference";
import { formatResearchMessage, splitResearchMessage } from "@/lib/researchMessage";
import { splitSolarMessage, type SolarReference } from "@/lib/solarData";
import { splitFeedbackQuotes, splitMessageFiles } from "@/lib/chatFeedback";
import { parseSwarmCommand, swarmCommandPrefix } from "@/lib/composerCommands";
import { dispatchFileLink } from "@/lib/fileLink";
import { cn } from "@/lib/utils";
import { copyText } from "@/lib/clipboard";
import { mcpResultPayload, parseJsonText } from "@/lib/codexMcp";
import { replayResearchAnnotations, researchGenuiText } from "@/lib/researchGenui";
import { ResearchGenui } from "@/app/components/ResearchGenui";
import { AssistantForkButton } from "@/app/components/AssistantForkButton";
import { AssistantWikiIngestButton } from "@/app/components/AssistantWikiIngestButton";
import { ChatBubbleMotion } from "./ChatBubble";
import { BotReply } from "./bot/BotReply";
import type { BotTaskReply } from "@/lib/botTaskReplies";
import { BotTrace } from "@/app/components/bot/BotTrace";
import { BotBubbleRef } from "@/app/components/bot/useBotBubbleMotion";
import { TaskActivityCard } from "@/app/components/bot/TaskActivityCard";
import { TASK_ACTIVITY_PREFIX } from "@/lib/taskActivity";
import { dispatchFooter, type TaskDispatch } from "@/lib/taskDispatch";
import { TaskLink } from "./tasks/TaskLink";
import { SubAgentCallGroup } from "@/app/components/SubAgentCallCard";
import { ConversationSpeaker } from "@/app/components/ConversationSpeaker";
import type {
  CodexSubAgentProgressEvent,
  CodexSubAgentRun,
} from "@/lib/codexAssistantMessages";
import { toast } from "sonner";
import {
  CardMonoBlock,
  TraceGroupShell,
  TraceStepRow,
  compact,
  formatElapsedDuration,
  type CardStatus,
} from "@/components/trace/TraceCard";
import { DiffStatPills, TraceDiffViewer } from "@/components/trace/TraceDiffViewer";
import { extractFileChanges, summarizeDiffFiles, type ParsedDiffFile } from "@/lib/traceDiff";
import {
  extractPidAndLogFromOutput,
  isBackgroundShellCommand,
  isDetachedShellCommand,
  openBackgroundCommandFloat,
} from "@/lib/backgroundCommands";
import {
  resolveWorkspaceImage,
  workspaceImageFileName,
} from "@/lib/workspaceImage";
import {
  collectAssistantImagesInContainer,
  useChatFeedback,
} from "@/app/components/ChatFeedbackContext";

type JsonObject = Record<string, unknown>;

type CodexThreadRenderContextValue = {
  threadId: string | null;
  botView?: boolean;
  mentionNames?: ReadonlySet<string>;
  onMention?: (name: string) => void;
  onSolarQuestion?: (question: string, solar: SolarReference) => void;
  onEditUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  onWithdrawUserMessage?: (messageId: string, text: string) => Promise<void> | void;
  onForkAssistantMessage?: (messageId: string) => Promise<boolean | void> | boolean | void;
  onRegenerateAssistantMessage?: (messageId: string) => Promise<boolean | void> | boolean | void;
  getRegenerationBlockReason?: (messageId: string) => string | null;
  messageActionsDisabled?: boolean;
  getMessageBranches?: (messageId: string) => { branch: string; branchOptions: string[] } | undefined;
  onSelectBranch?: (branchId: string) => Promise<unknown>;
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
  const { threadId, onSolarQuestion } = useContext(CodexThreadRenderContext);
  const selection = splitResearchMessage(text);
  const { body: prompt, names } = selection
    ? { body: selection.text, names: selection.files.map(file => file.name) }
    : splitMessageFiles(text);
  // Removing a leading quote can make a later example look like a command.
  const isSwarmTask = parseSwarmCommand(prompt) === "task";
  const feedback = splitFeedbackQuotes(prompt);
  const body = feedback?.body ?? prompt;
  const command = isSwarmTask && swarmCommandPrefix.exec(body.trimStart())?.[0];
  const start = command ? body.indexOf(command) : 0;
  return (
    <>
      {selection?.solar && <SolarDataReference solar={selection.solar} threadId={threadId} onQuestion={onSolarQuestion} />}
      <ObjectMentions items={selection?.mentions} className="mb-2" />
      {selection?.paper && <div className="mb-2"><PaperReferenceCard paper={selection.paper} /></div>}
      {feedback?.quotes.map((quote, index) => (
        <blockquote
          key={index}
          className="mb-2 flex items-start gap-2 rounded-lg bg-foreground/5 px-2.5 py-1.5 text-xs leading-5 text-foreground/80 last:mb-0"
        >
          <Quote className="mt-0.5 size-3.5 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{quote}</span>
        </blockquote>
      ))}
      {names.length > 0 && (
        <ul aria-label="已发送附件" className="mb-2 flex flex-wrap gap-1.5 pl-0 last:mb-0">
          {names.map((name, index) => (
            <li className="mb-0 flex min-w-0 max-w-full" key={index}>
              <ChatAttachment name={name} />
            </li>
          ))}
        </ul>
      )}
      {body && (
        <p className="whitespace-pre-wrap break-words text-sm leading-6">
          {command ? (
            <>
              {body.slice(0, start)}
              <span
                data-jw-user-command
                className="rounded-[5px] bg-blue-500/20 px-0.5 py-px ring-1 ring-blue-500/50 dark:bg-blue-500/40 dark:ring-blue-300/70 [.bot-message_&]:bg-black/25 [.bot-message_&]:ring-white/70"
              >
                {command}
              </span>
              {body.slice(start + command.length)}
            </>
          ) : body}
        </p>
      )}
    </>
  );
}

function AssistantTextPart({ text, status }: { text: string; status?: TextMessagePartProps["status"] }) {
  const { threadId, onSolarQuestion } = useContext(CodexThreadRenderContext);
  const aui = useAui();
  const send = useGenuiAction();
  // A chart in an older answer refers to that turn's snapshot, not the last
  // attachment in the thread. Skip intermediate trace and progress messages.
  const followUp = (question: string) => {
    if (parseSwarmCommand(question)) return send?.(question);
    const { messages } = aui.thread().getState();
    for (let i = aui.message().getState().index - 1; i >= 0; i--) {
      if (messages[i].metadata.custom.jwKind === "task-dispatch") break;
      if (messages[i].role !== "user") continue;
      const selection = splitSolarMessage(userText(messages[i]));
      if (selection && onSolarQuestion) return onSolarQuestion(question, selection.solar);
      break;
    }
    send?.(question);
  };
  return (
    <div data-jw-assistant-selectable="true">
      <GenuiProvider onAction={followUp}>
        <MarkdownContent
          content={text}
          isStreaming={status?.type === "running"}
          className="prose-sm max-w-none text-[15px] leading-[1.78] tracking-[0.005em]"
          genuiSessionId={threadId ?? undefined}
        />
      </GenuiProvider>
    </div>
  );
}

function TraceTextPart({ text }: TextMessagePartProps) {
  const { threadId } = useContext(CodexThreadRenderContext);
  const botTrace = useAuiState(state => Boolean(state.message.metadata.custom.botStatus));
  const [open, setOpen] = useState(false);
  const normalized = text.replace(/\s+/g, " ").trim();
  // The streaming placeholder isn't an update. Let even short entries open
  // in the narrower Bot record dialog, where the preview may be truncated.
  if (botTrace && !normalized) return null;
  const foldable = botTrace || normalized.length > 140 || text.includes("\n");

  return (
    <TraceStepRow
      icon={MessageSquareText}
      name={
        <span className="font-sans text-foreground">
          Agent 更新
        </span>
      }
      summary={open ? null : compact(normalized, 140)}
      status="complete"
      open={open}
      onToggle={() => setOpen((value) => !value)}
      expandable={foldable}
    >
      <MarkdownContent
        content={text}
        className="prose-sm max-w-none text-xs leading-5 text-foreground [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:my-2 [&_ol]:my-2"
        genuiSessionId={threadId ?? undefined}
      />
    </TraceStepRow>
  );
}

function CodexImageVisual({ image, filename }: { image: string; filename?: string }) {
  const { threadId } = useContext(CodexThreadRenderContext);
  const feedback = useChatFeedback();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [image, threadId]);
  const resolved = resolveWorkspaceImage(image, threadId ?? undefined);
  const label = filename || workspaceImageFileName(image) || "图片";
  if (!resolved || failed) {
    return (
      <div className="my-3 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        图片无法加载：{label}
      </div>
    );
  }
  const workspacePath = resolved.workspacePath;
  const openImage = () => {
    if (feedback) {
      const container =
        imgRef.current?.closest<HTMLElement>("[data-jw-chat-scroll-root]") ??
        imgRef.current?.ownerDocument?.body ??
        null;
      const gallery = collectAssistantImagesInContainer(container);
      feedback.openLightbox(
        {
          src: resolved.src,
          alt: label,
          workspacePath,
          external: resolved.external,
        },
        gallery
      );
      return;
    }
    if (workspacePath) {
      dispatchFileLink({
        kind: "workspace",
        display: workspacePath,
        path: workspacePath,
      });
    }
  };
  const interactive = Boolean(feedback || workspacePath);
  return (
    <figure className="my-3 overflow-hidden rounded-lg border border-border bg-muted/30">
      <img
        ref={imgRef}
        src={resolved.src}
        alt={label}
        loading="lazy"
        data-jw-lightbox-src={resolved.src}
        data-jw-lightbox-workspace-path={workspacePath ?? ""}
        data-jw-lightbox-external={resolved.external ? "1" : "0"}
        onError={() => setFailed(true)}
        onClick={interactive ? openImage : undefined}
        onKeyDown={(event) => {
          if (!interactive) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openImage();
          }
        }}
        tabIndex={interactive ? 0 : undefined}
        role={interactive ? "button" : undefined}
        title={
          feedback
            ? `点击放大查看或批注${workspacePath ? ` (${workspacePath})` : ""}`
            : workspacePath
              ? `打开 ${workspacePath}`
              : label
        }
        className={cn(
          "mx-auto h-auto max-h-[420px] max-w-full object-contain",
          interactive &&
            "cursor-zoom-in transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        )}
      />
      <figcaption className="flex items-center gap-2 border-t border-border/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" title={image}>
          {label}
        </span>
        {workspacePath && <span className="shrink-0">工作区图片</span>}
      </figcaption>
    </figure>
  );
}

function CodexImagePart({ image, filename }: ImageMessagePartProps) {
  return <CodexImageVisual image={image} filename={filename} />;
}

function CodexImageDataPart({ data }: DataMessagePartProps) {
  if (!isObject(data) || typeof data.path !== "string") return null;
  const filename = typeof data.filename === "string" ? data.filename : undefined;
  return <CodexImageVisual image={data.path} filename={filename} />;
}

function ReasoningPart({ text, unstable_redacted }: ReasoningMessagePartProps) {
  const [open, setOpen] = useState(false);
  const normalized = text.replace(/\s+/g, " ").trim();
  const expandable = !unstable_redacted && normalized.length > 0;

  return (
    <TraceStepRow
      icon={Brain}
      name={
        <span className="font-sans text-foreground">
          思考过程
        </span>
      }
      summary={open ? null : unstable_redacted ? "模型未暴露可显示的推理内容" : compact(normalized, 130)}
      status="complete"
      open={open}
      onToggle={() => setOpen((value) => !value)}
      expandable={expandable}
    >
      <div className="max-h-72 overflow-y-auto text-[12.5px] leading-relaxed text-foreground">
        <p className="whitespace-pre-wrap break-words italic">{text}</p>
      </div>
    </TraceStepRow>
  );
}


function firstLine(value: string, length = 120): string {
  const first = value
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) || "";
  return compact(first.replace(/\s+/g, " "), length);
}

function formatDuration(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  if (value < 1000) return `${Math.round(value)}ms`;
  return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}s`;
}

function callArguments(props: ToolCallMessagePartProps): JsonObject {
  const artifact = isObject(props.artifact) ? props.artifact : {};
  if (isObject(artifact.arguments)) return artifact.arguments;
  return isObject(props.args) ? props.args : {};
}

function payloadIndicatesError(payload: unknown): boolean {
  if (!isObject(payload)) return false;
  if (typeof payload.error === "string" && payload.error.trim()) return true;
  const status = typeof payload.status === "string" ? payload.status.toLowerCase() : "";
  return status === "error" || status === "failed";
}

function humanizeIdentifier(value: string): string {
  const cleaned = value
    .replace(/^jw_/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (!cleaned) return "工具调用";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

const MCP_TOOL_LABELS: Record<string, string> = {
  list_mcp_resources: "列出 MCP 资源",
  list_mcp_resource_templates: "列出 MCP 资源模板",
  jw_data_sources_list: "查看已配置数据源",
  jw_flare_replay: "复算耀斑预警",
  jw_subagent_spec: "读取子 Agent 配置",
  jw_specialist_tool_call: "调用专业工具",
  jw_memory_record: "记录长期记忆",
  jw_memory_search: "搜索长期记忆",
  jw_research_release_prepare: "准备研究发布",
  jw_research_release_get_accepted: "读取已接受研究结果",
};

const SPECIALIST_TOOL_LABELS: Record<string, string> = {
  sci_data_discover: "检索科学数据",
  sci_data_acquire: "获取科学数据",
  sci_data_acquire_only: "下载科学数据",
  sci_data_normalize: "整理科学数据",
  sci_data_quality_check: "检查数据质量",
  solar_research_analysis: "分析太阳数据",
};

function shellDisplayCommand(command: string, length = 96): string {
  let first = command.trim().split("\n")[0] || "";
  first = first.replace(/^\/bin\/(?:zsh|bash)\s+-lc\s+/, "").trim();
  if (
    (first.startsWith("'") && first.endsWith("'")) ||
    (first.startsWith('"') && first.endsWith('"'))
  ) {
    first = first.slice(1, -1);
  }
  return compact(first, length);
}

function pathTail(path: string): string {
  return path.split("/").filter(Boolean).at(-1) || path;
}

function summarizePayload(payload: unknown): string | null {
  if (typeof payload === "string") return firstLine(payload, 130);
  if (!isObject(payload)) return null;
  if (typeof payload.error === "string" && payload.error.trim()) {
    return `错误：${firstLine(payload.error, 130)}`;
  }
  if (typeof payload.summary === "string" && payload.summary.trim()) {
    return firstLine(payload.summary, 130);
  }
  if (typeof payload.description === "string" && payload.description.trim()) {
    return firstLine(payload.description, 130);
  }
  if (Array.isArray(payload.hits)) return `找到 ${payload.hits.length} 条记忆`;
  if (Array.isArray(payload.sources)) return `返回 ${payload.sources.length} 个数据源`;
  if (Array.isArray(payload.results)) return `返回 ${payload.results.length} 条结果`;
  if (typeof payload.count === "number") return `返回 ${payload.count} 条结果`;
  if (typeof payload.status === "string" && payload.status && payload.status !== "ok") {
    return `状态：${payload.status}`;
  }
  if (typeof payload.result === "string" && payload.result.trim()) {
    return firstLine(payload.result, 130);
  }
  return null;
}

function toolFailed(props: ToolCallMessagePart): boolean {
  if (props.isError === true) return true;
  const result = isObject(props.result) ? props.result : {};
  if (props.toolName === "commandExecution" && typeof result.exitCode === "number" && result.exitCode !== 0) {
    return true;
  }
  const artifact = isObject(props.artifact) ? props.artifact : {};
  if (props.toolName === "mcpToolCall") {
    return payloadIndicatesError(mcpResultPayload(artifact));
  }
  return false;
}

function fileChangesForPart(props: ToolCallMessagePartProps): ParsedDiffFile[] {
  if (props.toolName !== "fileChange") return [];
  const result = isObject(props.result) ? props.result : {};
  const artifact = isObject(props.artifact) ? props.artifact : {};
  if (Array.isArray(result.changes)) return extractFileChanges(result.changes);
  if (Array.isArray(artifact.changes)) return extractFileChanges(artifact.changes);
  return [];
}

function fileChangeLabelPath(path: string): string {
  const cleaned = path.replace(/\\/g, "/");
  return cleaned.split("/").filter(Boolean).at(-1) || cleaned;
}

function toolMeta(props: ToolCallMessagePartProps): string | null {
  const artifact = isObject(props.artifact) ? props.artifact : {};
  const args = callArguments(props);
  if (props.toolName === "commandExecution") {
    return typeof args.command === "string" && args.command.trim()
      ? shellDisplayCommand(args.command, 110)
      : null;
  }
  if (props.toolName === "webSearch") {
    return typeof args.query === "string" && args.query.trim() ? compact(args.query, 100) : null;
  }
  if (props.toolName === "fileChange") {
    const files = fileChangesForPart(props);
    if (files.length === 1) return files[0].path;
    if (files.length > 1) return `${fileChangeLabelPath(files[0].path)} 等 ${files.length} 个文件`;
    return typeof args.files === "number" ? `${args.files} 个文件` : null;
  }
  if (props.toolName === "mcpToolCall") {
    const tool = typeof artifact.tool === "string" ? artifact.tool : "";
    const server = typeof artifact.server === "string" ? artifact.server : "";
    if (tool === "jw_specialist_tool_call") {
      const agent = typeof args.agent === "string" ? args.agent : "";
      const inner = typeof args.tool_name === "string" ? args.tool_name : "";
      return [agent, inner].filter(Boolean).join(" · ") || [server, tool].filter(Boolean).join(" · ") || null;
    }
    return [server, tool].filter(Boolean).join(" · ") || null;
  }
  if (props.toolName === "jwSubagent") {
    const agent = typeof args.agent === "string" && args.agent.trim() ? args.agent : "subagent";
    return `子 Agent · ${agent}`;
  }
  if (props.toolName === "collabAgentToolCall") {
    return typeof artifact.tool === "string" ? artifact.tool : null;
  }
  return null;
}

function toolSummary(props: ToolCallMessagePartProps, running: boolean): string | null {
  const artifact = isObject(props.artifact) ? props.artifact : {};
  const args = callArguments(props);
  const result = isObject(props.result) ? props.result : {};

  if (props.toolName === "commandExecution") {
    if (running) {
      return typeof args.cwd === "string" && args.cwd.trim()
        ? `工作目录 ${pathTail(args.cwd)}`
        : "命令正在执行";
    }
    if (typeof result.output === "string" && result.output.trim()) return firstLine(result.output, 130);
    if (typeof result.exitCode === "number" && result.exitCode !== 0) return `退出码 ${result.exitCode}`;
    return "命令已完成";
  }

  if (props.toolName === "mcpToolCall") {
    const payload = mcpResultPayload(artifact);
    const payloadSummary = summarizePayload(payload);
    if (payloadSummary) return payloadSummary;
    if (typeof args.query === "string" && args.query.trim()) return `查询：${compact(args.query, 110)}`;
    if (typeof args.agent === "string" && typeof args.tool_name === "string") {
      const innerArgs = isObject(args.arguments) ? args.arguments : {};
      const requestJson = typeof innerArgs.request_json === "string" ? parseJsonText(innerArgs.request_json) : undefined;
      if (isObject(requestJson) && typeof requestJson.research_goal === "string") {
        return firstLine(requestJson.research_goal, 130);
      }
      if (Array.isArray(innerArgs.queries) && typeof innerArgs.queries[0] === "string") {
        return `查询：${compact(innerArgs.queries[0], 110)}`;
      }
      return `通过 ${expertDisplayName(args.agent)} 调用 ${args.tool_name}`;
    }
    return running ? "等待工具返回" : null;
  }

  if (props.toolName === "webSearch") {
    if (Array.isArray(result.results)) return `找到 ${result.results.length} 条搜索结果`;
    return running ? "正在搜索网络" : null;
  }
  if (props.toolName === "fileChange") {
    return typeof args.files === "number" ? `变更 ${args.files} 个文件` : null;
  }
  if (props.toolName === "plan") {
    if (Array.isArray(result.steps)) return `包含 ${result.steps.length} 个计划步骤`;
    if (typeof result.text === "string") return firstLine(result.text, 130);
  }
  if (props.toolName === "contextCompaction") return "压缩较早上下文，释放上下文窗口";
  if (typeof result.error === "string" && result.error.trim()) return `错误：${firstLine(result.error, 130)}`;
  if (typeof result.output === "string" && result.output.trim()) return firstLine(result.output, 130);
  return running ? "正在执行" : null;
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
  const artifact = isObject(props.artifact) ? props.artifact : {};
  const args = callArguments(props);
  if (props.toolName === "commandExecution") {
    const cmd = typeof args.command === "string" ? args.command : "";
    return isBackgroundShellCommand(cmd) ? "后台运行命令" : "运行命令";
  }
  if (props.toolName === "fileChange") {
    const files = fileChangesForPart(props);
    if (files.length === 1) {
      if (files[0].status === "A") return "新增文件";
      if (files[0].status === "D") return "删除文件";
      if (files[0].status === "R") return "移动文件";
      return "修改文件";
    }
    const count = files.length || (typeof args.files === "number" ? args.files : undefined);
    return count ? `修改 ${count} 个文件` : "修改文件";
  }
  if (props.toolName === "plan") return "更新执行计划";
  if (props.toolName === "webSearch") return "搜索网络";
  if (props.toolName === "contextCompaction") return "压缩上下文";
  if (props.toolName === "jwSubagent") {
    const agent = typeof args.agent === "string" && args.agent.trim() ? args.agent : "subagent";
    return `子 Agent · ${agent}`;
  }
  if (props.toolName === "collabAgentToolCall") {
    const tool = typeof artifact.tool === "string" ? artifact.tool : "";
    if (tool === "spawn_agent" || tool === "spawnAgent") return "启动子 Agent";
    if (tool === "wait") return "等待子 Agent";
    if (tool === "send_input") return "向子 Agent 发送输入";
    return tool ? humanizeIdentifier(tool) : "子 Agent 协作";
  }
  if (props.toolName === "mcpToolCall") {
    const tool = typeof artifact.tool === "string" ? artifact.tool : "";
    if (tool === "jw_specialist_tool_call") {
      const agent = typeof args.agent === "string" ? args.agent : "";
      const inner = typeof args.tool_name === "string" ? args.tool_name : "";
      const innerLabel = inner ? SPECIALIST_TOOL_LABELS[inner] || humanizeIdentifier(inner) : "调用专业工具";
      return agent ? `${agent} · ${innerLabel}` : innerLabel;
    }
    if (tool === "jw_subagent_spec") {
      const agent = typeof args.agent === "string" ? args.agent : "";
      return agent ? `读取 ${agent} 配置` : "读取子 Agent 配置";
    }
    if (tool) return MCP_TOOL_LABELS[tool] || humanizeIdentifier(tool);
    return "MCP 工具调用";
  }
  if (typeof artifact.type === "string" && artifact.type !== props.toolName) {
    return humanizeIdentifier(artifact.type);
  }
  return humanizeIdentifier(props.toolName);
}

function detailSections(props: ToolCallMessagePartProps): Array<{ title: string; content: string; mono?: boolean }> {
  const sections: Array<{ title: string; content: string; mono?: boolean }> = [];
  const artifact = isObject(props.artifact) ? props.artifact : {};
  const args = callArguments(props);
  const result = isObject(props.result) ? props.result : {};

  if (props.toolName === "mcpToolCall") {
    const payload = mcpResultPayload(artifact);
    const failedPayload = payloadIndicatesError(payload);
    if (payload !== undefined) {
      sections.push({
        title: failedPayload ? "错误" : "结果",
        content: stringifyDetail(payload),
        mono: true,
      });
    } else {
      if (typeof result.error === "string" && result.error.trim()) {
        sections.push({ title: "错误", content: result.error, mono: true });
      }
      if (result.result !== undefined) {
        sections.push({ title: "结果", content: stringifyDetail(result.result), mono: true });
      }
    }
    if (Object.keys(args).length > 0) {
      sections.push({ title: "输入", content: stringifyDetail(args), mono: true });
    }
    return sections;
  }
  const displayedArgKeys =
    props.toolName === "commandExecution"
      ? new Set(["command", "cwd"])
      : props.toolName === "fileChange"
        ? new Set(["files"])
        : props.toolName === "webSearch"
          ? new Set(["query"])
          : new Set<string>();
  const inputArgs = Object.fromEntries(
    Object.entries(args).filter(([key]) => !displayedArgKeys.has(key))
  );
  if (Object.keys(inputArgs).length > 0) {
    sections.push({ title: "输入", content: stringifyDetail(inputArgs), mono: true });
  }
  if (typeof args.command === "string" && args.command.trim()) {
    sections.push({ title: "命令", content: args.command, mono: true });
  }
  if (typeof args.cwd === "string" && args.cwd.trim()) {
    sections.push({ title: "工作目录", content: args.cwd, mono: true });
  }
  if (typeof result.output === "string" && result.output.trim()) {
    sections.push({ title: "输出", content: result.output, mono: true });
  }
  if (Array.isArray(result.changes) && props.toolName !== "fileChange") {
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
  const failed = toolFailed(props);
  const [open, setOpen] = useState(running || failed);
  useEffect(() => {
    if (running || failed) {
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [running, failed]);
  const artifact = isObject(props.artifact) ? props.artifact : {};
  const args = callArguments(props);
  const result = isObject(props.result) ? props.result : {};
  const Icon = toolIcon(props.toolName);
  const diffFiles = fileChangesForPart(props);
  const diffStats = diffFiles.length > 0 ? summarizeDiffFiles(diffFiles) : null;
  const commandText =
    props.toolName === "commandExecution" && typeof args.command === "string"
      ? args.command
      : "";
  const isBgCommand =
    props.toolName === "commandExecution" && isBackgroundShellCommand(commandText);
  const isDetachedBg =
    props.toolName === "commandExecution" && isDetachedShellCommand(commandText);
  const bgActive = isBgCommand && !failed && (running || isDetachedBg);
  const bgMeta = isBgCommand
    ? extractPidAndLogFromOutput(
        commandText,
        typeof result.output === "string" ? result.output : ""
      )
    : {};
  const sections = detailSections(props).filter(
    (section) => !(diffFiles.length > 0 && section.title === "结果")
  );
  const status: CardStatus = failed ? "error" : running ? "running" : "complete";

  return (
    <TraceStepRow
      icon={Icon}
      name={toolTitle(props)}
      meta={toolMeta(props)}
      summary={diffFiles.length > 0 ? null : toolSummary(props, running)}
      badge={
        diffStats ? (
          <DiffStatPills
            additions={diffStats.additions}
            deletions={diffStats.deletions}
          />
        ) : isBgCommand ? (
          <button
            type="button"
            title="在浮窗中查看"
            onClick={(event) => {
              event.stopPropagation();
              openBackgroundCommandFloat({
                traceId: props.toolCallId,
                command: commandText,
                pid: bgMeta.pid,
              });
            }}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 transition-colors",
              bgActive
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/60 hover:bg-emerald-500/15 dark:text-emerald-300"
                : "border-border/70 bg-muted/60 text-muted-foreground hover:bg-muted"
            )}
          >
            {bgActive && (
              <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
              </span>
            )}
            <span>{bgActive ? "后台运行中" : "后台命令"}</span>
            {bgActive && bgMeta.pid !== undefined && (
              <span className="font-mono text-[10px] opacity-80">PID {bgMeta.pid}</span>
            )}
          </button>
        ) : undefined
      }
      status={status}
      open={open}
      onToggle={() => setOpen((value) => !value)}
      expandable={sections.length > 0 || diffFiles.length > 0}
      duration={formatDuration(artifact.durationMs)}
    >
      <div className="space-y-2.5">
        {isBgCommand && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] px-2.5 py-2 text-[11.5px]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-medium text-emerald-800 dark:text-emerald-200">
                {bgActive ? "此命令已在后台独立运行" : "后台命令记录"}
              </span>
              {bgMeta.pid !== undefined && (
                <span className="rounded border border-emerald-500/25 bg-background/70 px-1.5 py-0.5 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-300">
                  PID {bgMeta.pid}
                </span>
              )}
              {bgMeta.logPath && (
                <span className="max-w-[220px] truncate rounded border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground" title={bgMeta.logPath}>
                  {bgMeta.logPath}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                openBackgroundCommandFloat({
                  traceId: props.toolCallId,
                  command: commandText,
                  pid: bgMeta.pid,
                })
              }
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/30 bg-background/80 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/10 dark:text-emerald-300"
            >
              <ExternalLink className="size-3" aria-hidden="true" />
              <span>在浮窗中打开</span>
            </button>
          </div>
        )}
        {diffFiles.length > 0 && <TraceDiffViewer files={diffFiles} />}
        {sections.map((section) =>
          section.mono ? (
            <CardMonoBlock
              key={section.title}
              label={section.title}
              value={section.content}
              tone={section.title === "错误" ? "error" : "default"}
            />
          ) : (
            <div key={section.title}>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {section.title}
              </div>
              <p className="text-[12.5px] leading-relaxed text-foreground whitespace-pre-wrap break-words">
                {section.content}
              </p>
            </div>
          )
        )}
      </div>
    </TraceStepRow>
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

function toolPartToSubAgentRun(part: ToolCallMessagePartProps): CodexSubAgentRun {
  const details = subagentDetails(part);
  const artifact = isObject(part.artifact) ? part.artifact : {};
  const args = isObject(part.args) ? part.args : {};
  const running = part.result === undefined || part.isPreliminary === true;
  const failed = part.isError === true;
  const status: CodexSubAgentRun["status"] = failed
    ? "failed"
    : running
      ? "running"
      : "completed";
  const progress: CodexSubAgentProgressEvent[] = details.progress.map((entry) => ({
    type: typeof entry.type === "string" ? entry.type : "child_item",
    name: typeof entry.name === "string" ? entry.name : "tool",
    input: typeof entry.input === "string" ? entry.input : undefined,
    output: typeof entry.output === "string" ? entry.output : undefined,
    threadId: typeof entry.threadId === "string" ? entry.threadId : undefined,
  }));
  return {
    id: part.toolCallId,
    jobId:
      typeof args.jobId === "string"
        ? args.jobId
        : typeof artifact.jobId === "string"
          ? artifact.jobId
          : part.toolCallId,
    agent: details.agent,
    task: details.task,
    workspace:
      typeof args.workspace === "string" && args.workspace
        ? args.workspace
        : undefined,
    status,
    state: details.state || status,
    native: artifact.native === true,
    turnId: typeof artifact.turnId === "string" ? artifact.turnId : undefined,
    startedAtMs:
      typeof artifact.startedAtMs === "number" ? artifact.startedAtMs : undefined,
    completedAtMs:
      typeof artifact.completedAtMs === "number"
        ? artifact.completedAtMs
        : undefined,
    progress,
    resultText: details.resultText,
    error: details.error,
    toolCount: details.toolCount,
  };
}

function SubagentToolPart(props: ToolCallMessagePartProps) {
  const running = props.result === undefined || props.isPreliminary === true;
  const failed = props.isError === true;
  const [open, setOpen] = useState(false);
  const details = subagentDetails(props);
  const status: CardStatus = failed ? "error" : running ? "running" : "complete";
  const summary = details.error
    ? `错误：${firstLine(details.error, 130)}`
    : details.task
      ? compact(details.task.replace(/\s+/g, " "), 130)
      : details.state || null;
  const meta = [
    details.agent,
    details.toolCount > 0 ? `${details.toolCount} 个工具` : "",
  ].filter(Boolean).join(" · ");

  return (
    <TraceStepRow
      icon={Bot}
      name={`子 Agent · ${expertDisplayName(details.agent)}`}
      meta={meta}
      summary={summary}
      status={status}
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
      <div className="space-y-3">
        {details.task && (
          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">任务</div>
            <p className="text-[12.5px] leading-relaxed text-foreground whitespace-pre-wrap break-words">{details.task}</p>
          </div>
        )}
        {details.progress.length > 0 && (
          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">执行过程</div>
            <div className="max-h-48 space-y-1 overflow-y-auto">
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
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-zinc-400" />
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-foreground">{label}</span>
                      {typeof detail === "string" && detail.trim() && (
                        <pre className="mt-0.5 whitespace-pre-wrap break-words font-mono text-foreground">{compact(detail, 500)}</pre>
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
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">结果</div>
            <MarkdownContent content={details.resultText} className="prose-sm max-w-none text-xs leading-5" />
          </div>
        )}
        {details.error && (
          <div>
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-red-500 dark:text-red-400">错误</div>
            <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-5 text-red-600/90 whitespace-pre-wrap break-words dark:text-red-400/90">{details.error}</pre>
          </div>
        )}
      </div>
    </TraceStepRow>
  );
}

function CodexAnyToolPart(props: ToolCallMessagePartProps) {
  if (props.toolName === "jwSubagent") return <SubagentToolPart {...props} />;
  return <CodexToolPart {...props} />;
}

function ToolGroup({ children }: PropsWithChildren<{ startIndex: number; endIndex: number }>) {
  return <div className="my-2 space-y-0.5">{children}</div>;
}

function ReasoningGroup({ children }: PropsWithChildren<{ startIndex: number; endIndex: number }>) {
  return <div className="my-2 space-y-0.5">{children}</div>;
}

function userText(message: ThreadMessage): string {
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

function MessageBranchSwitcher({ messageId, kind }: { messageId: string; kind: "消息" | "回答" }) {
  const { getMessageBranches, onSelectBranch, messageActionsDisabled } = useContext(CodexThreadRenderContext);
  const [switching, setSwitching] = useState(false);
  const busyRef = useRef(false);
  const metadata = getMessageBranches?.(messageId);
  const options = metadata?.branchOptions ?? [];
  const current = metadata ? options.indexOf(metadata.branch) : -1;
  if (options.length < 2 || current < 0 || !onSelectBranch) return null;
  const select = async (branchId: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSwitching(true);
    try {
      await onSelectBranch(branchId);
    } finally {
      busyRef.current = false;
      setSwitching(false);
    }
  };
  const disabled = switching || messageActionsDisabled;
  return (
    <div className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-label={`${kind}版本 ${current + 1} / ${options.length}`}>
      <button type="button" aria-label={`上一个${kind}版本`} disabled={disabled || current === 0} onClick={() => void select(options[current - 1])}
        className="rounded p-1 transition-colors hover:bg-accent disabled:opacity-40">
        <ChevronLeft className="size-3.5" aria-hidden="true" />
      </button>
      <span>{current + 1}/{options.length}</span>
      <button type="button" aria-label={`下一个${kind}版本`} disabled={disabled || current === options.length - 1} onClick={() => void select(options[current + 1])}
        className="rounded p-1 transition-colors hover:bg-accent disabled:opacity-40">
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function TaskActivityMessage({ text }: { text: string }) {
  return (
    <MessagePrimitive.Root className="mb-2 min-w-0">
      <TaskActivityCard text={text} />
    </MessagePrimitive.Root>
  );
}

function TaskDispatchMessage({ message }: { message: ThreadMessage }) {
  const task = message.metadata.custom.dispatch as TaskDispatch;
  return (
    <MessagePrimitive.Root className="task-dispatch mb-5 min-w-0">
      <ConversationSpeaker
        id={message.id}
        dispatch={<>派发任务 <TaskLink code={task.code} taskId={task.taskId}>{task.code}</TaskLink></>}
        actions={
          <ActionBarPrimitive.Root className="group-message-actions">
            <MessageBranchSwitcher messageId={message.id} kind="消息" />
            <ActionBarPrimitive.Copy copiedDuration={1600} aria-label="复制任务说明" className="data-[copied]:text-[var(--color-success)]">
              <Copy className="size-3.5" aria-hidden />复制
            </ActionBarPrimitive.Copy>
          </ActionBarPrimitive.Root>
        }
      >
        <h3 className="text-base font-semibold leading-snug">{task.title}</h3>
        {task.context && <div className="mt-1 text-[13px] leading-5 text-muted-foreground">{task.context}</div>}
        {task.inputs.length > 0 && (
          <ul aria-label="任务附件" className="mt-2 flex flex-wrap gap-1.5">
            {task.inputs.map((name, index) => (
              <li key={index} className="flex min-w-0 max-w-full"><ChatAttachment name={name} /></li>
            ))}
          </ul>
        )}
        {task.body && <MarkdownContent content={task.body} className="mt-3" />}
        <div className="mt-3 text-sm text-muted-foreground">{dispatchFooter}</div>
      </ConversationSpeaker>
    </MessagePrimitive.Root>
  );
}

function UserMessage({ message }: { message: ThreadMessage }) {
  const {
    threadId,
    onEditUserMessage,
    onWithdrawUserMessage,
    messageActionsDisabled,
  } = useContext(CodexThreadRenderContext);
  const text = userText(message);
  const selection = splitResearchMessage(text);
  const editable = selection?.text ?? text;
  const local = message.metadata.custom.jwKind;
  const enter = useContext(BotBubbleRef);
  const groupChat = Boolean(message.metadata.custom.groupChat);
  const bubbleRef = useContext(CodexThreadRenderContext).botView || groupChat ? enter : null;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(editable);
  const [editMentions, setEditMentions] = useState(selection?.mentions);
  const [editPaper, setEditPaper] = useState(selection?.paper);
  const [submitting, setSubmitting] = useState(false);

  const submitEdit = async () => {
    const next = draft.trim();
    if (!next || submitting || !onEditUserMessage) return;
    setSubmitting(true);
    try {
      await onEditUserMessage(message.id, selection ? formatResearchMessage(next, { ...selection, paper: editPaper, mentions: editMentions }) : next);
      setEditing(false);
    } catch {
      // The parent reports the transport/runtime error; keep the editor open so
      // the user does not lose the revised prompt.
    } finally {
      setSubmitting(false);
    }
  };

  if (local === "bot-wake") return null;
  if (text.startsWith(TASK_ACTIVITY_PREFIX)) return <TaskActivityMessage text={text} />;

  return (
    <MessagePrimitive.Root className={bubbleRef ? "bot-message flex justify-end" : "group mb-5 flex justify-end"}>
      <div className={bubbleRef ? "flex min-w-0 w-full flex-col items-end" : "min-w-0 max-w-[85%]"}>
        <div
          ref={bubbleRef}
          tabIndex={bubbleRef ? -1 : undefined}
          data-sending={bubbleRef && local === "sending" ? true : undefined}
          className={cn(
            "chat-user-message rounded-2xl rounded-br-md px-4 py-2.5 shadow-sm",
            groupChat && "group-outgoing",
            editing && "w-[min(36rem,72vw)] max-w-full"
          )}
        >
          {editing ? (
            <div>
              {selection?.solar && <SolarDataReference solar={selection.solar} threadId={threadId} />}
              <ObjectMentions items={editMentions} onChange={setEditMentions} className="mb-2" />
              {editPaper && <div className="mb-2"><PaperReferenceCard paper={editPaper} onRemove={() => setEditPaper(undefined)} /></div>}
              {selection?.paper && selection.files.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {selection.files.map(file => <ChatAttachment key={file.path} name={file.name} />)}
                </div>
              )}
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
                    setDraft(editable);
                    setEditing(false);
                  }
                }}
                aria-label="编辑消息"
                className="min-h-20 w-full resize-y rounded-md border border-white/20 bg-white/10 px-2.5 py-2 text-sm leading-6 text-[var(--color-user-message)] outline-none placeholder:text-white/60 focus:border-white/40"
              />
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(editable);
                    setEditing(false);
                  }}
                  disabled={submitting}
                  className="rounded-full px-2.5 py-1 text-xs text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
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
            <ArtifactReviewBubble messageId={message.id}>
              <MessagePrimitive.Parts components={{ Text: UserTextPart }} />
            </ArtifactReviewBubble>
          )}
        </div>
        {local === "sending" ? (
          <div role="status" className="mt-1 flex h-7 items-center justify-end px-2 text-xs text-muted-foreground">
            等待确认…
          </div>
        ) : !editing && local !== "failed" && (
          <ActionBarPrimitive.Root className={bubbleRef ? "bot-message-actions flex justify-end gap-1" : "mt-1 flex justify-end gap-1 opacity-75 transition-opacity focus-within:opacity-100 group-hover:opacity-100"}>
            <MessageBranchSwitcher messageId={message.id} kind="消息" />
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
                setDraft(editable);
                setEditPaper(selection?.paper);
                setEditMentions(selection?.mentions);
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

function extractAssistantText(message: ThreadMessage): string {
  return message.content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n\n")
    .trim();
}

function AssistantReplyActionBar({
  message,
  fullText,
}: {
  message: ThreadMessage;
  fullText: string;
}) {
  const {
    threadId,
    onForkAssistantMessage,
    onRegenerateAssistantMessage,
    getRegenerationBlockReason,
    messageActionsDisabled,
  } = useContext(CodexThreadRenderContext);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regenerateBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const regenerateReasonId = useId();
  const regenerateDisabledReason = messageActionsDisabled
    ? "当前对话仍在运行。"
    : message.id && getRegenerationBlockReason
      ? getRegenerationBlockReason(message.id)
      : "当前 Codex 回复不支持安全重放。";

  useEffect(
    () => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      };
    },
    []
  );

  const handleCopy = async () => {
    if (!fullText) return;
    if (!(await copyText(researchGenuiText(fullText)))) {
      toast.error("无法复制到剪贴板。");
      return;
    }
    if (!mountedRef.current) return;
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  const handleRegenerate = async () => {
    if (
      regenerateBusyRef.current ||
      !message.id ||
      !onRegenerateAssistantMessage
    ) {
      return;
    }
    regenerateBusyRef.current = true;
    setRegenerating(true);
    try {
      const switched = await onRegenerateAssistantMessage(message.id);
      toast.success(
        switched === false
          ? "会话已切换；本次重生成已停止并清理临时会话。"
          : "已从此回复重新生成并切换到新分支。"
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "重新生成回复失败。"
      );
    } finally {
      regenerateBusyRef.current = false;
      if (mountedRef.current) setRegenerating(false);
    }
  };

  return (
    <div className={cn("flex items-center gap-1", message.metadata.custom.jwKind === "bot-answer" ? "bot-message-actions" : "mt-1")}>
      <MessageBranchSwitcher messageId={message.id} kind="回答" />
      <button
        type="button"
        onClick={() => void handleCopy()}
        aria-label={copied ? "已复制" : "复制消息"}
        title={copied ? "已复制" : "复制消息"}
        className="inline-flex items-center rounded p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copied ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Copy className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        onClick={() => void handleRegenerate()}
        disabled={
          regenerating ||
          !onRegenerateAssistantMessage ||
          Boolean(regenerateDisabledReason)
        }
        aria-label={regenerating ? "正在重新生成回复" : "重新生成回答"}
        aria-describedby={
          regenerateDisabledReason ? regenerateReasonId : undefined
        }
        title={
          regenerateDisabledReason ?? "重新生成回答"
        }
        className="inline-flex items-center rounded p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
      >
        {regenerating ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      {regenerateDisabledReason && (
        <span id={regenerateReasonId} className="sr-only">
          {regenerateDisabledReason}
        </span>
      )}
      <AssistantWikiIngestButton
        threadId={threadId}
        messageId={message.id!}
        text={fullText}
      />
      <AssistantForkButton
        messageId={message.id!}
        onFork={onForkAssistantMessage}
        disabled={messageActionsDisabled || !threadId}
        disabledReason={
          threadId ? "当前对话仍在运行。" : "会话尚未就绪。"
        }
      />
    </div>
  );
}

function AssistantMessage({ message }: { message: ThreadMessage }) {
  const { threadId } = useContext(CodexThreadRenderContext);
  const fullText = extractAssistantText(message);
  const isStreaming = message.status?.type === "running";
  const kind = message.metadata.custom.jwKind;
  const isBotReply = kind === "bot-answer" && Boolean(fullText);
  const showActions =
    Boolean(fullText) && !isStreaming && kind !== "codex-update" && Boolean(message.id);
  const parts = (
    <MessagePrimitive.Parts
      components={{
        Text: AssistantTextPart,
        Image: CodexImagePart,
        data: { by_name: { "jw-image": CodexImageDataPart } },
        Reasoning: ReasoningPart,
        ToolGroup,
        ReasoningGroup,
        tools: { Fallback: CodexAnyToolPart },
      }}
    />
  );

  const links = showActions && <ArtifactLinks anchor={message.id} />;
  const actions = showActions && message.id && (
    <AssistantReplyActionBar
      key={`codex-actions:${threadId ?? "new"}:${message.id}`}
      message={message}
      fullText={fullText}
    />
  );
  if (message.metadata.custom.groupChat && fullText) {
    return (
      <MessagePrimitive.Root className="mb-5 min-w-0">
        <ConversationSpeaker id={message.id} actions={actions}>{parts}{links}</ConversationSpeaker>
      </MessagePrimitive.Root>
    );
  }
  return (
    <MessagePrimitive.Root className={isBotReply ? "bot-message flex justify-start" : "mb-6 flex justify-start"}>
      <div className="min-w-0 w-full flex-1 text-foreground">
        {isBotReply ? (
          <BotReply
            id={message.id}
            reply={message.metadata.custom.botTaskReply as BotTaskReply | undefined}
            text={fullText}
            streaming={isStreaming}
          >
            {parts}
            {links}
          </BotReply>
        ) : <>{parts}{links}</>}
        {actions}
      </div>
    </MessagePrimitive.Root>
  );
}

function messageHasVisibleText(message: ThreadMessage): boolean {
  return message.content.some(
    (part) => part.type === "text" && part.text.trim().length > 0
  );
}

function runningTraceTool(message: ThreadMessage) {
  for (let index = message.content.length - 1; index >= 0; index -= 1) {
    const part = message.content[index];
    if (
      part.type === "tool-call" &&
      (part.isPreliminary === true || part.result === undefined)
    ) {
      return part;
    }
  }
  return null;
}

function traceDurationMs(message: ThreadMessage): number | null {
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = 0;
  let sumDuration = 0;
  for (const part of message.content) {
    if (part.type !== "tool-call") continue;
    const artifact = isObject(part.artifact) ? part.artifact : null;
    if (!artifact) continue;
    if (typeof artifact.durationMs === "number" && Number.isFinite(artifact.durationMs) && artifact.durationMs > 0) {
      sumDuration += artifact.durationMs;
    }
    if (typeof artifact.startedAtMs === "number" && Number.isFinite(artifact.startedAtMs) && artifact.startedAtMs > 0) {
      minStart = Math.min(minStart, artifact.startedAtMs);
    }
    if (typeof artifact.completedAtMs === "number" && Number.isFinite(artifact.completedAtMs) && artifact.completedAtMs > 0) {
      maxEnd = Math.max(maxEnd, artifact.completedAtMs);
    }
  }
  if (Number.isFinite(minStart) && maxEnd > minStart) {
    return maxEnd - minStart;
  }
  return sumDuration > 0 ? sumDuration : null;
}

function ExpertMessages({ message }: { message: ThreadMessage }) {
  const { threadId, mentionNames, onMention } = useContext(CodexThreadRenderContext);
  const runs = message.content
    .filter(part => part.type === "tool-call" && part.toolName === "jwSubagent")
    .map(part => toolPartToSubAgentRun(part as ToolCallMessagePartProps));
  return (
    <MessagePrimitive.Root className="mb-5 min-w-0">
      <SubAgentCallGroup runs={runs} threadId={threadId} mentionNames={mentionNames} onMention={onMention} />
    </MessagePrimitive.Root>
  );
}

function TraceMessage({ message }: { message: ThreadMessage }) {
  const isRunning = useAuiState((state) => state.thread.isRunning);
  const latestActiveTraceId = useAuiState((state) => {
    if (!state.thread.isRunning) return null;
    const messages = state.thread.messages;
    let latestUserIndex = -1;
    for (let index = 0; index < messages.length; index += 1) {
      if (messages[index].role === "user") latestUserIndex = index;
    }
    for (let index = messages.length - 1; index > latestUserIndex; index -= 1) {
      const candidate = messages[index];
      if (candidate.metadata?.custom?.jwKind === "codex-experts") return null;
      if (candidate.metadata?.custom?.jwKind === "codex-trace") {
        return candidate.id ?? null;
      }
    }
    return null;
  });
  const hasFollowingAnswer = useAuiState((state) => {
    const threadMessages = state.thread.messages;
    const index = threadMessages.findIndex(
      (candidate) => candidate.id === message.id
    );
    if (index < 0) return false;
    for (let next = index + 1; next < threadMessages.length; next += 1) {
      const candidate = threadMessages[next];
      if (candidate.role === "user") break;
      // Transient mid-turn updates ("codex-update") are not answers: they must
      // not settle the trace mid-turn or mark failed steps as recovered. Only
      // the real final answer (or the run ending) folds the trace.
      if (candidate.metadata?.custom?.jwKind === "codex-update") continue;
      if (candidate.role === "assistant" && messageHasVisibleText(candidate)) {
        return true;
      }
    }
    return false;
  });
  const settled = hasFollowingAnswer || !isRunning;
  // Only the newest trace of a live turn is running; a superseded segment is
  // already finished work even though the turn itself continues, so it must not
  // claim to be executing a tool.
  const active = !settled && latestActiveTraceId === message.id;
  const groupChat = Boolean(message.metadata.custom.groupChat);
  const [open, setOpen] = useState(active && !groupChat);
  const wasActiveRef = useRef(active);
  const userTouchedRef = useRef(false);

  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active;
    if (userTouchedRef.current) return;
    if (groupChat || wasActive !== active) setOpen(active && !groupChat);
  }, [active, groupChat]);

  const toolParts = message.content.filter((part) => part.type === "tool-call");
  const subAgentRuns = toolParts
    .filter((part) => part.toolName === "jwSubagent")
    .map((part) => toolPartToSubAgentRun(part as ToolCallMessagePartProps));
  const parts = (
    <MessagePrimitive.Parts
      components={{
        Text: TraceTextPart,
        Image: CodexImagePart,
        data: { by_name: { "jw-image": CodexImageDataPart } },
        Reasoning: ReasoningPart,
        tools: { Fallback: CodexAnyToolPart },
      }}
    />
  );
  const subAgents = subAgentRuns.length > 0 && <SubAgentCallGroup runs={subAgentRuns} />;
  const { botStatus } = message.metadata.custom;
  if (typeof botStatus === "string") {
    return (
      <BotTrace message={message} status={botStatus} hasAnswer={hasFollowingAnswer} isFailed={toolFailed} Text={AssistantTextPart}>
        {parts}
        {subAgents}
      </BotTrace>
    );
  }
  const runningTool = runningTraceTool(message);
  const latestTool = runningTool ?? toolParts[toolParts.length - 1];
  const latestLabel = latestTool
    ? toolTitle(latestTool as ToolCallMessagePartProps)
    : "推理";
  const lastToolLabel = toolParts.length
    ? toolTitle(toolParts[toolParts.length - 1] as ToolCallMessagePartProps)
    : null;
  const hasError = toolParts.some(toolFailed);
  const recoveredError = hasError && hasFollowingAnswer;
  const stepCount = message.content.length;
  const elapsedLabel = formatElapsedDuration(traceDurationMs(message));
  const showAsFallback = settled && !hasFollowingAnswer;
  const savedAnnotations = (open || showAsFallback) && replayResearchAnnotations(toolParts).map((replay) => (
    <div key={replay.receipt} className="mt-3" data-jw-assistant-selectable="true">
      <ResearchGenui replay={replay} />
    </div>
  ));
  const subheading = active
    ? runningTool
      ? `正在执行 ${latestLabel}`
      : "正在整理结果"
    : hasError
      ? recoveredError
        ? "包含已恢复的失败步骤，点击展开查看"
        : "包含失败步骤，点击展开查看"
      : "点击展开查看工具与推理细节";

  return (
    <MessagePrimitive.Root className={cn("mb-4 flex justify-start", groupChat && "ml-10 sm:ml-12")}>
      <div className="chat-trace min-w-0 max-w-full flex-1 text-foreground">
        <TraceGroupShell
          open={open}
          active={active}
          onToggle={() => {
            userTouchedRef.current = true;
            setOpen((value) => !value);
          }}
          header={
            <>
              {active && (
                <Loader2
                  className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                  aria-label="进行中"
                />
              )}
              <span className="min-w-0 truncate">
                {active
                  ? `执行轨迹 · ${stepCount} 步 · ${runningTool ? `正在执行 ${latestLabel}` : "正在整理结果"}`
                  : [
                      `执行轨迹 · ${stepCount} 步`,
                      lastToolLabel ? `已完成 ${lastToolLabel}` : null,
                      elapsedLabel ? `用时 ${elapsedLabel}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
              </span>
              {subAgentRuns.length > 0 && (
                <span className="shrink-0 text-[11.5px] leading-4 text-muted-foreground/80">
                  · {subAgentRuns.length} 个子 Agent
                </span>
              )}
              {hasError && settled && (
                <span
                  className={cn(
                    "shrink-0 text-[11px] leading-4",
                    recoveredError
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-red-500 dark:text-red-400"
                  )}
                >
                  · {recoveredError ? "已恢复失败" : "含失败步骤"}
                </span>
              )}
            </>
          }
        >
          <div className="space-y-0.5" title={subheading}>
            {parts}
          </div>
          {!showAsFallback && savedAnnotations}
        </TraceGroupShell>
        {subAgents}
        {showAsFallback && savedAnnotations}
      </div>
    </MessagePrimitive.Root>
  );
}

export const CodexAssistantThread = React.memo(function CodexAssistantThread({
  threadId,
  botView,
  mentionNames,
  onMention,
  onSolarQuestion,
  onEditUserMessage,
  onWithdrawUserMessage,
  onForkAssistantMessage,
  onRegenerateAssistantMessage,
  getRegenerationBlockReason,
  messageActionsDisabled,
  getMessageBranches,
  onSelectBranch,
}: CodexThreadRenderContextValue) {
  const messages = (
    <ThreadPrimitive.Messages>
      {({ message }) => {
        if (message.metadata.custom.jwKind === "task-dispatch") return <TaskDispatchMessage message={message} />;
        if (message.role === "user") return <UserMessage message={message} />;
        if (message.metadata.custom.jwKind === "codex-experts") return <ExpertMessages message={message} />;
        return message.metadata.custom.jwKind === "codex-trace" ? <TraceMessage message={message} /> : <AssistantMessage message={message} />;
      }}
    </ThreadPrimitive.Messages>
  );
  return (
    <CodexThreadRenderContext.Provider value={{ threadId, botView, mentionNames, onMention, onSolarQuestion, onEditUserMessage, onWithdrawUserMessage, onForkAssistantMessage, onRegenerateAssistantMessage, getRegenerationBlockReason, messageActionsDisabled, getMessageBranches, onSelectBranch }}>
      <ThreadPrimitive.Root className="contents">
        <ChatBubbleMotion key={threadId}>{messages}</ChatBubbleMotion>
      </ThreadPrimitive.Root>
    </CodexThreadRenderContext.Provider>
  );
});
