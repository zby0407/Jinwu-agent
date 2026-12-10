"use client";

import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  Fragment,
} from "react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { ArrowUp, Check, ChevronDown, ChevronUp, Circle, CircleCheck as CheckCircle, Clock, CornerDownRight, File as FileIcon, FolderOpen, GripVertical, ListX, MoreHorizontal as Ellipsis, Paperclip, Pencil, Plus, ShieldCheck, Sparkles, Square, Trash as Trash2, TriangleAlert, X } from "@/components/kubai-icons";
import { ChatMessage } from "@/app/components/ChatMessage";
import {
  ActionGroup,
  type GroupedActionItem,
} from "@/app/components/ActionGroup";
import { CodexAssistantThread } from "@/app/components/CodexAssistantThread";
import {
  getAppendMessageText,
  useCodexAssistantRuntime,
} from "@/lib/useCodexAssistantRuntime";
import { CodexApprovalCard } from "@/app/components/CodexApprovalCard";
import {
  ComposerCommandMenu,
  type ComposerMenuItem,
} from "@/app/components/ComposerCommandMenu";
import {
  getComposerTrigger,
  replaceComposerRange,
} from "@/lib/composerCommands";
import {
  filterWorkspaceMentionFiles,
  formatFileSize,
  formatWorkspaceFileMention,
  type WorkspaceMentionFile,
} from "@/lib/workspaceFileMentions";
import { v4 as uuidv4 } from "uuid";
import { GenuiProvider } from "@/app/components/GenuiProvider";
import { CompactionSummary } from "@/app/components/CompactionSummary";
import { ResearchDashboard } from "@/app/components/ResearchDashboard";
import { ResearchReviewPanel } from "@/app/components/ResearchReviewPanel";
import { isSummarizationMessage } from "@/lib/summarization";
import { useCollapseAgentActions } from "@/lib/uiSettings";
import type { AskUserQuestion } from "@/app/components/AskUserInterrupt";
import { QuestionCard } from "@/app/components/QuestionCard";
import type {
  TodoItem,
  ToolCall,
  ActionRequest,
  ReviewConfig,
} from "@/app/types/types";
import { Assistant, Message } from "@langchain/langgraph-sdk";
import { extractStringFromMessageContent } from "@/app/utils/utils";
import { useChatContext } from "@/providers/ChatProvider";
import { cn } from "@/lib/utils";
import { formatModel } from "@/lib/model";
import {
  getThreadAutoApprove,
  setThreadAutoApprove,
  migrateNewThreadAutoApprove,
} from "@/lib/autoApprove";
import {
  agentLabel,
  asyncTaskReportKey,
  asyncUpdateMatchesTask,
  asyncUpdateMessageKey,
  countRunning,
  formatAsyncUpdateMessage,
  isTerminalStatus,
  type MainChatReporter,
} from "@/lib/asyncAgents";
import { useAsyncAgents } from "@/app/hooks/useAsyncAgents";
import { useAutoNotify } from "@/app/hooks/useAutoNotify";
import { generateAutomaticThreadTitle } from "@/app/hooks/useThreads";
import {
  getThreadAutoNotifyReportedKeys,
  initializeThreadAutoNotifyReports,
  isThreadAutoNotifyInitialized,
  markThreadAutoNotifyReported,
} from "@/lib/autoNotify";
import { lastTextOf, type SubAgentStep } from "@/lib/subAgentActivity";
import { useStickToBottom } from "use-stick-to-bottom";
import { FilesPopover } from "@/app/components/TasksFilesSidebar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useQueryState } from "nuqs";
import { toast } from "sonner";
import { WorkspaceFileDialog } from "@/app/components/WorkspaceFileDialog";
import { MemoryFileDialog } from "@/app/components/MemoryFileDialog";
import { FILE_LINK_EVENT, type FileLinkEventDetail } from "@/lib/fileLink";
import {
  parseModelCommand,
  type ModelOverride,
} from "@/lib/modelCommand";
import { useAvailableModels } from "@/app/hooks/useAvailableModels";
import { CodingPlanUsageIndicator } from "@/app/components/CodingPlanUsageIndicator";
import { ContextUsageIndicator } from "@/app/components/ContextUsageIndicator";
import { computeContextUsage } from "@/lib/contextUsage";
import { ModelPickerDialog, type ManagedModelOption } from "@/app/components/ModelPickerDialog";
import { BrandLogoSvg, modelBrandIcon } from "@/lib/providerIcons";
import { useClient } from "@/providers/ClientProvider";
import { getConfig } from "@/lib/config";
import {
  codexRegenerationBlockReason,
  langGraphRegenerationBlockReason,
} from "@/lib/assistantMessageActions";
import { useThreadListRefresh } from "@/app/hooks/useThreadListRefresh";
import {
  ChatFeedbackProvider,
  useChatFeedback,
  type ImageFeedbackDraft,
  type QuoteItem,
  type TextAnnotationItem,
} from "@/app/components/ChatFeedbackContext";
import { SelectionActionMenu } from "@/app/components/SelectionActionMenu";
import { PendingAnnotationsBar } from "@/app/components/PendingAnnotationsBar";
import { ImageLightbox } from "@/app/components/ImageLightbox";
import {
  buildFeedbackMessage,
  buildFileFeedbackPrompt,
  FILE_FEEDBACK_EVENT,
  hasPendingFeedback,
  type FileFeedbackDetail,
  type FeedbackSubmitResult,
} from "@/lib/chatFeedback";

/** Composer model-chip icon: the model family's brand logo when known, else the generic sparkles. */
function ModelTriggerIcon({ model }: { model: { name: string; provider: string | null } }) {
  const brand = modelBrandIcon(model.name, model.provider);
  if (!brand) {
    return (
      <Sparkles
        className="size-3.5 shrink-0 text-[var(--brand)]"
        aria-hidden="true"
      />
    );
  }
  return <BrandLogoSvg icon={brand} className="size-3.5 shrink-0" />;
}

type DashboardNavTarget =
  | {
      view: "memory";
      tab: "identity" | "knowledge" | "history";
      obsId?: string;
      execId?: string;
    }
  | { view: "schedule" }
  | { view: "workspace" };

interface ChatInterfaceProps {
  assistant: Assistant | null;
  initialDraft?: string;
  // Open the Agents board from the composer's running indicator.
  onShowAgents?: () => void;
  // Navigate to a memory tab / the schedule view from the empty-state dashboard.
  onNavigate?: (target: DashboardNavTarget) => void;
  // Open a pinned thread from the empty-state dashboard.
  onOpenThread?: (id: string) => void;
  // Toggle the file browser in the right workspace drawer.
  onToggleWorkspace?: () => void;
  workspaceOpen?: boolean;
  // Register a "submit a message on THIS (main) thread" function up to page so
  // the Agents board can loop an async result back to the main agent. Returns
  // false if the main chat is mid-run (can't take a turn). Cleared on unmount.
  onNotifyReady?: (notify: MainChatReporter | null) => void;
}

function AssistantComposerTextBridge({
  onTextChange,
  registerSetText,
}: {
  onTextChange: (text: string) => void;
  registerSetText: (setter: ((text: string) => void) | null) => void;
}) {
  const aui = useAui();
  const text = useAuiState((state) => state.composer.text);

  useEffect(() => {
    onTextChange(text);
  }, [onTextChange, text]);

  useEffect(() => {
    registerSetText((nextText) => aui.composer.setText(nextText));
    return () => registerSetText(null);
  }, [aui, registerSetText]);

  return null;
}

function ChatFeedbackBridge({
  threadId,
  feedbackRef,
}: {
  threadId: string | null;
  feedbackRef: React.MutableRefObject<{
    quotes: QuoteItem[];
    textAnnotations: TextAnnotationItem[];
    imageFeedbacks: ImageFeedbackDraft[];
    clearAll: () => void;
  }>;
}) {
  const feedback = useChatFeedback();
  const prevThreadRef = useRef<string | null>(threadId);

  useEffect(() => {
    if (!feedback) return;
    feedbackRef.current = {
      quotes: feedback.quotes,
      textAnnotations: feedback.textAnnotations,
      imageFeedbacks: feedback.imageFeedbacks,
      clearAll: feedback.clearAllFeedback,
    };
  }, [feedback, feedbackRef]);

  useEffect(() => {
    if (prevThreadRef.current !== threadId) {
      prevThreadRef.current = threadId;
      feedback?.clearAllFeedback();
    }
  }, [feedback, threadId]);

  return null;
}

function ComposerSendButton({
  canSend,
  submitDisabled,
  isUploadingFiles,
  onSubmit,
}: {
  canSend: boolean;
  submitDisabled: boolean;
  isUploadingFiles: boolean;
  onSubmit: () => void;
}) {
  const feedback = useChatFeedback();
  // With quotes/annotations waiting, the plain submit button must go through the
  // feedback-aware path (buildFeedbackMessage) or the pending items would be
  // silently left behind for a later turn.
  const hasFeedback = hasPendingFeedback(feedback);
  const disabled = !canSend || submitDisabled || isUploadingFiles;

  if (hasFeedback) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onSubmit}
        data-jw-composer-send="true"
        aria-label="发送消息"
        className="inline-flex size-9 items-center justify-center rounded-full bg-sky-500 p-0 text-white shadow-sm transition-all hover:bg-sky-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-sky-500"
      >
        <ArrowUp size={18} />
      </button>
    );
  }

  return (
    <ComposerPrimitive.Send
      disabled={disabled}
      aria-label="发送消息"
      className="inline-flex size-9 items-center justify-center rounded-full bg-sky-500 p-0 text-white shadow-sm transition-all hover:bg-sky-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-sky-500"
    >
      <ArrowUp size={18} />
    </ComposerPrimitive.Send>
  );
}

const SUGGESTED_PROMPTS = [
  {
    label: "调研某个主题的最新论文",
    prompt:
      "请调研太阳耀斑预测近三年的研究论文，优先阅读原论文，比较数据、预测窗口、评估方法与主要局限，给出带来源链接的综述。",
  },
  {
    label: "设计一份实验方案",
    prompt:
      "请针对工作区当前研究项目设计一份可复现的实验方案，明确研究问题、输入数据、对照、评估指标和资源上限。先检查已有材料；缺少关键项目背景时向我询问，暂不执行实验。",
  },
  {
    label: "预测24h内耀斑爆发情况",
    prompt:
      "请获取最新合格SHARP磁场数据，预测从本次真实签发时刻起未来24小时内全太阳发生C1.0+和M1.0+耀斑的概率，生成包含全样本图表、基线比较、样本数量和主要限制的完整预测报告，并提供HTML下载入口。",
  },
];

interface UploadedWorkspaceFile {
  name: string;
  path: string;
  size: number;
}

// A message typed while the agent is busy. It waits in the queue and is sent
// verbatim (append-only — never replaces what's already in the thread) once the
// current turn finishes or is stopped. Each carries its own attached files.
interface QueuedMessage {
  id: number;
  text: string;
  files: UploadedWorkspaceFile[];
  threadId: string | null;
}

// Build the message body sent to the backend, appending the same workspace-file
// annotation handleSubmit uses so queued messages keep their attachments.
function formatMessageWithFiles(
  text: string,
  files: UploadedWorkspaceFile[]
): string {
  const workspaceFiles =
    files.length > 0
      ? `\n\nWorkspace files uploaded for this request:\n${files
          .map((file) => `- ${file.path}`)
          .join("\n")}`
      : "";
  return `${text}${workspaceFiles}`;
}

function parseToolArgs(rawArgs: unknown): Record<string, unknown> {
  if (rawArgs && typeof rawArgs === "object") {
    return rawArgs as Record<string, unknown>;
  }
  if (typeof rawArgs !== "string") {
    return {};
  }
  try {
    const parsed = JSON.parse(rawArgs);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function getMessageToolCalls(message: Message): Array<{
  id?: string;
  name: string;
  args: Record<string, unknown>;
}> {
  const messageWithTools = message as Message & {
    tool_calls?: Array<{ name?: string }>;
  };
  const toolCalls: Array<{
    id?: string;
    function?: { name?: string; arguments?: unknown };
    name?: string;
    type?: string;
    args?: unknown;
    input?: unknown;
  }> = [];

  if (
    message.additional_kwargs?.tool_calls &&
    Array.isArray(message.additional_kwargs.tool_calls)
  ) {
    toolCalls.push(...message.additional_kwargs.tool_calls);
  } else if (
    messageWithTools.tool_calls &&
    Array.isArray(messageWithTools.tool_calls)
  ) {
    toolCalls.push(
      ...messageWithTools.tool_calls.filter(
        (toolCall: { name?: string }) => toolCall.name !== ""
      )
    );
  } else if (Array.isArray(message.content)) {
    toolCalls.push(
      ...message.content.filter(
        (block: { type?: string }) => block.type === "tool_use"
      )
    );
  }

  return toolCalls.map((toolCall) => {
    const rawArgs =
      toolCall.function?.arguments || toolCall.args || toolCall.input || {};
    return {
      id: toolCall.id,
      name: toolCall.function?.name || toolCall.name || toolCall.type || "",
      args: parseToolArgs(rawArgs),
    };
  });
}

const getStatusIcon = (status: TodoItem["status"], className?: string) => {
  switch (status) {
    case "completed":
      return (
        <CheckCircle
          size={16}
          className={cn("text-[var(--color-success)]", className)}
        />
      );
    case "in_progress":
      return (
        <Clock
          size={16}
          className={cn("text-[var(--color-warning)]", className)}
        />
      );
    default:
      return (
        <Circle
          size={16}
          className={cn("text-[var(--color-text-tertiary)]", className)}
        />
      );
  }
};

export const ChatInterface = React.memo<ChatInterfaceProps>(
  ({
    assistant,
    initialDraft,
    onShowAgents,
    onNotifyReady,
    onNavigate,
    onOpenThread,
    onToggleWorkspace,
    workspaceOpen,
  }) => {
    useThreadListRefresh();
    const [metaOpen, setMetaOpen] = useState<"tasks" | "files" | null>(null);
    const tasksContainerRef = useRef<HTMLDivElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const composerSetTextRef = useRef<((text: string) => void) | null>(null);
    const registerComposerSetText = useCallback(
      (setter: ((text: string) => void) | null) => {
        composerSetTextRef.current = setter;
      },
      []
    );
    const setComposerText = useCallback((text: string) => {
      setInput(text);
      composerSetTextRef.current?.(text);
    }, []);
    const autoApproveMenuRef = useRef<HTMLDivElement | null>(null);
    const composerResizeRef = useRef<{
      pointerId: number;
      startY: number;
      startHeight: number;
    } | null>(null);
    const uploadInputRef = useRef<HTMLInputElement | null>(null);
    const client = useClient();
    const [threadId, setThreadId] = useQueryState("threadId");

    const [input, setInput] = useState("");
    const composerThreadRef = useRef(threadId);
    useEffect(() => {
      const previousThreadId = composerThreadRef.current;
      composerThreadRef.current = threadId;
      if (previousThreadId !== null && previousThreadId !== threadId) {
        setComposerText("");
      }
    }, [setComposerText, threadId]);
    const [composerHeight, setComposerHeight] = useState(44);
    const [composerCaret, setComposerCaret] = useState(0);
    const [commandMenuIndex, setCommandMenuIndex] = useState(0);
    const [commandMenuClosedToken, setCommandMenuClosedToken] = useState<string | null>(null);
    const [codexCommandResult, setCodexCommandResult] = useState<{ title: string; text: string } | null>(null);
    const [pendingFiles, setPendingFiles] = useState<UploadedWorkspaceFile[]>(
      []
    );
    const [isUploadingFiles, setIsUploadingFiles] = useState(false);
    const feedbackRef = useRef<{
      quotes: QuoteItem[];
      textAnnotations: TextAnnotationItem[];
      imageFeedbacks: ImageFeedbackDraft[];
      clearAll: () => void;
    }>({
      quotes: [],
      textAnnotations: [],
      imageFeedbacks: [],
      clearAll: () => {},
    });
    const [workspaceDir, setWorkspaceDir] = useState<string | null>(null);
    const [workspaceMentionFiles, setWorkspaceMentionFiles] = useState<WorkspaceMentionFile[]>([]);
    const [workspaceMentionLoading, setWorkspaceMentionLoading] = useState(false);

    useEffect(() => {
      setWorkspaceDir(null);
      if (!threadId) return;
      let cancelled = false;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;
      const loadWorkspace = async (attempt: number) => {
        try {
          const response = await fetch(
            `/api/workspace?${new URLSearchParams({ threadId, path: "" })}`
          );
          const data = response.ok
            ? ((await response.json()) as { dir?: string })
            : null;
          if (!cancelled && data?.dir) {
            setWorkspaceDir(data.dir);
            return;
          }
        } catch {
          // The first checkpoint may not have created the binding yet.
        }
        if (!cancelled && attempt < 10) {
          retryTimer = setTimeout(() => void loadWorkspace(attempt + 1), 500);
        }
      };
      void loadWorkspace(0);
      return () => {
        cancelled = true;
        if (retryTimer) clearTimeout(retryTimer);
      };
    }, [threadId]);
    // Messages typed while the agent is busy are queued. They
    // drain one-per-idle-window into the thread once it's free. A ref mirrors the
    // latest queue so event handlers (key ↑, edit) read current state without
    // being recreated; queueIdRef hands out stable keys.
    const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
    const queuedMessagesRef = useRef<QueuedMessage[]>(queuedMessages);
    queuedMessagesRef.current = queuedMessages;
    const queueIdRef = useRef(0);
    const draggedQueuedMessageIdRef = useRef<number | null>(null);
    // Queue rows animate in/out with transform + opacity only (the reference
    // "queued prompts" motion: arrivals rise, finished ones slide out left).
    // With reduced motion the movement is replaced by a plain fade.
    const queueReducedMotion = useReducedMotion() ?? false;
    // Reference-style queue counter (1/3): totals accumulate over the batch and
    // the cursor advances each time the head drains or a row is dropped; both
    // reset once the queue empties.
    const [queueBatchTotal, setQueueBatchTotal] = useState(0);
    const [queueBatchCursor, setQueueBatchCursor] = useState(0);
    const [queuedListExpanded, setQueuedListExpanded] = useState(true);
    const prevQueuedCountRef = useRef(0);
    useEffect(() => {
      const count = queuedMessages.length;
      const prev = prevQueuedCountRef.current;
      prevQueuedCountRef.current = count;
      if (count === 0) {
        setQueueBatchTotal(0);
        setQueueBatchCursor(0);
        return;
      }
      if (count > prev) {
        setQueueBatchTotal((total) => total + (count - prev));
        setQueueBatchCursor((cursor) => (cursor === 0 ? 1 : cursor));
      }
      // Items leaving the queue do NOT advance the cursor here — only the head
      // draining into the thread does (manual removal is not progress).
    }, [queuedMessages.length]);
    // Inline file paths in agent messages are rendered as click-to-open links
    // by MarkdownContent. They dispatch a window event with the resolved
    // workspace / memory path; we open the matching modal over the chat so
    // workspace and memory feel uniform to the user (no view switch).
    const [workspaceFilePath, setWorkspaceFilePath] = useState<string | null>(
      null
    );
    const [memoryFilePath, setMemoryFilePath] = useState<string | null>(null);
    useEffect(() => {
      const onOpenFile = (e: Event) => {
        const detail = (e as CustomEvent<FileLinkEventDetail>).detail;
        if (!detail) return;
        if (detail.kind === "memory") {
          setMemoryFilePath(detail.path);
        } else {
          setWorkspaceFilePath(detail.path);
        }
      };
      window.addEventListener(FILE_LINK_EVENT, onOpenFile);
      return () => window.removeEventListener(FILE_LINK_EVENT, onOpenFile);
    }, []);
    // Auto-approve is per-thread and persisted (see lib/autoApprove): it follows
    // the conversation across view switches (Skills/Memory unmount this), thread
    // switches, and reloads. Seed from storage for whatever thread is active on
    // mount so returning from another view restores the right setting.
    const [autoApprove, setAutoApproveState] = useState(() =>
      getThreadAutoApprove(threadId)
    );
    const [autoApproveMenuOpen, setAutoApproveMenuOpen] = useState(false);
    const [retryingAgentInitialization, setRetryingAgentInitialization] = useState(false);
    const [regenerateMessageId, setRegenerateMessageId] = useState<
      string | null
    >(null);
    const [modelPickerOpen, setModelPickerOpen] = useState(false);
    const {
      registry: modelRegistry,
      loading: modelRegistryLoading,
      error: modelRegistryError,
    } = useAvailableModels();
    const autoApprovedRef = useRef<unknown>(null);
    const previousThreadIdRef = useRef(threadId);
    const migrateAutoApproveForCreatedThreadRef = useRef(false);
    const pendingAutoTitleRef = useRef<{
      context: string;
      runtime: string;
      modelOverride: ModelOverride | null;
    } | null>(null);
    const observedTitleThreadRef = useRef(threadId);
    const { scrollRef, contentRef, scrollToBottom, isAtBottom } =
      useStickToBottom();

    const {
      stream,
      messages,
      todos,
      files,
      ui,
      setFiles,
      isLoading,
      isStopping,
      isThreadLoading,
      interrupt,
      sendMessage,
      editMessage,
      regenerateMessage,
      forkMessage,
      selectBranch,
      stopStream,
      withdrawMessage,
      editUserMessage,
      compactThread,
      goalCommand,
      readCodexInfo,
      codexGoal,
      resumeInterrupt,
      subAgentActivity,
      asyncTasks,
      summarizationEvent,
      modelOverride,
      setModelOverride,
      canSend,
      runtime,
      failure,
      recoverFailedRun,
      codexItems,
      codexTurnStatuses,
      codexActiveTurnId,
      codexTokenUsage,
    } = useChatContext();
    // Picker source: only the provider-native models exposed by model
    // management. There is deliberately no static registry or curated fallback.
    const pickerModels = useMemo(() => {
      return modelRegistry.entries
        .filter((e) => {
          if (runtime.agentRuntime !== "codex") return true;
          const provider = e.provider.toLowerCase();
          if (provider === "openai" || provider === "codex") return true;
          if (provider === "custom-openai" || provider === "openai-compatible" || provider === "custom") {
            return e.name.includes("/");
          }
          return false;
        })
        .map((e) => ({
          model: e.name,
          model_provider: e.provider,
        }));
    }, [modelRegistry.entries, runtime.agentRuntime]);
    const confirmRegenerate = useCallback(() => {
      if (!regenerateMessageId) return;
      const messageId = regenerateMessageId;
      setRegenerateMessageId(null);
      regenerateMessage(messageId);
    }, [regenerateMessage, regenerateMessageId]);

    // Count of background async sub-agents (writing / data-analysis) still
    // running — drives the composer's "agents running" pulse. We poll each task's
    // REAL run status (via useAsyncAgents) rather than trusting the conversation
    // state's cached `status`, which only updates when the agent checks and would
    // otherwise keep the pulse on forever. Only polls when tasks actually exist.
    const hasAsyncTasks = Object.keys(asyncTasks ?? {}).length > 0;
    const { tasks: liveAgentTasks } = useAsyncAgents(threadId, {
      enabled: hasAsyncTasks && runtime.agentRuntime !== "codex",
    });
    const runningAgents = useMemo(
      () => countRunning(liveAgentTasks),
      [liveAgentTasks]
    );

    // Auto-report: when on for this thread, a sub-agent that FINISHES while we're
    // watching is looped back to the main agent automatically (same signal as the
    // manual "Notify main chat" button — rendered as a system pill). We baseline
    // tasks already terminal at mount / when the toggle is switched on so we never
    // replay old completions, and only inject while the main chat is idle (one at
    // a time; isLoading gates the rest until the agent finishes the turn).
    const [autoNotify] = useAutoNotify(threadId);
    // Latch covering the gap between submitting an auto-report and `isLoading`
    // flipping true — without it a poll in that window could fire a SECOND report
    // and collide on the main thread. Cleared once the run is confirmed running.
    const autoFireInFlightRef = useRef(false);

    useEffect(() => {
      autoFireInFlightRef.current = false;
    }, [threadId]);

    // Once a run is actually in flight (isLoading true — from a user message, the
    // agent's own turn, or our auto-report), release the latch: the isLoading gate
    // now governs, and the next queued report fires when the thread next goes idle.
    useEffect(() => {
      if (isLoading) autoFireInFlightRef.current = false;
    }, [isLoading]);

    useEffect(() => {
      if (!liveAgentTasks || liveAgentTasks.length === 0) return;
      if (!threadId || !autoNotify) return;
      // One-time migration/baseline: existing terminal tasks predate the setting
      // and must not replay when this feature first appears or is restored.
      if (!isThreadAutoNotifyInitialized(threadId)) {
        initializeThreadAutoNotifyReports(
          threadId,
          liveAgentTasks
            .filter((task) => isTerminalStatus(task.liveStatus))
            .map(asyncTaskReportKey)
        );
        return;
      }
      // Don't fire when: off; the thread is busy (the agent's own turn takes the
      // slot); a report we just sent hasn't started yet; or the USER is composing
      // a query (draft text) — their message has priority, so we hold the queue
      // until the composer is clear. Pending completions stay unreported (= the
      // queue) and drain one per idle window.
      if (
        isLoading ||
        isThreadLoading ||
        autoFireInFlightRef.current ||
        input.trim()
      )
        return;
      // User-queued messages take the idle slot first — hold auto-reports until
      // the user's own queue has drained.
      if (queuedMessages.length > 0) return;
      const reportedKeys = getThreadAutoNotifyReportedKeys(threadId);
      for (const t of liveAgentTasks) {
        if (!isTerminalStatus(t.liveStatus)) continue;
        const key = asyncTaskReportKey(t);
        if (reportedKeys.has(key)) continue;
        if (
          messages.some(
            (message: Message) =>
              message.type === "human" &&
              asyncUpdateMatchesTask(
                extractStringFromMessageContent(message),
                t
              )
          )
        ) {
          markThreadAutoNotifyReported(threadId, key);
          continue;
        }
        autoFireInFlightRef.current = true;
        markThreadAutoNotifyReported(threadId, key);
        sendMessage(formatAsyncUpdateMessage(t));
        toast.success(
          `Auto-reported ${agentLabel(t.agent_name)} to the main chat.`
        );
        break; // one per idle window; the rest fire once this turn settles
      }
    }, [
      liveAgentTasks,
      autoNotify,
      isLoading,
      isThreadLoading,
      input,
      messages,
      sendMessage,
      threadId,
      queuedMessages,
    ]);

    // Re-engage stick-to-bottom whenever a new run starts (sending a message or
    // resuming an interrupt → isLoading flips true). Without this, if the user had
    // drifted even slightly off the bottom after the previous answer, a short new
    // reply would render below the fold and look like nothing happened.
    useEffect(() => {
      if (isLoading) void scrollToBottom();
    }, [isLoading, scrollToBottom]);

    // Register a "notify the main agent" hook up to page (Agents board → "Notify
    // main chat" loops an async result back here). A ref keeps the latest
    // sendMessage/isLoading so the once-registered closure always reads current
    // values. Returns false if a run is in flight (the agent can't take a turn).
    const notifyStateRef = useRef({
      sendMessage,
      isLoading,
      isThreadLoading,
      messages,
      threadId,
    });
    notifyStateRef.current = {
      sendMessage,
      isLoading,
      isThreadLoading,
      messages,
      threadId,
    };
    const onNotifyReadyRef = useRef(onNotifyReady);
    onNotifyReadyRef.current = onNotifyReady;
    useEffect(() => {
      const notify: MainChatReporter = (task, expectedThreadId) => {
        const current = notifyStateRef.current;
        if (current.threadId !== expectedThreadId) return "wrong-thread";
        if (current.isLoading || current.isThreadLoading) return "busy";
        if (
          current.messages.some(
            (message: Message) =>
              message.type === "human" &&
              asyncUpdateMatchesTask(
                extractStringFromMessageContent(message),
                task
              )
          )
        ) {
          return "duplicate";
        }
        markThreadAutoNotifyReported(
          expectedThreadId,
          asyncTaskReportKey(task)
        );
        current.sendMessage(formatAsyncUpdateMessage(task));
        return "sent";
      };
      onNotifyReadyRef.current?.(notify);
      return () => onNotifyReadyRef.current?.(null);
    }, []);

    // What model will the next turn use? The pill is forward-looking — it
    // updates the moment the user changes (or clears) the override, instead
    // of lingering on what just ran. Priority:
    //   1. Per-thread model override (`/model` command, picker) — the next
    //      run will use this verbatim.
    //   2. Model management's saved deployment default — what the next run
    //      will use when no override is set.
    //   3. The assistant's configured default from `assistant.config.configurable`.
    //   4. Last AI message's `response_metadata.model_name` — final fallback
    //      when none of the above are available.
    // Token/context usage is intentionally NOT shown — the backend doesn't
    // persist usage_metadata, so it isn't reliably available here.
    const currentModel = useMemo(() => {
      if (modelOverride) {
        return formatModel(modelOverride.model, modelOverride.model_provider);
      }
      if (modelRegistry.defaultEntry) {
        return formatModel(
          modelRegistry.defaultEntry.name,
          modelRegistry.defaultEntry.provider ?? undefined
        );
      }
      const cfg = assistant?.config as
        | { configurable?: Record<string, unknown> }
        | undefined;
      const configurable = cfg?.configurable;
      if (configurable) {
        const info = formatModel(
          configurable.model ?? configurable.model_name,
          configurable.model_provider
        );
        if (info) return info;
      }
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.type !== "ai") continue;
        const rm = m.response_metadata as Record<string, unknown> | undefined;
        const info = formatModel(
          rm?.model_name ?? rm?.model,
          rm?.model_provider
        );
        if (info) return info;
      }
      return null;
    }, [
      messages,
      modelOverride,
      assistant?.config,
      modelRegistry.defaultEntry,
    ]);

    const contextUsage = useMemo(
      () =>
        computeContextUsage({
          messages,
          codexItems,
          codexTokenUsage,
          modelName:
            modelOverride?.model ??
            modelRegistry.defaultEntry?.name ??
            currentModel?.name ??
            null,
          compacted: Boolean(summarizationEvent),
        }),
      [
        messages,
        codexItems,
        codexTokenUsage,
        modelOverride?.model,
        modelRegistry.defaultEntry?.name,
        currentModel?.name,
        summarizationEvent,
      ]
    );

    // Bind captured sub-agent activity (keyed by subgraph namespace) to each task
    // tool call → its live steps. B': match a finished sub-agent to a task by its
    // final text == the task's result; assign still-running sub-agents to the
    // remaining task calls in order. Returns { taskToolCallId: SubAgentStep[] }.
    const subAgentSteps = useMemo(() => {
      const out: Record<string, SubAgentStep[]> = {};
      const nsKeys = Object.keys(subAgentActivity);
      if (nsKeys.length === 0) return out;

      const taskIds: string[] = [];
      const results: Record<string, string> = {};
      for (const m of messages) {
        if (m.type === "ai") {
          const tcs = (m as { tool_calls?: { id?: string; name?: string }[] })
            .tool_calls;
          for (const tc of tcs ?? []) {
            if (tc.name === "task" && tc.id) taskIds.push(tc.id);
          }
        } else if (m.type === "tool") {
          const id = (m as { tool_call_id?: string }).tool_call_id;
          if (id) results[id] = extractStringFromMessageContent(m);
        }
      }

      const norm = (s: string) => s.replace(/\s+/g, " ").trim();
      const claimed = new Set<string>();
      // 1) Finished tasks: match by output text.
      for (const id of taskIds) {
        const r = norm(results[id] ?? "");
        if (!r) continue;
        const key = nsKeys.find((k) => {
          if (claimed.has(k)) return false;
          const last = norm(lastTextOf(subAgentActivity[k]));
          return last !== "" && (r.includes(last) || last.includes(r));
        });
        if (key) {
          out[id] = subAgentActivity[key];
          claimed.add(key);
        }
      }
      // 2) Running tasks (no result yet): take remaining namespaces in order.
      const remaining = nsKeys.filter((k) => !claimed.has(k));
      let ri = 0;
      for (const id of taskIds) {
        if (out[id] || results[id]) continue;
        if (ri < remaining.length) out[id] = subAgentActivity[remaining[ri++]];
      }
      return out;
    }, [messages, subAgentActivity]);

    // While the agent waits on an *actionable* interrupt (approval or ask_user),
    // lock the composer so the user answers via the in-message controls — a free
    // message would cancel the pending tool call and corrupt the thread.
    // A bare/leftover interrupt value (e.g. after Stop) must NOT lock the input.
    const interruptValue = interrupt?.value as
      | { type?: string; action_requests?: unknown[] }
      | undefined;
    const hasPendingInterrupt =
      interruptValue?.type === "ask_user" ||
      (Array.isArray(interruptValue?.action_requests) &&
        interruptValue.action_requests.length > 0);
    const submitDisabled =
      isLoading || isThreadLoading || !assistant || !canSend || hasPendingInterrupt;

    // Drain the user-message queue: when the thread goes idle (and no interrupt is
    // pending), send the head as the next turn. One per idle window — the
    // autoFireInFlightRef latch (shared with auto-report) covers the gap before
    // isLoading flips true so two messages can't race onto the thread. After Stop,
    // isLoading drops and the queue still drains (queued = intent to send).
    useEffect(() => {
      if (
        !canSend || failure || isLoading ||
        isThreadLoading ||
        hasPendingInterrupt ||
        autoFireInFlightRef.current
      )
        return;
      if (queuedMessages.length === 0) return;
      const [head, ...rest] = queuedMessages;
      // Effects from the previous render still run once after a route/thread
      // change. Never let that stale queue drain into the newly selected thread.
      if (head.threadId !== threadId) return;
      autoFireInFlightRef.current = true;
      setQueueBatchCursor((cursor) => cursor + 1);
      setQueuedMessages(rest);
      sendMessage(formatMessageWithFiles(head.text, head.files));
    }, [
      canSend,
      failure,
      isLoading,
      isThreadLoading,
      hasPendingInterrupt,
      queuedMessages,
      sendMessage,
      threadId,
    ]);

    // Clear the queue when switching to a *different* conversation, but NOT on the
    // null→real-id transition that happens when the first message of a brand-new
    // chat creates its thread (the queue belongs to this same conversation).
    const queueThreadRef = useRef(threadId);
    useEffect(() => {
      const prev = queueThreadRef.current;
      queueThreadRef.current = threadId;
      if (prev === null && threadId !== null) {
        // The first submitted message creates the thread asynchronously. Carry
        // any follow-ups queued during that transition into the new thread.
        setQueuedMessages((messages) =>
          messages.map((message) =>
            message.threadId === null ? { ...message, threadId } : message
          )
        );
        return;
      }
      if (prev !== threadId) setQueuedMessages([]);
    }, [threadId]);

    useEffect(() => {
      const previousThreadId = observedTitleThreadRef.current;
      observedTitleThreadRef.current = threadId;
      if (
        pendingAutoTitleRef.current &&
        previousThreadId !== null &&
        previousThreadId !== threadId
      ) {
        pendingAutoTitleRef.current = null;
      }
      const pending = pendingAutoTitleRef.current;
      if (!threadId || !isLoading || !pending) return;
      pendingAutoTitleRef.current = null;
      void generateAutomaticThreadTitle(
        threadId,
        pending.context,
        pending.runtime,
        pending.modelOverride
      ).catch(() => {});
    }, [isLoading, threadId]);

    const enableAutoApprove = useCallback(() => {
      setAutoApproveState(true);
      setThreadAutoApprove(threadId, true);
      setAutoApproveMenuOpen(false);
    }, [threadId]);

    const turnOffAutoApprove = useCallback(() => {
      setAutoApproveState(false);
      setThreadAutoApprove(threadId, false);
      setAutoApproveMenuOpen(false);
      autoApprovedRef.current = null;
    }, [threadId]);

    useEffect(() => {
      if (!autoApproveMenuOpen) return;
      const handlePointerDown = (event: PointerEvent) => {
        if (!autoApproveMenuRef.current?.contains(event.target as Node)) {
          setAutoApproveMenuOpen(false);
        }
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setAutoApproveMenuOpen(false);
      };
      document.addEventListener("pointerdown", handlePointerDown);
      document.addEventListener("keydown", handleKeyDown);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown);
        document.removeEventListener("keydown", handleKeyDown);
      };
    }, [autoApproveMenuOpen]);

    // Follow the thread: when the active thread changes, load THAT thread's saved
    // auto-approve instead of resetting. The null→real-id transition is the new
    // chat getting created on its first message — carry its sentinel setting over.
    useEffect(() => {
      const previousThreadId = previousThreadIdRef.current;
      if (previousThreadId === threadId) return;

      if (
        previousThreadId === null &&
        threadId !== null &&
        migrateAutoApproveForCreatedThreadRef.current
      ) {
        migrateNewThreadAutoApprove(threadId);
      } else if (previousThreadId === null && threadId !== null) {
        // The user selected an existing research from New Chat before sending.
        // Do not leak the pending-new-chat auto-approve sentinel onto that thread.
        setThreadAutoApprove(null, false);
      }

      setAutoApproveState(getThreadAutoApprove(threadId));
      autoApprovedRef.current = null;
      setAutoApproveMenuOpen(false);
      setPendingFiles([]);
      migrateAutoApproveForCreatedThreadRef.current = false;
      previousThreadIdRef.current = threadId;
    }, [threadId]);

    const uploadWorkspaceFiles = useCallback(
      async (selectedFiles: File[], options?: { silent?: boolean }): Promise<UploadedWorkspaceFile[]> => {
        if (selectedFiles.length === 0) return [];
        setIsUploadingFiles(true);
        try {
          let taskThreadId = threadId;
          if (!taskThreadId) {
            if (runtime.agentRuntime === "codex") {
              taskThreadId = uuidv4();
            } else {
              const created = await client.threads.create({
                graphId: assistant?.graph_id,
                metadata: { project_id: "default" },
              });
              taskThreadId = created.thread_id;
            }
            await setThreadId(taskThreadId);
          }
          const bindResponse = await fetch("/api/workspace/bind", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              threadId: taskThreadId,
              projectId: "default",
            }),
          });
          const bindData = (await bindResponse.json().catch(() => null)) as {
            binding?: { workspace?: string };
            error?: string;
          } | null;
          if (!bindResponse.ok) {
            throw new Error(bindData?.error || "无法绑定任务工作区。");
          }
          if (bindData?.binding?.workspace) {
            setWorkspaceDir(bindData.binding.workspace);
          }
          const formData = new FormData();
          selectedFiles.forEach((file) => formData.append("files", file));
          const response = await fetch(
            `/api/workspace/upload?${new URLSearchParams({
              threadId: taskThreadId,
            })}`,
            {
              method: "POST",
              body: formData,
            }
          );
          const data = (await response.json()) as {
            files?: UploadedWorkspaceFile[];
            error?: string;
          };
          if (!response.ok || !data.files) {
            throw new Error(data.error || "文件上传失败。");
          }
          setPendingFiles((currentFiles) => [...currentFiles, ...data.files!]);
          if (!options?.silent) {
            toast.success(`已将 ${data.files.length} 个文件上传到工作区。`);
          }
          return data.files;
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "文件上传失败。"
          );
          return [];
        } finally {
          setIsUploadingFiles(false);
        }
      },
      [assistant?.graph_id, client, runtime.agentRuntime, setThreadId, threadId]
    );

    const handleFilesSelected = useCallback(
      async (event: React.ChangeEvent<HTMLInputElement>) => {
        const selectedFiles = Array.from(event.target.files ?? []);
        event.target.value = "";
        await uploadWorkspaceFiles(selectedFiles);
      },
      [uploadWorkspaceFiles]
    );

    const uploadAnnotatedImageFile = useCallback(
      async (file: File): Promise<UploadedWorkspaceFile | null> => {
        const uploaded = await uploadWorkspaceFiles([file], { silent: true });
        return uploaded[0] ?? null;
      },
      [uploadWorkspaceFiles]
    );

    const removePendingFile = useCallback((filePath: string) => {
      setPendingFiles((currentFiles) =>
        currentFiles.filter((file) => file.path !== filePath)
      );
    }, []);

    const retryAgentInitialization = useCallback(async () => {
      const config = getConfig();
      if (!config) {
        toast.error("未找到本地服务连接配置。");
        return;
      }
      setRetryingAgentInitialization(true);
      try {
        const headers: Record<string, string> = {};
        if (config.langsmithApiKey) headers["X-Api-Key"] = config.langsmithApiKey;
        const response = await fetch(
          `${config.deploymentUrl.replace(/\/+$/, "")}/api/runtime/retry`,
          { method: "POST", headers, cache: "no-store" }
        );
        const body = (await response.json().catch(() => ({}))) as {
          canSend?: unknown;
          agent?: { errorType?: unknown };
        };
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (body.canSend === true) {
          toast.success("智能体初始化成功。");
        } else {
          const errorType =
            body.agent && typeof body.agent.errorType === "string"
              ? `（${body.agent.errorType}）`
              : "";
          toast.error(`智能体初始化仍然失败${errorType}，请检查模型连接或重启本地服务。`);
        }
      } catch (error) {
        toast.error(
          error instanceof Error
            ? `重试初始化失败：${error.message}`
            : "重试初始化失败，请稍后重试。"
        );
      } finally {
        setRetryingAgentInitialization(false);
      }
    }, []);

    const selectManagedModel = useCallback(
      async (managed: ManagedModelOption): Promise<boolean> => {
        try {
          const next: ModelOverride = {
            model: managed.model,
            ...(managed.model_provider
              ? { model_provider: managed.model_provider }
              : {}),
          };
          await setModelOverride(next);
          toast.success(
            `模型已切换为 ${managed.model}${
              managed.model_provider ? ` (${managed.model_provider})` : ""
            }。`
          );
          return true;
        } catch (err) {
          toast.error(
            err instanceof Error
              ? `无法更新模型：${err.message}`
              : "无法更新模型，请重试。"
          );
          return false;
        }
      },
      [setModelOverride]
    );

    const resetManagedModel = useCallback(async (): Promise<boolean> => {
      try {
        await setModelOverride(null);
        toast.success("已恢复使用默认模型。");
        return true;
      } catch (err) {
        toast.error(
          err instanceof Error
            ? `恢复默认模型失败：${err.message}`
            : "恢复默认模型失败，请重试。"
        );
        return false;
      }
    }, [setModelOverride]);

    // Apply a parsed `/model` command. Three forms:
    //   - show  → open the model picker dialog
    //   - reset → clear the per-thread override (revert to assistant default)
    //   - set   → persist a managed model override. Names outside model
    //             management are rejected so the conversation cannot drift
    //             back to the old static registry or arbitrary provider IDs.
    const applyModelCommand = useCallback(
      async (cmd: ReturnType<typeof parseModelCommand>) => {
        if (!cmd) return;
        if (cmd.kind === "show") {
          setModelPickerOpen(true);
          return;
        }
        // Pre-thread picks are staged in useChat and applied to the first
        // run; no threadId guard needed.
        try {
          if (cmd.kind === "reset") {
            await resetManagedModel();
          } else {
            if (modelRegistryLoading) {
              toast.error("模型管理列表仍在加载，请稍后重试。");
              return;
            }
            const managed = pickerModels.find(
              (item) =>
                item.model === cmd.model &&
                (!cmd.provider || item.model_provider === cmd.provider)
            );
            if (!managed) {
              toast.error(
                "该模型不在模型管理的可用模型列表中，请先在模型与 API 中配置。"
              );
              return;
            }
            await selectManagedModel(managed);
          }
        } catch (err) {
          toast.error(
            err instanceof Error
              ? `无法更新模型：${err.message}`
              : "无法更新模型，请重试。"
          );
        }
      },
      [modelRegistryLoading, pickerModels, resetManagedModel, selectManagedModel]
    );

    const executeCodexInfoCommand = useCallback(async (
      kind: "usage" | "mcp" | "skills" | "memory" | "copy"
    ): Promise<boolean> => {
      if (kind === "copy") {
        const latest = [...messages].reverse().find((message) => message.type === "ai");
        const text = latest ? extractStringFromMessageContent(latest).trim() : "";
        if (!text) {
          toast.error("当前没有可复制的助手回复。");
          return false;
        }
        try {
          await navigator.clipboard.writeText(text);
          toast.success("已复制最近一条助手回复。");
          return true;
        } catch {
          toast.error("无法访问剪贴板。");
          return false;
        }
      }
      if (!readCodexInfo) {
        toast.error("当前 runtime 不支持读取 Codex 信息。");
        return false;
      }
      try {
        const result = await readCodexInfo(kind);
        setCodexCommandResult({
          title: result.title || "Codex 信息",
          text: result.text || "暂无内容。",
        });
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "无法读取 Codex 信息。");
        return false;
      }
    }, [messages, readCodexInfo]);

    const goalStatusText = useCallback((status: unknown) => {
      switch (status) {
        case "active": return "运行中";
        case "paused": return "已暂停";
        case "blocked": return "受阻";
        case "usageLimited": return "用量受限";
        case "budgetLimited": return "预算耗尽";
        case "complete": return "已完成";
        default: return "未知";
      }
    }, []);

    const executeGoalAction = useCallback(async (
      action: "get" | "set" | "pause" | "resume" | "clear",
      objective?: string
    ): Promise<boolean> => {
      if (!goalCommand) {
        toast.error("当前 runtime 不支持 Codex 目标。");
        return false;
      }
      try {
        const result = await goalCommand(action, objective);
        const goal = result?.goal;
        if (action === "get") {
          toast.info(goal?.objective
            ? `当前目标（${goalStatusText(goal.status)}）：${goal.objective}`
            : "当前会话没有目标。");
        } else if (action === "set") {
          toast.success("目标已设置，Codex 会在空闲时持续检查并推进。");
        } else if (action === "pause") {
          toast.success("目标已暂停。");
        } else if (action === "resume") {
          toast.success("目标已恢复。");
        } else if (action === "clear") {
          toast.success("目标已清除。");
        }
        return true;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "无法更新目标。");
        return false;
      }
    }, [goalCommand, goalStatusText]);

    const executeGoalSlashCommand = useCallback(async (messageText: string): Promise<boolean> => {
      const argument = messageText.replace(/^\/goal(?:\s+|$)/, "").trim();
      if (!argument) return executeGoalAction("get");
      if (argument === "pause") return executeGoalAction("pause");
      if (argument === "resume") return executeGoalAction("resume");
      if (argument === "clear") return executeGoalAction("clear");
      return executeGoalAction("set", argument);
    }, [executeGoalAction]);

    const submitMessageText = useCallback(
      (
        rawText: string,
        feedbackOverride?: {
          quotes: QuoteItem[];
          textAnnotations: TextAnnotationItem[];
          imageFeedbacks: ImageFeedbackDraft[];
        }
      ) => {
        const fb = feedbackOverride ?? feedbackRef.current;
        const hasPendingFeedback =
          fb.quotes.length > 0 ||
          fb.textAnnotations.length > 0 ||
          fb.imageFeedbacks.length > 0;
        const rawTrimmed = rawText.trim();
        if (!rawTrimmed && !hasPendingFeedback) {
          return { accepted: false, reason: "empty" } as const;
        }

        if (!hasPendingFeedback) {
          const infoCommand = rawTrimmed.match(/^\/(usage|mcp|skills|memories|copy)$/);
          if (infoCommand) {
            const kind = infoCommand[1] === "memories" ? "memory" : infoCommand[1];
            void executeCodexInfoCommand(kind as "usage" | "mcp" | "skills" | "memory" | "copy").then((ok) => {
              if (ok) setInput("");
            });
            return { accepted: true } as const;
          }
          if (/^\/goal(?:\s|$)/.test(rawTrimmed)) {
            void executeGoalSlashCommand(rawTrimmed).then((ok) => {
              if (ok) setInput("");
            });
            return { accepted: true } as const;
          }
          // Intercept `/model` before the agent sees it — purely client-side
          // state on the thread metadata. The composer clears regardless of
          // outcome so the command echo doesn't linger.
          const modelCmd = parseModelCommand(rawTrimmed);
          if (modelCmd) {
            void applyModelCommand(modelCmd);
            setInput("");
            return { accepted: true } as const;
          }
        }

        const messageText = hasPendingFeedback
          ? buildFeedbackMessage({
              userText: rawTrimmed,
              quotes: fb.quotes,
              textAnnotations: fb.textAnnotations,
              imageFeedbacks: fb.imageFeedbacks,
            })
          : rawTrimmed;
        if (!messageText) {
          return { accepted: false, reason: "empty" } as const;
        }

        // Can't compose with no assistant, a pending interrupt, or files still
        // uploading. (Unlike before, isLoading is NOT a blocker — see below.)
        if (
          !assistant || !canSend ||
          hasPendingInterrupt ||
          isUploadingFiles ||
          isThreadLoading
        )
          return { accepted: false, reason: "blocked" } as const;
        // Agent busy → queue it. The queue drains and sends
        // automatically once this turn finishes (or is stopped); the message is
        // appended as the next turn — it never replaces what's already running.
        if (isLoading) {
          setQueuedMessages((prev) => [
            ...prev,
            {
              id: (queueIdRef.current += 1),
              text: messageText,
              files: pendingFiles,
              threadId,
            },
          ]);
          setComposerText("");
          setPendingFiles([]);
          feedbackRef.current.clearAll();
          return { accepted: true, queued: true } as const;
        }
        migrateAutoApproveForCreatedThreadRef.current =
          threadId === null && autoApprove;
        if (threadId === null && !pendingAutoTitleRef.current) {
          pendingAutoTitleRef.current = {
            context: messageText,
            runtime: runtime.agentRuntime ?? "deepagents",
            modelOverride,
          };
        }
        sendMessage(formatMessageWithFiles(messageText, pendingFiles));
        setComposerText("");
        setPendingFiles([]);
        feedbackRef.current.clearAll();
        return { accepted: true } as const;
      },
      [
        applyModelCommand,
        executeCodexInfoCommand,
        executeGoalSlashCommand,
        assistant,
        canSend,
        hasPendingInterrupt,
        autoApprove,
        isLoading,
        isThreadLoading,
        isUploadingFiles,
        pendingFiles,
        modelOverride,
        runtime.agentRuntime,
        sendMessage,
        setComposerText,
        threadId,
      ]
    );

    const handleSendImmediateFeedback = useCallback(
      (payload: {
        quotes: QuoteItem[];
        textAnnotations: TextAnnotationItem[];
        imageFeedbacks: ImageFeedbackDraft[];
        extraNote?: string;
      }): FeedbackSubmitResult =>
        submitMessageText(payload.extraNote ?? "", {
          quotes: payload.quotes,
          textAnnotations: payload.textAnnotations,
          imageFeedbacks: payload.imageFeedbacks,
        }),
      [submitMessageText]
    );

    const focusComposerTextarea = useCallback(() => {
      requestAnimationFrame(() => textareaRef.current?.focus());
    }, []);

    useEffect(() => {
      const stageFileAnnotation = (event: Event) => {
        const detail = (event as CustomEvent<FileFeedbackDetail>).detail;
        if (!detail || detail.threadId !== threadId || !detail.quote.trim()) return;
        const draft = textareaRef.current?.value ?? input;
        const prompt = buildFileFeedbackPrompt(detail);
        setComposerText(draft ? `${draft}\n\n${prompt}` : prompt);
        setComposerHeight(height => Math.max(height, Math.min(260, window.innerHeight * 0.35)));
        if (workspaceOpen && window.matchMedia("(max-width: 767px)").matches) {
          onToggleWorkspace?.();
        }
        event.preventDefault();
        focusComposerTextarea();
      };
      window.addEventListener(FILE_FEEDBACK_EVENT, stageFileAnnotation);
      return () => window.removeEventListener(FILE_FEEDBACK_EVENT, stageFileAnnotation);
    }, [focusComposerTextarea, input, onToggleWorkspace, setComposerText, threadId, workspaceOpen]);

    // Pull a queued message back into the composer to edit it (also restores its
    // attached files), removing it from the queue. Only ever touches the unsent
    // draft — the running/sent messages in the thread are untouched.
    const editQueuedMessage = useCallback((id: number) => {
      const target = queuedMessagesRef.current.find((m) => m.id === id);
      if (!target) return;
      setQueuedMessages((prev) => prev.filter((m) => m.id !== id));
      setComposerText(target.text);
      setPendingFiles(target.files);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(target.text.length, target.text.length);
        }
      });
    }, [setComposerText]);

    // "Steer": prioritize this instruction without interrupting the
    // active run. It remains in our visible queue and drains in the next idle
    // window, which preserves the same non-interrupting contract.
    const steerQueuedMessage = useCallback((id: number) => {
      setQueuedMessages((messages) => {
        const target = messages.find((message) => message.id === id);
        if (!target || messages[0]?.id === id) return messages;
        return [target, ...messages.filter((message) => message.id !== id)];
      });
      toast.info("此消息将在当前轮次结束后优先发送。");
    }, []);

    const moveQueuedMessage = useCallback((id: number, direction: -1 | 1) => {
      setQueuedMessages((messages) => {
        const from = messages.findIndex((message) => message.id === id);
        const to = from + direction;
        if (from < 0 || to < 0 || to >= messages.length) return messages;
        const next = [...messages];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        return next;
      });
    }, []);

    const dropQueuedMessage = useCallback((targetId: number) => {
      const sourceId = draggedQueuedMessageIdRef.current;
      draggedQueuedMessageIdRef.current = null;
      if (sourceId === null || sourceId === targetId) return;
      setQueuedMessages((messages) => {
        const from = messages.findIndex((message) => message.id === sourceId);
        const to = messages.findIndex((message) => message.id === targetId);
        if (from < 0 || to < 0) return messages;
        const next = [...messages];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        return next;
      });
    }, []);

    const removeQueuedMessage = useCallback((id: number) => {
      setQueuedMessages((prev) => prev.filter((m) => m.id !== id));
    }, []);

    const clearQueuedMessages = useCallback(() => {
      setQueuedMessages([]);
    }, []);

    const activeComposerTrigger = useMemo(() => {
      if (!input) return null;
      const trigger = getComposerTrigger(input, composerCaret);
      if (!trigger) return null;
      const tokenKey = `${trigger.trigger}:${trigger.start}:${trigger.query}`;
      return commandMenuClosedToken === tokenKey ? null : trigger;
    }, [commandMenuClosedToken, composerCaret, input]);

    const slashCommandItems = useMemo<ComposerMenuItem[]>(() => {
      const usable: ComposerMenuItem[] = [
        { id: "/model", label: "/model", group: "Codex 命令", description: "选择当前会话的模型" },
        { id: "/permissions", label: "/permissions", group: "Codex 命令", description: "设置工具审批模式" },
        { id: "/compact", label: "/compact", group: "Codex 命令", description: "压缩当前会话上下文", disabled: !threadId },
        { id: "/goal", label: "/goal", group: "Codex 命令", description: "设置或管理持续目标" },
        { id: "/usage", label: "/usage", group: "Codex 命令", description: "查看账户用量和速率限制" },
        { id: "/mcp", label: "/mcp", group: "Codex 命令", description: "查看 MCP 服务器状态" },
        { id: "/skills", label: "/skills", group: "Codex 命令", description: "查看当前可用技能" },
        { id: "/memories", label: "/memories", group: "Codex 命令", description: "查看记忆状态" },
        { id: "/copy", label: "/copy", group: "Codex 命令", description: "复制最近一条助手回复" },
        { id: "/review", label: "/review", group: "Codex 命令", description: "审查当前工作区的修改" },
        { id: "/init", label: "/init", group: "Codex 命令", description: "生成 AGENTS.md 项目说明" },
        { id: "/status", label: "/status", group: "Codex 命令", description: "查看当前会话状态" },
        { id: "/agents", label: "/agents", group: "Codex 命令", description: "打开 Agent 面板", disabled: !onShowAgents },
        { id: "/new", label: "/new", group: "Codex 命令", description: "在同一工作区开始新会话" },
        { id: "/mention", label: "/mention", group: "Codex 命令", description: "打开工作区文件提示" },
        { id: "/stop", label: "/stop", group: "Codex 命令", description: "停止当前轮次", disabled: !isLoading },
      ];
      const webCommandCandidates = [
        ["/subagents", "切换子 Agent 线程"],
        ["/apps", "浏览连接器"],
        ["/plugins", "浏览插件"],
        ["/hooks", "生命周期 hooks"],
        ["/rename", "重命名当前会话"],
        ["/archive", "归档当前会话"],
        ["/delete", "删除当前会话"],
        ["/diff", "查看 Git diff"],
        ["/experimental", "实验性功能"],
        ["/approve", "批准自动审查拒绝项"],
        ["/import", "导入外部 Agent 配置"],
        ["/feedback", "发送反馈"],
        ["/logout", "退出登录"],
        ["/presets", "复用命令预设"],
        ["/fast", "切换 Fast 服务层级"],
        ["/voice", "语音对话"],
        ["/plan", "计划模式"],
        ["/ps", "后台终端"],
        ["/fork", "分叉当前会话"],
        ["/resume", "恢复已保存会话"],
        ["/debug-config", "配置诊断"],
        ["/export", "导出会话"],
        ["/recap", "总结当前会话"],
        ["/cd", "切换工作目录"],
        ["/pwd", "显示工作目录"],
        ["/worktree", "Git worktree"],
      ].map(([id, description]): ComposerMenuItem => ({
        id,
        label: id,
        group: "待接入",
        description,
        hint: "Codex/Web 语义可实现，但当前版本尚未接入",
        disabled: true,
      }));
      const terminalOnly = [
        ["/ide", "包含 IDE 上下文"],
        ["/config", "终端偏好设置"],
        ["/keymap", "终端快捷键"],
        ["/vim", "Vim 输入模式"],
        ["/clear", "清空终端并开始新会话"],
        ["/exit", "退出 CLI"],
        ["/app", "转到桌面应用"],
        ["/side", "侧边会话"],
        ["/raw", "原始滚动输出"],
        ["/quit", "退出 CLI"],
        ["/statusline", "终端状态栏"],
        ["/title", "终端标题"],
        ["/theme", "终端主题"],
        ["/pets", "终端宠物"],
        ["/tui", "终端模式"],
      ].map(([id, description]): ComposerMenuItem => ({
        id,
        label: id,
        group: "终端专用",
        description,
        hint: "只适用于 Codex 终端界面",
        disabled: true,
      }));
      return [...usable, ...webCommandCandidates, ...terminalOnly];
    }, [isLoading, onShowAgents, threadId]);

    const commandItems = useMemo<ComposerMenuItem[]>(() => {
      if (!activeComposerTrigger) return [];
      const query = activeComposerTrigger.query.toLowerCase();
      if (activeComposerTrigger.trigger === "/") {
        return slashCommandItems.filter((item) =>
          !query || item.label.toLowerCase().includes(query) || item.description.toLowerCase().includes(query)
        );
      }
      if (workspaceMentionLoading) {
        return [{
          id: "loading",
          label: "@…",
          group: "工作区文件",
          description: "正在加载工作区文件…",
          disabled: true,
        }];
      }
      return filterWorkspaceMentionFiles(workspaceMentionFiles, activeComposerTrigger.query).map((file) => ({
        id: `file:${file.path}`,
        label: formatWorkspaceFileMention(file.path),
        group: "工作区文件",
        description: `${file.ext || "file"} · ${formatFileSize(file.size)}`,
      }));
    }, [activeComposerTrigger, slashCommandItems, workspaceMentionFiles, workspaceMentionLoading]);

    useEffect(() => {
      setCommandMenuIndex(0);
    }, [activeComposerTrigger?.trigger, activeComposerTrigger?.start, activeComposerTrigger?.query]);

    useEffect(() => {
      if (!input) setCommandMenuClosedToken(null);
    }, [input]);

    useEffect(() => {
      if (activeComposerTrigger?.trigger !== "@") return;
      let cancelled = false;
      setWorkspaceMentionLoading(true);
      const params = new URLSearchParams({ recursive: "1" });
      if (threadId) params.set("threadId", threadId);
      void fetch(`/api/workspace?${params.toString()}`)
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json() as Promise<{ entries?: Array<{ path: string; name: string; ext: string; size: number; type: string }> }>;
        })
        .then((data) => {
          if (cancelled) return;
          setWorkspaceMentionFiles(
            (data.entries || [])
              .filter((entry) => entry.type === "file")
              .map((entry) => ({ path: entry.path, name: entry.name, ext: entry.ext, size: entry.size }))
          );
        })
        .catch(() => {
          if (!cancelled) setWorkspaceMentionFiles([]);
        })
        .finally(() => {
          if (!cancelled) setWorkspaceMentionLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [activeComposerTrigger?.trigger, activeComposerTrigger?.start, threadId]);

    const replaceActiveComposerToken = useCallback((replacement: string) => {
      if (!activeComposerTrigger) return;
      const next = replaceComposerRange(
        input,
        activeComposerTrigger.start,
        activeComposerTrigger.end,
        replacement
      );
      const caret = activeComposerTrigger.start + replacement.length;
      setComposerText(next);
      setComposerCaret(caret);
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(caret, caret);
      });
    }, [activeComposerTrigger, input, setComposerText]);

    const selectComposerCommand = useCallback((item: ComposerMenuItem, options?: { submit?: boolean }) => {
      if (item.disabled || !activeComposerTrigger) return;
      if (activeComposerTrigger.trigger === "@") {
        if (!item.id.startsWith("file:")) return;
        const path = item.id.slice("file:".length);
        replaceActiveComposerToken(`${formatWorkspaceFileMention(path)} `);
        return;
      }

      switch (item.id) {
        case "/usage":
        case "/mcp":
        case "/skills":
        case "/memories":
        case "/copy":
          replaceActiveComposerToken("");
          void executeCodexInfoCommand(item.id === "/memories" ? "memory" : item.id.slice(1) as "usage" | "mcp" | "skills" | "copy");
          return;
        case "/goal":
          if (options?.submit && activeComposerTrigger.query === "goal") {
            replaceActiveComposerToken("");
            void executeGoalSlashCommand("/goal");
          } else {
            replaceActiveComposerToken("/goal ");
          }
          return;
        case "/model":
          replaceActiveComposerToken("");
          setModelPickerOpen(true);
          return;
        case "/permissions":
          replaceActiveComposerToken("");
          setAutoApproveMenuOpen(true);
          return;
        case "/compact":
          replaceActiveComposerToken("");
          if (!threadId) {
            toast.error("当前会话尚未创建，无法压缩上下文。");
            return;
          }
          if (!compactThread) {
            toast.error("当前运行时不支持手动压缩上下文。");
            return;
          }
          void compactThread()
            .then(() => toast.success("已开始压缩当前会话上下文。"))
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "无法压缩上下文。"));
          return;
        case "/review":
          replaceActiveComposerToken("");
          submitMessageText("请审查当前工作区中的修改，优先指出行为回归、缺失测试和安全风险；不要直接修改文件。");
          return;
        case "/init":
          replaceActiveComposerToken("");
          submitMessageText("请检查当前工作区并生成一份简洁、可维护的 AGENTS.md，说明项目结构、运行命令、测试命令和协作约束。");
          return;
        case "/status":
          replaceActiveComposerToken("");
          toast.info(`运行时长：${runtime.agentRuntime}；线程：${threadId ?? "新会话"}；模型：${currentModel?.name ?? "默认"}`);
          return;
        case "/agents":
          replaceActiveComposerToken("");
          onShowAgents?.();
          return;
        case "/new":
          replaceActiveComposerToken("");
          setComposerText("");
          void setThreadId(null);
          return;
        case "/mention":
          replaceActiveComposerToken("@");
          return;
        case "/stop":
          replaceActiveComposerToken("");
          void stopStream();
          return;
        default:
          return;
      }
    }, [
      activeComposerTrigger,
      compactThread,
      currentModel?.name,
      executeCodexInfoCommand,
      executeGoalSlashCommand,
      onShowAgents,
      replaceActiveComposerToken,
      runtime.agentRuntime,
      setComposerText,
      setThreadId,
      stopStream,
      submitMessageText,
      threadId,
    ]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        // The composer is locked only when an interrupt is pending (the textarea
        // is disabled then) — NOT while the agent is busy: typing + Enter queues a
        // follow-up rather than doing nothing.
        if (hasPendingInterrupt) return;
        // Don't submit while an IME is composing (e.g. pressing Enter to pick a
        // Chinese/Japanese/Korean candidate must confirm text, not send).
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (activeComposerTrigger) {
          if (e.key === "Escape") {
            e.preventDefault();
            setCommandMenuClosedToken(`${activeComposerTrigger.trigger}:${activeComposerTrigger.start}:${activeComposerTrigger.query}`);
            return;
          }
          if (commandItems.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setCommandMenuIndex((index) => {
              const delta = e.key === "ArrowDown" ? 1 : -1;
              return (index + delta + commandItems.length) % commandItems.length;
            });
            return;
          }
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            const item = commandItems[Math.min(commandMenuIndex, commandItems.length - 1)];
            if (item) selectComposerCommand(item, { submit: e.key === "Enter" });
            return;
          }
        }
        // ↑ on an empty composer pulls the most recent queued message back to edit.
        if (
          e.key === "ArrowUp" &&
          input.length === 0 &&
          queuedMessagesRef.current.length > 0
        ) {
          e.preventDefault();
          const queue = queuedMessagesRef.current;
          editQueuedMessage(queue[queue.length - 1].id);
          return;
        }
        // Pending quotes/annotations must ride along with Enter: compose the
        // structured message here instead of letting the composer submit the
        // bare text and strand the feedback for a later turn.
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          hasPendingFeedback(feedbackRef.current)
        ) {
          e.preventDefault();
          submitMessageText(input);
          return;
        }
      },
      [
        activeComposerTrigger,
        commandItems,
        commandMenuIndex,
        editQueuedMessage,
        hasPendingInterrupt,
        input,
        selectComposerCommand,
        submitMessageText,
      ]
    );

    const handleComposerResizeStart = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        const startHeight =
          textareaRef.current?.getBoundingClientRect().height ?? composerHeight;
        composerResizeRef.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          startHeight,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      },
      [composerHeight]
    );

    const handleComposerResizeMove = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        const resize = composerResizeRef.current;
        if (!resize || resize.pointerId !== event.pointerId) return;
        const maxHeight = Math.max(44, window.innerHeight * 0.45);
        const nextHeight = resize.startHeight + resize.startY - event.clientY;
        setComposerHeight(Math.min(maxHeight, Math.max(44, nextHeight)));
      },
      []
    );

    const handleComposerResizeEnd = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (composerResizeRef.current?.pointerId !== event.pointerId) return;
        composerResizeRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      },
      []
    );

    const handleSuggestedPrompt = useCallback((prompt: string) => {
      setComposerText(prompt);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }, [setComposerText]);

    useEffect(() => {
      if (initialDraft) handleSuggestedPrompt(initialDraft);
    }, [handleSuggestedPrompt, initialDraft]);

    // Auto-approve: when enabled, approve any pending tool-execution interrupt
    // for the rest of this conversation (each interrupt is handled once).
    useEffect(() => {
      if (!autoApprove) return;
      const ir = interrupt;
      const actionRequests =
        ir?.value && ((ir.value as any)["action_requests"] as unknown[]);
      if (
        !ir ||
        !Array.isArray(actionRequests) ||
        actionRequests.length === 0
      ) {
        autoApprovedRef.current = null;
        return;
      }
      if (autoApprovedRef.current === ir) return;
      autoApprovedRef.current = ir;
      resumeInterrupt({
        decisions: actionRequests.map(() => ({ type: "approve" })),
      });
    }, [autoApprove, interrupt, resumeInterrupt]);

    // ask_user: the agent is asking the user structured questions.
    const askUserQuestions = useMemo<AskUserQuestion[] | null>(() => {
      const value = interrupt?.value as
        | { type?: string; questions?: AskUserQuestion[] }
        | undefined;
      if (value?.type === "ask_user" && Array.isArray(value.questions)) {
        return value.questions;
      }
      return null;
    }, [interrupt]);

    // Codex runtime: the native request_user_input tool surfaces through the
    // approval channel as `item/tool/requestUserInput`, whose params carry
    // { questions: [{ id, header, question, isOther, options: [{label,…}] }] }.
    // We adapt it into the same QuestionCard data shape; the extra free-text
    // "Other" row in the card covers `isOther` (the CLI always forces it on).
    const codexUserInput = useMemo(() => {
      const raw = interrupt?.value && (interrupt.value as any)["action_requests"];
      if (!Array.isArray(raw)) return null;
      const hit = raw.find((r: any) => r?.name === "item/tool/requestUserInput");
      const questions = hit?.args?.questions;
      if (!hit || !Array.isArray(questions) || questions.length === 0) return null;
      return {
        approvalId: typeof hit.id === "string" ? hit.id : "",
        questions: questions as Array<{
          id?: string;
          question?: string;
          header?: string;
          options?: Array<{ label?: string; description?: string }> | null;
        }>,
      };
    }, [interrupt]);

    const codexAskUserQuestions = useMemo<AskUserQuestion[] | null>(() => {
      if (!codexUserInput) return null;
      return codexUserInput.questions.map((q) => ({
        question: String(q.question ?? q.header ?? ""),
        type: "multiple_choice" as const,
        choices: (Array.isArray(q.options) ? q.options : []).map((o) => ({
          value: String(o.label ?? ""),
        })),
      }));
    }, [codexUserInput]);

    const handleAskUserSubmit = useCallback(
      (answers: string[]) => {
        if (codexUserInput) {
          // answers arrive in question order; the wire shape keys them by the
          // question id, each a list of picked labels (or free text). Skipped
          // questions get an empty list, which core treats as unanswered.
          const payload: Record<string, { answers: string[] }> = {};
          codexUserInput.questions.forEach((q, i) => {
            const id = typeof q.id === "string" && q.id ? q.id : `q${i}`;
            const text = (answers[i] ?? "").trim();
            payload[id] = { answers: text ? [text] : [] };
          });
          resumeInterrupt({
            approvalId: codexUserInput.approvalId,
            decision: "accept",
            answers: payload,
          });
          return;
        }
        resumeInterrupt({ status: "answered", answers });
      },
      [codexUserInput, resumeInterrupt]
    );

    const handleAskUserCancel = useCallback(() => {
      if (codexUserInput) {
        resumeInterrupt({
          approvalId: codexUserInput.approvalId,
          decision: "cancel",
          answers: {},
        });
        return;
      }
      resumeInterrupt({ status: "cancelled" });
    }, [codexUserInput, resumeInterrupt]);

    const questionCardQuestions = askUserQuestions ?? codexAskUserQuestions;

    // Ordered list of pending tool-approval requests from the interrupt. We hand
    // ChatMessage the ORDER (not a name-keyed map) so two calls to the same tool
    // in one turn (e.g. two `execute`) each bind to their OWN request/args instead
    // of both collapsing onto the last one. `Array.isArray` guards a malformed
    // payload — a non-array `action_requests` here would otherwise throw and blank
    // the whole page.
    const actionRequests: ActionRequest[] = useMemo(() => {
      const raw =
        interrupt?.value && (interrupt.value as any)["action_requests"];
      if (!Array.isArray(raw)) return [];
      // request_user_input is rendered as the animated question card above
      // the composer — showing it again here as an approve/decline row would
      // duplicate (and contradict) that UI.
      return (raw as ActionRequest[]).filter(
        (r) => r?.name !== "item/tool/requestUserInput"
      );
    }, [interrupt]);

    // TODO: can we make this part of the hook?
    const processedMessages = useMemo(() => {
      /*
     1. Loop through all messages
     2. For each AI message, add the AI message, and any tool calls to the messageMap
     3. For each tool message, find the corresponding tool call in the messageMap and update the status and output
    */
      const messageMap = new Map<
        string,
        { message: Message; toolCalls: ToolCall[] }
      >();
      // Sub-agent (subgraph) messages stream in alongside the main conversation
      // when streamSubgraphs is on. They carry a NESTED langgraph_checkpoint_ns
      // ("tools:<id>|…") while the main agent's own messages are single-segment.
      // Keep them OUT of the main flow — they render under each sub-agent block's
      // "Steps" instead. (streamMetadata is live-only; once complete these messages
      // aren't in thread state anyway.)
      const seenAsyncUpdates = new Set<string>();
      // A malformed legacy regeneration could inherit the answer from its
      // sibling branch and then append another AI answer. For every fork, keep
      // only the branch represented by the latest message in the active view.
      const activeBranchByFork = new Map<string, string>();
      const staleSiblingIndexes = new Set<number>();
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const metadata = stream.getMessagesMetadata(messages[index], index);
        const options = metadata?.branchOptions;
        if (!metadata?.branch || !options || options.length < 2) continue;
        const forkKey = options.join("\u0000");
        if (!activeBranchByFork.has(forkKey)) {
          activeBranchByFork.set(forkKey, metadata.branch);
        }
        // Compatibility for branches created by the old regeneration bug: its
        // new child inherited the previous AI answer, so the SDK sees that old
        // message as unbranched. A real replacement branch starts at this
        // marker; non-human messages earlier in the same turn are stale copies.
        // Legacy regeneration branches placed their marker on an assistant
        // message after inheriting a stale sibling answer. A user-edit branch
        // legitimately places its marker on the NEW human message; applying
        // the compatibility cleanup there would incorrectly remove the prior
        // turn's assistant response.
        if (messages[index].type !== "human") {
          let turnHumanIndex = -1;
          for (let prior = index - 1; prior >= 0; prior -= 1) {
            if (messages[prior].type === "human") {
              turnHumanIndex = prior;
              break;
            }
          }
          for (let stale = turnHumanIndex + 1; stale < index; stale += 1) {
            if (messages[stale].type !== "human") {
              staleSiblingIndexes.add(stale);
            }
          }
        }
      }
      const visibleMessages = messages.filter((message: Message, index: number) => {
        if (staleSiblingIndexes.has(index)) return false;
        const messageMetadata = stream.getMessagesMetadata(message, index);
        const branchOptions = messageMetadata?.branchOptions;
        if (
          messageMetadata?.branch &&
          branchOptions &&
          branchOptions.length > 1 &&
          activeBranchByFork.get(branchOptions.join("\u0000")) !==
            messageMetadata.branch
        ) {
          return false;
        }
        // Humans are always user-typed (or our injected async-update pills) —
        // never sub-agent noise. Run their checks first so a stale subgraph
        // namespace on a previous-run human can't silently drop the prompt.
        // They CAN now be sibling branch roots after inline editing, so the
        // active-branch check above must run before this early return.
        if (message.type === "human") {
          const key = asyncUpdateMessageKey(
            extractStringFromMessageContent(message)
          );
          if (!key) return true;
          if (seenAsyncUpdates.has(key)) return false;
          seenAsyncUpdates.add(key);
          return true;
        }
        const meta = messageMetadata?.streamMetadata;
        const ns = meta?.["langgraph_checkpoint_ns"];
        if (typeof ns === "string" && ns.includes("|")) return false;
        // The conversation-compaction summary is generated by a SEPARATE LLM
        // call (its own "Context Extraction Assistant" system prompt, like the
        // tool-selector). Its output transiently leaks into the raw stream as an
        // AI message (## SESSION INTENT / ## SUMMARY / …) then vanishes — it is
        // never persisted in `messages`. Drop it here; the stable summary is
        // surfaced from `_summarization_event` as a collapsible block instead.
        if (isSummarizationMessage(message)) return false;
        return true;
      });
      const completedToolCallIds = new Set<string>();
      for (const message of visibleMessages) {
        if (message.type !== "tool") continue;
        const toolCallId = message.tool_call_id;
        if (toolCallId) completedToolCallIds.add(toolCallId);
      }
      const pendingActionCounts = new Map<string, number>();
      for (const ar of actionRequests) {
        pendingActionCounts.set(
          ar.name,
          (pendingActionCounts.get(ar.name) ?? 0) + 1
        );
      }
      visibleMessages.forEach((message: Message) => {
        if (message.type === "ai") {
          const toolCallsWithStatus = getMessageToolCalls(message)
            // The auxiliary tool-selector's internal `ToolSelectionResponse` call
            // has no result and isn't HITL-gated. Surface it only as a transient
            // spinner WHILE the run is actively selecting; hide it once the run
            // pauses on an interrupt or settles. Otherwise the execute approval's
            // "interrupted" icon leaks onto it (it never gets a result to clear)
            // and it lingers instead of disappearing.
            .filter(
              (toolCall) =>
                toolCall.name !== "ToolSelectionResponse" ||
                (isLoading && !interrupt)
            )
            .map((toolCall, toolCallIndex) => {
              const name = toolCall.name || "unknown";
              const id =
                toolCall.id ||
                `${message.id ?? "ai-message"}-tool-${toolCallIndex}-${name}`;
              const pendingCount = pendingActionCounts.get(name) ?? 0;
              const hasPendingAction =
                pendingCount > 0 && !completedToolCallIds.has(id);
              if (hasPendingAction) {
                pendingActionCounts.set(name, pendingCount - 1);
              }
              return {
                id,
                name,
                args: toolCall.args,
                // The selector call only survives the filter above while the run is
                // actively selecting (!interrupt), so this resolves to a spinner for
                // it without a special case.
                status: hasPendingAction ? "interrupted" : ("pending" as const),
              } as ToolCall;
            });
          messageMap.set(message.id!, {
            message,
            toolCalls: toolCallsWithStatus,
          });
        } else if (message.type === "tool") {
          const toolCallId = message.tool_call_id;
          if (!toolCallId) {
            return;
          }
          for (const [, data] of messageMap.entries()) {
            const toolCallIndex = data.toolCalls.findIndex(
              (tc: ToolCall) => tc.id === toolCallId
            );
            if (toolCallIndex === -1) {
              continue;
            }
            data.toolCalls[toolCallIndex] = {
              ...data.toolCalls[toolCallIndex],
              status: "completed" as const,
              result: extractStringFromMessageContent(message),
            };
            break;
          }
        } else if (message.type === "human") {
          messageMap.set(message.id!, {
            message,
            toolCalls: [],
          });
        }
      });
      const processedArray = Array.from(messageMap.values());
      return processedArray.map((data, index) => {
        const prevMessage =
          index > 0 ? processedArray[index - 1].message : null;
        return {
          ...data,
          showAvatar: data.message.type !== prevMessage?.type,
        };
      });
    }, [messages, actionRequests, interrupt, isLoading, stream]);

    const getResponseVersions = useCallback(
      (message: Message) => {
        const messageIndex = messages.findIndex(
          (candidate: Message) => candidate.id === message.id
        );
        if (messageIndex < 0) return;
        let turnStart = 0;
        for (let index = messageIndex - 1; index >= 0; index -= 1) {
          if (messages[index].type === "human") {
            turnStart = index + 1;
            break;
          }
        }
        let turnEnd = messages.length;
        for (
          let index = messageIndex + 1;
          index < messages.length;
          index += 1
        ) {
          if (messages[index].type === "human") {
            turnEnd = index;
            break;
          }
        }
        let lastTextAssistantIndex = -1;
        for (let index = turnStart; index < turnEnd; index += 1) {
          if (
            messages[index].type === "ai" &&
            extractStringFromMessageContent(messages[index]).trim()
          ) {
            lastTextAssistantIndex = index;
          }
        }
        if (messageIndex !== lastTextAssistantIndex) return;

        let metadata = stream.getMessagesMetadata(message, messageIndex);
        if (!metadata?.branchOptions || metadata.branchOptions.length < 2) {
          for (let index = turnStart; index < turnEnd; index += 1) {
            const candidate = stream.getMessagesMetadata(
              messages[index],
              index
            );
            if (
              candidate?.branchOptions &&
              candidate.branchOptions.length > 1
            ) {
              metadata = candidate;
              break;
            }
          }
        }
        const options = metadata?.branchOptions;
        if (!metadata?.branch || !options || options.length < 2) return;
        const currentIndex = options.indexOf(metadata.branch);
        if (currentIndex < 0) return;
        return {
          current: currentIndex + 1,
          total: options.length,
          onPrevious:
            !isLoading && currentIndex > 0
              ? () => selectBranch(options[currentIndex - 1])
              : undefined,
          onNext:
            !isLoading && currentIndex < options.length - 1
              ? () => selectBranch(options[currentIndex + 1])
              : undefined,
        };
      },
      [isLoading, messages, selectBranch, stream]
    );

    const getMessageVersions = useCallback(
      (message: Message) => {
        if (message.type !== "human") return;
        const messageIndex = messages.findIndex(
          (candidate: Message) => candidate.id === message.id
        );
        if (messageIndex < 0) return;
        const metadata = stream.getMessagesMetadata(message, messageIndex);
        const options = metadata?.branchOptions;
        if (!metadata?.branch || !options || options.length < 2) return;
        const currentIndex = options.indexOf(metadata.branch);
        if (currentIndex < 0) return;
        return {
          current: currentIndex + 1,
          total: options.length,
          onPrevious:
            !isLoading && currentIndex > 0
              ? () => selectBranch(options[currentIndex - 1])
              : undefined,
          onNext:
            !isLoading && currentIndex < options.length - 1
              ? () => selectBranch(options[currentIndex + 1])
              : undefined,
        };
      },
      [isLoading, messages, selectBranch, stream]
    );

    // UI preference: auto-collapse completed agent-action groups. The user can
    // turn this off in 模型管理的界面偏好; default is on.
    const { value: collapseAgentActions } = useCollapseAgentActions();

    // Detect whether an AI message has any actual rendered text content (as
    // opposed to being pure tool-call carriage). The turn grouping below keeps
    // only the trailing text-bearing AI message outside the fold as the answer.
    const aiHasTextContent = (message: Message): boolean => {
      const content = (message as { content?: unknown }).content;
      if (typeof content === "string") return content.trim().length > 0;
      if (Array.isArray(content)) {
        for (const part of content) {
          const t = (part as { text?: unknown })?.text;
          if (typeof t === "string" && t.trim().length > 0) return true;
        }
      }
      return false;
    };

    // Group everything before the final visible answer of each user turn into
    // one foldable activity block. Tool-only messages are the common case, but
    // intermediate status/narration messages are part of the execution trace
    // too; leaving them outside the fold makes the final summary feel buried in
    // already-consumed work. The last text-bearing AI message stays outside the
    // fold so the answer itself is always visible. If a later tool message
    // arrives, that text stops being the tail and is folded back into the trace
    // on the next render.
    type RenderedItem =
      | { kind: "message"; data: (typeof processedMessages)[number] }
      | { kind: "action-group"; items: GroupedActionItem[] };
    const renderedItems = useMemo<RenderedItem[]>(() => {
      const out: RenderedItem[] = [];
      let turnMessages: Array<(typeof processedMessages)[number]> = [];

      const flushTurn = () => {
        if (turnMessages.length === 0) return;
        const last = turnMessages[turnMessages.length - 1];
        const endsWithVisibleAnswer =
          last.message.type === "ai" && aiHasTextContent(last.message);
        const activityItems = endsWithVisibleAnswer
          ? turnMessages.slice(0, -1)
          : turnMessages;
        if (activityItems.length > 0) {
          out.push({ kind: "action-group", items: activityItems });
        }
        if (endsWithVisibleAnswer) {
          out.push({ kind: "message", data: last });
        }
        turnMessages = [];
      };

      for (const entry of processedMessages) {
        if (entry.message.type === "human") {
          flushTurn();
          out.push({ kind: "message", data: entry });
        } else {
          turnMessages.push(entry);
        }
      }
      flushTurn();
      return out;
    }, [processedMessages]);

    const lastMessageId =
      processedMessages.length > 0
        ? processedMessages[processedMessages.length - 1].message.id
        : undefined;

    // Where to anchor the "Conversation compacted" block. The event's
    // cutoffIndex points into the raw `messages` array (messages[0:cutoff] were
    // summarized); we render the block right before the first message AFTER the
    // cutoff so it reads as "everything above was folded into this summary". If
    // that boundary message isn't in the rendered list (e.g. cutoff past the
    // end), fall back to appending the block after the transcript.
    const compactionAnchorId = useMemo(() => {
      if (!summarizationEvent) return null;
      const processedIds = new Set(processedMessages.map((d) => d.message.id));
      // Anchor before the first STILL-VISIBLE message at or after the cutoff, so
      // a filtered boundary message (a tool result, or the transient summary
      // leak itself) doesn't bump the block to the very end of the transcript.
      for (let i = summarizationEvent.cutoffIndex; i < messages.length; i++) {
        const id = messages[i]?.id;
        if (id != null && processedIds.has(id)) return id;
      }
      return null;
    }, [summarizationEvent, messages, processedMessages]);

    const groupedTodos = {
      in_progress: todos.filter((t: TodoItem) => t.status === "in_progress"),
      pending: todos.filter((t: TodoItem) => t.status === "pending"),
      completed: todos.filter((t: TodoItem) => t.status === "completed"),
    };

    const hasTasks = todos.length > 0;
    const hasFiles = Object.keys(files).length > 0;

    const [submittedActionRequestKeys, setSubmittedActionRequestKeys] =
      useState<Set<string>>(() => new Set());
    useEffect(() => {
      if (actionRequests.length === 0) {
        setSubmittedActionRequestKeys(new Set());
      }
    }, [actionRequests.length]);
    const markActionRequestSubmitted = useCallback((key: string) => {
      setSubmittedActionRequestKeys((current) => {
        const next = new Set(current);
        next.add(key);
        return next;
      });
    }, []);

    const reviewConfigsMap: Map<string, ReviewConfig> | null = useMemo(() => {
      const reviewConfigs =
        interrupt?.value && (interrupt.value as any)["review_configs"];
      if (!Array.isArray(reviewConfigs)) return new Map<string, ReviewConfig>();
      const entries: Array<readonly [string, ReviewConfig]> = [];
      for (const rc of reviewConfigs as ReviewConfig[]) {
        const actionName = rc.actionName ?? rc.action_name;
        if (!actionName) continue;
        entries.push([
          actionName,
          {
            actionName,
            allowedDecisions: rc.allowedDecisions ?? rc.allowed_decisions,
          },
        ]);
      }
      return new Map<string, ReviewConfig>(entries);
    }, [interrupt]);

    const handleEditUserMessage = useCallback(async (messageId: string, text: string) => {
      if (runtime.agentRuntime !== "codex" || !editUserMessage) {
        throw new Error("当前 runtime 不支持消息编辑。");
      }
      try {
        setQueuedMessages([]);
        await editUserMessage(messageId, text);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "无法编辑并重发消息。");
        throw error;
      }
    }, [editUserMessage, runtime.agentRuntime]);

    const handleWithdrawUserMessage = useCallback(async (messageId: string, text: string) => {
      if (runtime.agentRuntime !== "codex" || !withdrawMessage) return;
      try {
        const result = await withdrawMessage(messageId);
        setQueuedMessages([]);
        setComposerText(typeof result?.text === "string" ? result.text : text);
        requestAnimationFrame(() => textareaRef.current?.focus());
        toast.success("会话已回退到该消息之前，原提示词已填入输入框。");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "无法撤回消息。");
      }
    }, [runtime.agentRuntime, setComposerText, withdrawMessage]);

    const composerQueue = useMemo(() => ({
      items: queuedMessages.map((message) => ({
        id: String(message.id),
        prompt: message.text,
        parts: [{ type: "text" as const, text: message.text }],
      })),
      steerItems: [],
      enqueue: (message: Parameters<typeof getAppendMessageText>[0]) => {
        submitMessageText(getAppendMessageText(message));
      },
      steer: (message: Parameters<typeof getAppendMessageText>[0]) => {
        submitMessageText(getAppendMessageText(message));
      },
      move: (queueItemId: string, placement: { lane?: "queue" | "steer"; insertAfter?: string | null; insertBefore?: string | null }) => {
        const id = Number(queueItemId);
        if (!Number.isInteger(id)) return;
        setQueuedMessages((messages) => {
          const target = messages.find((message) => message.id === id);
          if (!target) return messages;
          const rest = messages.filter((message) => message.id !== id);
          const beforeId = placement.insertBefore == null ? null : Number(placement.insertBefore);
          const afterId = placement.insertAfter == null ? null : Number(placement.insertAfter);
          const beforeIndex = beforeId == null ? -1 : rest.findIndex((message) => message.id === beforeId);
          const afterIndex = afterId == null ? -1 : rest.findIndex((message) => message.id === afterId);
          const next = [...rest];
          if (beforeIndex >= 0) next.splice(beforeIndex, 0, target);
          else if (afterIndex >= 0) next.splice(afterIndex + 1, 0, target);
          else if (placement.lane === "steer") next.unshift(target);
          else next.push(target);
          return next;
        });
      },
      edit: (queueItemId: string, message: Parameters<typeof getAppendMessageText>[0]) => {
        const id = Number(queueItemId);
        if (!Number.isInteger(id)) return;
        const text = getAppendMessageText(message);
        setQueuedMessages((messages) =>
          messages.map((queued) => queued.id === id ? { ...queued, text } : queued)
        );
      },
      remove: (queueItemId: string) => {
        const id = Number(queueItemId);
        if (Number.isInteger(id)) removeQueuedMessage(id);
      },
    }), [queuedMessages, removeQueuedMessage, submitMessageText]);

    const assistantRuntime = useCodexAssistantRuntime({
      items: codexItems ?? [],
      backendMessages: messages,
      isLoading,
      isThreadLoading,
      activeRunId: codexActiveTurnId,
      onSend: (text) => {
        submitMessageText(text);
      },
      onCancel: stopStream,
      queue: composerQueue,
    });

    // GenUI actions arrive as follow-up chat messages. While a run is in
    // flight the message joins the queue instead of interrupting the turn —
    // same policy as a user-typed message during a busy run.
    const handleGenuiAction = useCallback(
      (message: string) => {
        if (isLoading) {
          setQueuedMessages((prev) => [
            ...prev,
            {
              id: (queueIdRef.current += 1),
              text: message,
              files: [],
              threadId,
            },
          ]);
          return;
        }
        if (!assistant || !canSend || hasPendingInterrupt) {
          toast.error("当前无法发送 GenUI 操作，请稍后重试。");
          return;
        }
        sendMessage(message);
      },
      [
        isLoading,
        assistant,
        canSend,
        hasPendingInterrupt,
        sendMessage,
        threadId,
      ]
    );

    return (
      <GenuiProvider onAction={(message) => handleGenuiAction(message)}>
        <ChatFeedbackProvider
          focusComposer={focusComposerTextarea}
          uploadAnnotatedImage={uploadAnnotatedImageFile}
          onSendImmediateFeedback={handleSendImmediateFeedback}
        >
        <ChatFeedbackBridge threadId={threadId} feedbackRef={feedbackRef} />
        <AssistantRuntimeProvider runtime={assistantRuntime}>
          <AssistantComposerTextBridge
            onTextChange={setInput}
            registerSetText={registerComposerSetText}
          />
        <div className="flex flex-1 flex-col overflow-hidden" data-jw-queued-count={queuedMessages.length}>
        <Dialog
          open={regenerateMessageId !== null}
          onOpenChange={(open) => {
            if (!open) setRegenerateMessageId(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>确认重新生成？</DialogTitle>
              <DialogDescription>
                重新生成会用新回答替换当前显示，并从这条回复之前重新开始思考。原回答会保留为历史版本，可通过回答下方的版本按钮查看。
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-start gap-3 rounded-lg border border-red-900/70 bg-red-950/40 p-3 text-sm text-red-100">
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <p>
                工作区中的生成文件会被永久删除且无法恢复。已上传的输入文件会保留，供本次重新生成继续使用。
              </p>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setRegenerateMessageId(null)}
              >
                取消
              </Button>
              <Button
                variant="destructive"
                onClick={confirmRegenerate}
              >
                删除并重新生成
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {codexCommandResult && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm"
            onClick={() => setCodexCommandResult(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={codexCommandResult.title}
              className="max-h-[75vh] w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">{codexCommandResult.title}</h2>
                <button
                  type="button"
                  aria-label="关闭"
                  onClick={() => setCodexCommandResult(null)}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
              <pre className="max-h-[calc(75vh-3.5rem)] overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-xs leading-6 text-foreground">
                {codexCommandResult.text}
              </pre>
            </div>
          </div>
        )}
        <WorkspaceFileDialog
          path={workspaceFilePath}
          onClose={() => setWorkspaceFilePath(null)}
        />
        <MemoryFileDialog
          path={memoryFilePath}
          onClose={() => setMemoryFilePath(null)}
        />
        <SelectionActionMenu containerRef={scrollRef} />
        <ImageLightbox />
        {onToggleWorkspace && (
          <div className="relative z-10 flex shrink-0 justify-end px-4 pt-2 sm:px-5">
            <button
              id="workspace-sidebar-toggle"
              type="button"
              onClick={onToggleWorkspace}
              title={workspaceDir ? `${workspaceOpen ? "关闭" : "打开"}工作区：${workspaceDir}` : undefined}
              aria-label={workspaceOpen ? "关闭工作区侧栏" : "打开工作区侧栏"}
              aria-controls="chat-workspace-drawer"
              aria-expanded={Boolean(workspaceOpen)}
              aria-pressed={Boolean(workspaceOpen)}
              data-testid="workspace-sidebar-toggle"
              className={cn(
                "inline-flex size-8 items-center justify-center rounded-full border shadow-sm backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                workspaceOpen
                  ? "border-[var(--brand)]/35 bg-[var(--brand)]/10 text-[var(--brand)]"
                  : "border-border/70 bg-background/80 text-muted-foreground hover:bg-accent/80 hover:text-foreground"
              )}
            >
              <FolderOpen className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
        <div
          className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
          data-jw-chat-scroll-root="true"
          ref={scrollRef}
        >
          <div
            className="mx-auto w-full max-w-[960px] px-4 pb-4 pt-3 sm:px-5"
            ref={contentRef}
          >
            {isThreadLoading ? (
              <div className="flex items-center justify-center p-8">
                <p className="text-muted-foreground">加载中…</p>
              </div>
            ) : (
              <>
                {processedMessages.length === 0 && !isLoading && (
                  <div className="flex min-h-[42vh] flex-col items-center justify-center px-3 pt-12 text-center sm:pt-16">
                    <h2 className="text-pretty text-lg font-semibold sm:text-xl">
                      开启你的科研探索
                    </h2>
                    <p className="mt-2 max-w-lg text-sm text-muted-foreground">
                      金乌是你的 AI 科研伙伴 —— 阅读文献、运行实验、沉淀知识。
                    </p>
                    <div className="mt-4 flex max-w-2xl flex-wrap justify-center gap-2">
                      {SUGGESTED_PROMPTS.map(({ label, prompt }) => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => handleSuggestedPrompt(prompt)}
                          className="max-w-full rounded-full border border-border bg-card px-2.5 py-1.5 text-xs text-foreground shadow-sm transition-colors hover:border-[var(--color-border)] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {onNavigate && onOpenThread && (
                      <ResearchDashboard
                        onNavigate={onNavigate}
                        onOpenThread={onOpenThread}
                      />
                    )}
                  </div>
                )}
                {threadId && runtime.agentRuntime !== "codex" && (
                  <ResearchReviewPanel
                    threadId={threadId}
                    isLoading={isLoading}
                  />
                )}
                {runtime.agentRuntime === "codex" ? (
                  <CodexAssistantThread
                    threadId={threadId}
                    onEditUserMessage={handleEditUserMessage}
                    onWithdrawUserMessage={handleWithdrawUserMessage}
                    onForkAssistantMessage={forkMessage}
                    onRegenerateAssistantMessage={regenerateMessage}
                    getRegenerationBlockReason={(messageId) =>
                      codexRegenerationBlockReason(
                        codexItems ?? [],
                        messageId,
                        codexTurnStatuses
                      )
                    }
                    messageActionsDisabled={isLoading || isThreadLoading}
                  />
                ) : (
                  renderedItems.map((item, index) => {
                  if (item.kind === "action-group") {
                    // A group is "streaming" when its last item is the last
                    // overall AND the run is in flight — drives the spinner +
                    // auto-collapse-on-settle behavior inside ActionGroup.
                    const groupLastId =
                      item.items[item.items.length - 1].message.id;
                    const isLastGroup = index === renderedItems.length - 1;
                    const groupIsStreaming =
                      isLoading && isLastGroup && groupLastId === lastMessageId;
                    return (
                      <div
                        key={`action-group-${item.items[0].message.id}`}
                        className="relative"
                      >
                        <ActionGroup
                          items={item.items}
                          isStreaming={groupIsStreaming}
                          defaultCollapsed={collapseAgentActions}
                          isAtBottom={isAtBottom}
                          lastMessageId={lastMessageId}
                          isLoading={isLoading}
                          actionRequests={actionRequests}
                          submittedActionRequestKeys={
                            submittedActionRequestKeys
                          }
                          onActionRequestSubmitted={markActionRequestSubmitted}
                          reviewConfigsMap={reviewConfigsMap}
                          stream={stream}
                          onResumeInterrupt={resumeInterrupt}
                          graphId={assistant?.graph_id}
                          autoApprove={autoApprove}
                          subAgentSteps={subAgentSteps}
                          ui={ui}
                          threadId={threadId}
                          compactionAnchorId={compactionAnchorId}
                          summarizationEvent={summarizationEvent ?? null}
                        />
                      </div>
                    );
                  }
                  const data = item.data;
                  const messageUi = ui?.filter(
                    (u: any) => u.metadata?.message_id === data.message.id
                  );
                  const isLastMessage = index === renderedItems.length - 1;
                  const isAssistant = data.message.type !== "human";
                  const showCompactionBefore =
                    compactionAnchorId === data.message.id;
                  return (
                    <div key={data.message.id}>
                      {showCompactionBefore && summarizationEvent && (
                        <CompactionSummary
                          content={summarizationEvent.content}
                          summarizedCount={summarizationEvent.cutoffIndex}
                        />
                      )}
                      <ChatMessage
                        message={data.message}
                        toolCalls={data.toolCalls}
                        isLoading={isLoading}
                        isStreaming={isLoading && isLastMessage && isAssistant}
                        threadId={threadId}
                        actionRequests={
                          isLastMessage ? actionRequests : undefined
                        }
                        submittedActionRequestKeys={submittedActionRequestKeys}
                        onActionRequestSubmitted={markActionRequestSubmitted}
                        reviewConfigsMap={
                          isLastMessage ? reviewConfigsMap : undefined
                        }
                        ui={messageUi}
                        stream={stream}
                        onResumeInterrupt={resumeInterrupt}
                        graphId={assistant?.graph_id}
                        onEditMessage={
                          runtime.agentRuntime !== "codex" &&
                          data.message.type === "human" && data.message.id
                            ? (content) =>
                                editMessage(data.message.id!, content)
                            : undefined
                        }
                        canEditMessage={
                          runtime.agentRuntime !== "codex" &&
                          !isLoading &&
                          !hasPendingInterrupt &&
                          data.message.type === "human" &&
                          Boolean(threadId && data.message.id)
                        }
                        onRegenerate={
                          runtime.agentRuntime !== "codex"
                            ? () => setRegenerateMessageId(data.message.id!)
                            : undefined
                        }
                        canRegenerate={
                          runtime.agentRuntime !== "codex" &&
                          !isLoading &&
                          !hasPendingInterrupt &&
                          Boolean(threadId && data.message.id) &&
                          !langGraphRegenerationBlockReason(
                            messages,
                            data.message.id ?? ""
                          )
                        }
                        regenerateDisabledReason={
                          !threadId
                            ? "会话尚未就绪。"
                            : isLoading || hasPendingInterrupt
                              ? "当前对话仍在运行。"
                              : langGraphRegenerationBlockReason(
                                    messages,
                                    data.message.id ?? ""
                                  ) ?? undefined
                        }
                        onForkMessage={forkMessage}
                        canForkMessage={
                          Boolean(threadId && data.message.id) &&
                          !isLoading &&
                          !isThreadLoading
                        }
                        forkDisabledReason={
                          !threadId
                            ? "会话尚未就绪。"
                            : isLoading || isThreadLoading
                              ? "请等待当前对话完成后再分叉。"
                              : undefined
                        }
                        responseVersions={
                          isAssistant
                            ? getResponseVersions(data.message)
                            : undefined
                        }
                        messageVersions={
                          data.message.type === "human"
                            ? getMessageVersions(data.message)
                            : undefined
                        }
                        autoApprove={autoApprove}
                        subAgentSteps={subAgentSteps}
                      />
                    </div>
                    );
                  })
                )}
                {summarizationEvent && !compactionAnchorId && (
                  <CompactionSummary
                    content={summarizationEvent.content}
                    summarizedCount={summarizationEvent.cutoffIndex}
                  />
                )}
                {runtime.agentRuntime === "codex" && actionRequests.length > 0 && (
                  <CodexApprovalCard
                    requests={actionRequests}
                    isLoading={false}
                    onDecision={(approvalId, decision) => {
                      void resumeInterrupt({ approvalId, decision });
                    }}
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex-shrink-0 bg-transparent">
          {questionCardQuestions && (
            <div className="relative z-20 mx-auto mb-2 w-[calc(100%-16px)] max-w-[960px] px-2 sm:w-[calc(100%-24px)]">
              <QuestionCard
                questions={questionCardQuestions}
                onSubmit={handleAskUserSubmit}
                onCancel={handleAskUserCancel}
                // the turn stays "loading" while the agent WAITS for these very
                // answers — gating the options on isLoading would deadlock the
                // card. submission state is already handled inside QuestionCard.
                isLoading={false}
              />
            </div>
          )}
          <AnimatePresence initial={false}>
          {queuedMessages.length > 0 && (
            <motion.div
              key="queued-messages-card"
              aria-label="排队消息"
              initial={
                queueReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 14, scale: 0.98 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                queueReducedMotion
                  ? { opacity: 0, transition: { duration: 0.12 } }
                  : { opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.18, ease: "easeOut" } }
              }
              transition={{ type: "spring", stiffness: 520, damping: 38 }}
              className="relative mx-auto -mb-4 w-[calc(100%-16px)] max-w-[960px] px-2 sm:w-[calc(100%-24px)]"
            >
              <div className="rounded-b-lg rounded-t-2xl border border-border bg-background pb-5 pt-1 shadow-sm">
                <button
                  type="button"
                  onClick={() => setQueuedListExpanded((open) => !open)}
                  aria-expanded={queuedListExpanded}
                  aria-label={queuedListExpanded ? "折叠排队消息" : "展开排队消息"}
                  className="flex w-full items-center justify-between px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    {queuedListExpanded ? (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronUp className="size-3.5" aria-hidden="true" />
                    )}
                    排队中
                  </span>
                  <span className="tabular-nums text-muted-foreground/80" data-testid="queue-counter">
                    {queueBatchCursor}/{queueBatchTotal}
                  </span>
                </button>
                <AnimatePresence initial={false}>
                {queuedListExpanded && queuedMessages.map((q, index) => {
                  const editBlocked =
                    input.trim().length > 0 || pendingFiles.length > 0;
                  return (
                    <motion.div
                      key={q.id}
                      layout="position"
                      initial={
                        queueReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: 10, scale: 0.98 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={
                        queueReducedMotion
                          ? { opacity: 0, transition: { duration: 0.12 } }
                          : { opacity: 0, x: -24, scale: 0.96, transition: { duration: 0.22, ease: "easeOut" } }
                      }
                      transition={{ type: "spring", stiffness: 520, damping: 38 }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={() => dropQueuedMessage(q.id)}
                      className="relative flex min-h-11 items-start gap-1.5 px-2 py-2 text-sm sm:gap-2 sm:px-3"
                    >
                      <button
                        type="button"
                        draggable
                        onDragStart={(event) => {
                          draggedQueuedMessageIdRef.current = q.id;
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData(
                            "text/plain",
                            String(q.id)
                          );
                        }}
                        onDragEnd={() => {
                          draggedQueuedMessageIdRef.current = null;
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowUp" && index > 0) {
                            event.preventDefault();
                            moveQueuedMessage(q.id, -1);
                          }
                          if (
                            event.key === "ArrowDown" &&
                            index < queuedMessages.length - 1
                          ) {
                            event.preventDefault();
                            moveQueuedMessage(q.id, 1);
                          }
                        }}
                        aria-label={`调整第 ${index + 1} 条排队消息的顺序，共 ${
                          queuedMessages.length
                        } 条`}
                        title="拖动调整顺序，或使用方向键"
                        className="mt-0.5 inline-flex size-5 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                      >
                        <GripVertical
                          className="size-3.5"
                          aria-hidden="true"
                        />
                      </button>
                      <CornerDownRight
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="line-clamp-2 whitespace-pre-wrap break-words pt-0.5 text-foreground">
                          {q.text}
                        </span>
                        {q.files.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Paperclip
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                            {q.files.length} 个文件
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => steerQueuedMessage(q.id)}
                          aria-label="将此消息设为下一条优先发送"
                          title="不中断当前轮次，并在下一轮优先发送"
                          className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <CornerDownRight
                            className="size-3.5"
                            aria-hidden="true"
                          />
                          <span className="hidden sm:inline">优先发送</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQueuedMessage(q.id)}
                          aria-label="移除排队消息"
                          title="从队列中移除"
                          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Trash2
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        </button>
                        <details
                          className="group/menu relative"
                          onBlur={(event) => {
                            if (
                              !event.currentTarget.contains(event.relatedTarget)
                            ) {
                              event.currentTarget.removeAttribute("open");
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              event.currentTarget.removeAttribute("open");
                              event.currentTarget
                                .querySelector("summary")
                                ?.focus();
                            }
                          }}
                        >
                          <summary
                            aria-label="更多排队消息操作"
                            title="更多操作"
                            className="inline-flex size-7 cursor-pointer list-none items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
                          >
                            <Ellipsis
                              className="size-4"
                              aria-hidden="true"
                            />
                          </summary>
                          <div className="absolute right-0 top-8 z-30 min-w-40 rounded-xl border border-border bg-background p-1.5 shadow-lg">
                            <button
                              type="button"
                              onClick={() => editQueuedMessage(q.id)}
                              disabled={editBlocked}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Pencil
                                className="size-4"
                                aria-hidden="true"
                              />
                              编辑消息
                            </button>
                            <button
                              type="button"
                              onClick={clearQueuedMessages}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <ListX
                                className="size-4"
                                aria-hidden="true"
                              />
                              清空队列
                            </button>
                          </div>
                        </details>
                      </div>
                    </motion.div>
                  );
                })}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
          </AnimatePresence>
          <div
            className={cn(
              "relative z-10 mx-auto mb-2 flex w-[calc(100%-16px)] max-w-[960px] flex-shrink-0 flex-col overflow-visible rounded-[1.4rem] border border-white/50 bg-background/80 shadow-xl shadow-black/5 backdrop-blur-2xl transition-colors duration-200 ease-in-out dark:border-white/10 dark:shadow-black/30 sm:mb-4 sm:w-[calc(100%-24px)]",
              "focus-within:border-[var(--brand)]/35 focus-within:ring-2 focus-within:ring-[var(--brand)]/20"
            )}
          >
            {
              <div className="flex max-h-60 flex-col overflow-y-auto rounded-t-[1.35rem] border-b border-border/70 bg-sidebar/80 empty:hidden sm:max-h-72">
                {!metaOpen && (
                  <>
                    {(() => {
                      const activeTask = todos.find(
                        (t: TodoItem) => t.status === "in_progress"
                      );

                      const totalTasks = todos.length;
                      const remainingTasks =
                        totalTasks - groupedTodos.pending.length;
                      const isCompleted = totalTasks === remainingTasks;

                      const tasksTrigger = (() => {
                        if (!hasTasks) return null;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              setMetaOpen((prev) =>
                                prev === "tasks" ? null : "tasks"
                              )
                            }
                            className="grid w-full cursor-pointer grid-cols-[auto_auto_1fr] items-center gap-2.5 px-3 py-2.5 text-left sm:px-4"
                            aria-expanded={metaOpen === "tasks"}
                          >
                            {(() => {
                              if (isCompleted) {
                                return [
                                  <CheckCircle
                                    key="icon"
                                    size={16}
                                    className="text-[var(--color-success)]"
                                  />,
                                  <span
                                    key="label"
                                    className="ml-[1px] min-w-0 truncate text-sm"
                                  >
                                    所有任务已完成
                                  </span>,
                                ];
                              }

                              if (activeTask != null) {
                                return [
                                  <div key="icon">
                                    {getStatusIcon(activeTask.status)}
                                  </div>,
                                  <span
                                    key="label"
                                    className="ml-[1px] min-w-0 truncate text-sm"
                                  >
                                    任务{" "}
                                    {totalTasks - groupedTodos.pending.length} /{" "}
                                    {totalTasks}
                                  </span>,
                                  <span
                                    key="content"
                                    className="min-w-0 gap-2 truncate text-sm text-muted-foreground"
                                  >
                                    {activeTask.content}
                                  </span>,
                                ];
                              }

                              return [
                                <Circle
                                  key="icon"
                                  size={16}
                                  className="text-[var(--color-text-tertiary)]"
                                />,
                                <span
                                  key="label"
                                  className="ml-[1px] min-w-0 truncate text-sm"
                                >
                                  任务{" "}
                                  {totalTasks - groupedTodos.pending.length} /{" "}
                                  {totalTasks}
                                </span>,
                              ];
                            })()}
                          </button>
                        );
                      })();

                      const filesTrigger = (() => {
                        if (!hasFiles) return null;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              setMetaOpen((prev) =>
                                prev === "files" ? null : "files"
                              )
                            }
                            className="flex flex-shrink-0 cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm sm:px-4"
                            aria-expanded={metaOpen === "files"}
                          >
                            <FileIcon size={16} />
                            文件（状态）
                            <span className="h-4 min-w-4 rounded-full bg-[var(--brand-solid)] px-0.5 text-center text-[10px] leading-[16px] text-[var(--brand-foreground)]">
                              {Object.keys(files).length}
                            </span>
                          </button>
                        );
                      })();

                      if (!hasTasks && !hasFiles) return null;

                      return (
                        <div className="flex items-center">
                          <div className="min-w-0 flex-1">{tasksTrigger}</div>
                          {filesTrigger}
                        </div>
                      );
                    })()}
                  </>
                )}

                {metaOpen && (
                  <>
                    <div className="sticky top-0 flex items-stretch bg-sidebar text-sm">
                      {hasTasks && (
                        <button
                          type="button"
                          className="py-2.5 pr-4 first:pl-3 aria-expanded:font-semibold sm:first:pl-4"
                          onClick={() =>
                            setMetaOpen((prev) =>
                              prev === "tasks" ? null : "tasks"
                            )
                          }
                          aria-expanded={metaOpen === "tasks"}
                        >
                          任务
                        </button>
                      )}
                      {hasFiles && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-2 py-2.5 pr-4 first:pl-3 aria-expanded:font-semibold sm:first:pl-4"
                          onClick={() =>
                            setMetaOpen((prev) =>
                              prev === "files" ? null : "files"
                            )
                          }
                          aria-expanded={metaOpen === "files"}
                        >
                          文件（状态）
                          <span className="h-4 min-w-4 rounded-full bg-[var(--brand-solid)] px-0.5 text-center text-[10px] leading-[16px] text-[var(--brand-foreground)]">
                            {Object.keys(files).length}
                          </span>
                        </button>
                      )}
                      <button
                        aria-label="关闭"
                        className="flex-1"
                        onClick={() => setMetaOpen(null)}
                      />
                    </div>
                    <div
                      ref={tasksContainerRef}
                      className="px-3 sm:px-4"
                    >
                      {metaOpen === "tasks" &&
                        Object.entries(groupedTodos)
                          .filter(([_, todos]) => todos.length > 0)
                          .map(([status, todos]) => (
                            <div
                              key={status}
                              className="mb-4"
                            >
                              <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-tertiary">
                                {
                                  {
                                    pending: "待处理",
                                    in_progress: "进行中",
                                    completed: "已完成",
                                  }[status]
                                }
                              </h3>
                              <div className="grid grid-cols-[auto_1fr] gap-3 rounded-sm p-1 pl-0 text-sm">
                                {todos.map((todo: TodoItem, index: number) => (
                                  <Fragment
                                    key={`${status}_${todo.id}_${index}`}
                                  >
                                    {getStatusIcon(todo.status, "mt-0.5")}
                                    <span className="break-words text-inherit">
                                      {todo.content}
                                    </span>
                                  </Fragment>
                                ))}
                              </div>
                            </div>
                          ))}

                      {metaOpen === "files" && (
                        <div className="mb-6">
                          <FilesPopover
                            files={files}
                            setFiles={setFiles}
                            editDisabled={
                              isLoading === true || interrupt !== undefined
                            }
                          />
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            }
            {codexGoal && (
              <div className="flex items-start justify-between gap-3 border-b border-border px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">
                    目标 · {goalStatusText(codexGoal.status)}
                  </div>
                  <div className="mt-0.5 truncate text-muted-foreground" title={String(codexGoal.objective || "")}>
                    {String(codexGoal.objective || "")}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    已用 {Number(codexGoal.tokensUsed || 0).toLocaleString()} tokens
                    {codexGoal.tokenBudget ? ` / 预算 ${Number(codexGoal.tokenBudget).toLocaleString()}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {codexGoal.status === "active" && (
                    <button type="button" onClick={() => void executeGoalAction("pause")} className="rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground">暂停</button>
                  )}
                  {codexGoal.status === "paused" && (
                    <button type="button" onClick={() => void executeGoalAction("resume")} className="rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground">恢复</button>
                  )}
                  <button type="button" onClick={() => void executeGoalAction("clear")} className="rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground">清除</button>
                </div>
              </div>
            )}
            {autoApprove && (
              <div
                aria-live="polite"
                className="flex items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
              >
                <span className="flex items-center gap-1.5">
                  <TriangleAlert
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  工具操作将不经审批直接运行。
                </span>
                <button
                  type="button"
                  onClick={turnOffAutoApprove}
                  className="shrink-0 rounded px-2 py-1 font-semibold transition-colors hover:bg-amber-200 focus-visible:ring-2 focus-visible:ring-amber-700 dark:hover:bg-amber-900"
                >
                  关闭
                </button>
              </div>
            )}
            {runningAgents > 0 && onShowAgents && (
              <div className="flex items-center gap-1.5 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={onShowAgents}
                  title={`${runningAgents} 个后台 Agent 正在运行，点击查看`}
                  aria-label={`查看 ${runningAgents} 个正在运行的后台 Agent`}
                  className="ml-auto flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 font-medium text-[var(--brand)] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className="size-2 animate-pulse rounded-full bg-[var(--color-warning)]"
                    aria-hidden="true"
                  />
                  {runningAgents} 个 Agent
                </button>
              </div>
            )}
            {!canSend && (
              <div role="status" className="flex items-start justify-between gap-3 px-4 py-2 text-sm text-muted-foreground">
                <span className="min-w-0 flex-1">
                  {runtime.maintenance ? '正在应用连接设置…' : runtime.agent?.state === 'failed'
                    ? `智能体初始化失败${runtime.agent.errorType ? `（${runtime.agent.errorType}）` : ''}。${runtime.agent.failureHint ?? '模型配置可能已保存，但当前后端进程仍使用启动时的配置。'}可重试初始化，或重新保存模型配置/重启本地服务。`
                    : `${runtime.backendReady ? '智能体准备中，可先编辑草稿' : '本地服务准备中，可先编辑草稿'} · ${Math.floor(runtime.elapsedMs / 1000)} 秒`}
                </span>
                {runtime.agent?.state === 'failed' && !runtime.maintenance && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    disabled={retryingAgentInitialization}
                    onClick={() => void retryAgentInitialization()}
                  >
                    {retryingAgentInitialization ? "重试中…" : "重试初始化"}
                  </Button>
                )}
              </div>
            )}
            {failure && (
              <div role="alert" className="border-b border-border px-4 py-3 text-sm">
                <p>任务失败，等待处理。</p>
                <details><summary>错误详情</summary><p className="break-words">{failure.message}</p></details>
                {failure.recoverable && <Button type="button" size="sm" disabled={!canSend || isLoading} onClick={recoverFailedRun}>从失败检查点继续</Button>}
              </div>
            )}
            <ComposerPrimitive.Root className="flex flex-col">
              {activeComposerTrigger && (
                <ComposerCommandMenu
                  items={commandItems}
                  activeIndex={Math.min(commandMenuIndex, Math.max(commandItems.length - 1, 0))}
                  onActiveIndexChange={setCommandMenuIndex}
                  onSelect={selectComposerCommand}
                />
              )}
              <PendingAnnotationsBar
                sendDisabled={!canSend || submitDisabled || isUploadingFiles}
                composerText={input}
              />
              {pendingFiles.length > 0 && (
                <div
                  aria-label="已附加文件"
                  className="flex flex-wrap gap-2 border-b border-border px-3 py-2"
                >
                  {pendingFiles.map((file) => (
                    <span
                      key={file.path}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted px-2 py-1 text-xs text-foreground"
                    >
                      <FileIcon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span
                        className="max-w-48 truncate"
                        title={file.path}
                      >
                        {file.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePendingFile(file.path)}
                        aria-label={`从此消息中移除 ${file.name}`}
                        title={`从此消息中移除 ${file.name}`}
                        className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X
                          className="size-3.5"
                          aria-hidden="true"
                        />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="调整输入框高度"
                title="上下拖动调整输入框高度"
                onPointerDown={handleComposerResizeStart}
                onPointerMove={handleComposerResizeMove}
                onPointerUp={handleComposerResizeEnd}
                onPointerCancel={handleComposerResizeEnd}
                className="group flex h-3 shrink-0 cursor-row-resize touch-none select-none items-center justify-center"
              >
                <span
                  aria-hidden="true"
                  className="h-0.5 w-12 rounded-full bg-border transition-colors group-focus-within:bg-[var(--brand)] group-hover:bg-[var(--brand)]"
                />
              </div>
              <ComposerPrimitive.Input
                render={<textarea />}
                ref={textareaRef}
                onKeyDown={handleKeyDown}
                onChange={(event) => setComposerCaret(event.target.selectionStart ?? event.target.value.length)}
                onSelect={(event) => setComposerCaret(event.currentTarget.selectionStart ?? event.currentTarget.value.length)}
                onClick={(event) => setComposerCaret(event.currentTarget.selectionStart ?? event.currentTarget.value.length)}
                aria-label="消息"
                disabled={hasPendingInterrupt}
                submitMode="enter"
                addAttachmentOnPaste={false}
                unstable_focusOnRunStart={false}
                unstable_focusOnScrollToBottom={false}
                unstable_focusOnThreadSwitched={false}
                placeholder={
                  hasPendingInterrupt
                    ? "请先响应上方请求以继续…"
                    : isThreadLoading
                    ? "正在准备会话，完成后即可发送…"
                    : isLoading
                    ? "输入后续消息，将在当前轮次完成后发送…"
                    : "向金乌提问……"
                }
                className="font-inherit max-h-[45vh] min-h-11 w-full flex-none resize-none overflow-y-auto border-0 bg-transparent px-3.5 pb-2 pt-2.5 text-sm leading-6 text-foreground outline-none placeholder:text-tertiary focus:border-transparent focus:shadow-none focus:outline-none focus:ring-0 focus:ring-offset-0 disabled:cursor-not-allowed sm:px-4"
                style={{ height: composerHeight }}
                rows={2}
              />
              <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1.5 sm:px-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1">
                  <input
                    ref={uploadInputRef}
                    type="file"
                    multiple
                    onChange={handleFilesSelected}
                    disabled={
                      !assistant || hasPendingInterrupt || isUploadingFiles
                    }
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    disabled={
                      !assistant || hasPendingInterrupt || isUploadingFiles
                    }
                    aria-label="上传文件到工作区"
                    title="上传文件到工作区（单个文件最大 50 MB）"
                    className="inline-flex size-7 items-center justify-center rounded-full border border-border/70 bg-background/60 text-muted-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-accent/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus
                      className="size-3.5"
                      aria-hidden="true"
                    />
                  </button>
                  {currentModel && (
                    <div className="relative">
                      <button
                        type="button"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => setModelPickerOpen((open) => !open)}
                        title={`当前模型：${currentModel.name}${currentModel.provider ? `（${currentModel.provider}）` : ""}。点击更改`}
                        aria-label="更改当前会话的模型"
                        aria-haspopup="dialog"
                        aria-expanded={modelPickerOpen}
                        className="inline-flex h-7 min-w-0 max-w-[min(12rem,42vw)] items-center gap-1 rounded-full border border-border/70 bg-background/60 px-2 text-xs text-muted-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-accent/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ModelTriggerIcon model={currentModel} />
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {currentModel.name}
                        </span>
                        <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
                      </button>
                      <ModelPickerDialog
                        open={modelPickerOpen}
                        onOpenChange={setModelPickerOpen}
                        models={pickerModels}
                        activeModel={
                          modelOverride ??
                          (modelRegistry.defaultEntry
                            ? {
                                model: modelRegistry.defaultEntry.name,
                                ...(modelRegistry.defaultEntry.provider
                                  ? { model_provider: modelRegistry.defaultEntry.provider }
                                  : {}),
                              }
                            : null)
                        }
                        defaultModel={
                          modelRegistry.defaultEntry
                            ? {
                                model: modelRegistry.defaultEntry.name,
                                ...(modelRegistry.defaultEntry.provider
                                  ? { model_provider: modelRegistry.defaultEntry.provider }
                                  : {}),
                              }
                            : null
                        }
                        canReset={Boolean(modelOverride)}
                        loading={modelRegistryLoading}
                        error={modelRegistryError}
                        onSelect={selectManagedModel}
                        onReset={resetManagedModel}
                      />
                    </div>
                  )}
                  <CodingPlanUsageIndicator
                    activeProvider={modelOverride?.model_provider}
                    activeModel={modelOverride?.model ?? modelRegistry.defaultEntry?.name ?? null}
                  />
                  <div ref={autoApproveMenuRef} className="relative">
                    <button
                      type="button"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => setAutoApproveMenuOpen((open) => !open)}
                      aria-pressed={autoApprove}
                      aria-haspopup="menu"
                      aria-expanded={autoApproveMenuOpen}
                      title="选择当前会话的工具审批模式"
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium shadow-sm backdrop-blur-md transition-colors",
                        autoApprove
                          ? "border-amber-500/60 bg-amber-500/90 text-white hover:bg-amber-600"
                          : "border-border/70 bg-background/60 text-muted-foreground hover:bg-accent/80 hover:text-foreground"
                      )}
                    >
                      <ShieldCheck
                        className="size-3.5"
                        aria-hidden="true"
                      />
                      <span className="hidden min-[360px]:inline">
                        {autoApprove ? "自动批准" : "手动批准"}
                      </span>
                    </button>
                    {autoApproveMenuOpen && (
                      <div
                        role="menu"
                        aria-label="工具审批模式"
                        className="absolute bottom-full left-0 z-50 mb-2 w-72 overflow-hidden rounded-2xl border border-white/50 bg-background/85 p-1.5 shadow-2xl shadow-black/10 backdrop-blur-2xl dark:border-white/10 dark:shadow-black/40"
                      >
                        <div className="px-2.5 pb-1.5 pt-2 text-xs font-medium text-muted-foreground">
                          工具审批模式
                        </div>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={!autoApprove}
                          onClick={() => {
                            turnOffAutoApprove();
                            setAutoApproveMenuOpen(false);
                          }}
                          className="grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span>
                            <span className="block text-sm font-medium text-foreground">手动批准</span>
                            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                              每个工具操作都需要你确认
                            </span>
                          </span>
                          {!autoApprove && <Check className="size-4 text-[var(--brand)]" aria-hidden="true" />}
                        </button>
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={autoApprove}
                          onClick={() => {
                            enableAutoApprove();
                            setAutoApproveMenuOpen(false);
                          }}
                          className="grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span>
                            <span className="block text-sm font-medium text-foreground">自动批准</span>
                            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                              当前会话中的工具操作不再逐项确认
                            </span>
                          </span>
                          {autoApprove && <Check className="size-4 text-amber-600" aria-hidden="true" />}
                        </button>
                        <div className="mx-1.5 mb-1 mt-1.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/15 px-2.5 py-2 text-xs leading-5 text-amber-900 dark:text-amber-100">
                          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>自动批准仅对当前研究会话生效；请只在信任当前任务和环境时启用。</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <ContextUsageIndicator
                    usage={contextUsage}
                    canCompact={Boolean(threadId && compactThread && !isLoading)}
                    onCompact={
                      threadId && compactThread
                        ? () => {
                            void compactThread()
                              .then(() =>
                                toast.success("已开始压缩当前会话上下文。")
                              )
                              .catch((error: unknown) =>
                                toast.error(
                                  error instanceof Error
                                    ? error.message
                                    : "无法压缩上下文。"
                                )
                              );
                          }
                        : undefined
                    }
                  />
                  {isLoading ? (
                    <ComposerPrimitive.Cancel
                      disabled={isStopping}
                      aria-label={isStopping ? "正在停止生成" : "停止生成"}
                      className="inline-flex size-9 items-center justify-center rounded-full bg-foreground p-0 text-background shadow-sm transition-all hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Square size={12} fill="currentColor" />
                    </ComposerPrimitive.Cancel>
                  ) : (
                    <ComposerSendButton
                      canSend={canSend}
                      submitDisabled={submitDisabled}
                      isUploadingFiles={isUploadingFiles}
                      onSubmit={() => submitMessageText(input)}
                    />
                  )}
                </div>
              </div>
            </ComposerPrimitive.Root>
          </div>
        </div>
      </div>
        </AssistantRuntimeProvider>
        </ChatFeedbackProvider>
      </GenuiProvider>
    );
  }
);

ChatInterface.displayName = "ChatInterface";
