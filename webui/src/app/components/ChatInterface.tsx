"use client";

import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  Fragment,
  type ReactNode,
} from "react";
import Link from "next/link";
import { ConversationArtifacts } from "./artifacts/ConversationArtifacts";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { ArrowUp, Check, ChevronDown, ChevronUp, Circle, CircleCheck as CheckCircle, Clock, CornerDownRight, File as FileIcon, FolderOpen, GripVertical, ListX, LoaderCircle, MoreHorizontal as Ellipsis, PanelRightClose, PanelRightOpen, Paperclip, Pencil, Plus, Settings, ShieldCheck, Sparkles, Square, Trash as Trash2, TriangleAlert, X } from "@/components/kubai-icons";
import { CodexAssistantThread } from "@/app/components/CodexAssistantThread";
import {
  getAppendMessageText,
  useCodexAssistantRuntime,
} from "@/lib/useCodexAssistantRuntime";
import { CodexApprovalCard } from "@/app/components/CodexApprovalCard";
import { ResearchModeReviewCard } from "@/app/components/ResearchModeReviewCard";
import {
  ComposerCommandMenu,
  type ComposerMenuItem,
} from "@/app/components/ComposerCommandMenu";
import {
  getComposerTrigger,
  goalCommandPrefix,
  hasExpertMention,
  infoCommandPattern,
  parseSwarmCommand,
  replaceComposerRange,
  swarmCommandPrefix,
} from "@/lib/composerCommands";
import type { WorkspaceMentionFile } from "@/lib/workspaceFileMentions";
import { hasFileTransfer, transferredFiles } from "@/lib/composerFiles";
import { useProjectExperts } from "@/app/hooks/useProjectExperts";
import { useComposerUploads, type UploadedWorkspaceFile } from "@/app/hooks/useComposerUploads";
import { GenuiProvider } from "@/app/components/GenuiProvider";
import { ResearchDashboard } from "@/app/components/ResearchDashboard";
import type { AskUserQuestion } from "@/app/components/AskUserInterrupt";
import { QuestionCard } from "@/app/components/QuestionCard";
import type {
  TodoItem,
  ActionRequest,
} from "@/app/types/types";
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
  DEFAULT_PROJECT_ID,
  getActiveProjectId,
  projectIdFromWorkspacePath,
} from "@/lib/projectSelection";
import { type ProjectItem, useActiveProjectId, useProjects } from "@/app/hooks/useProjects";
import { generateAutomaticThreadTitle, useThreads } from "@/app/hooks/useThreads";
import { stripSwarmPrefix } from "@/lib/taskLink";
import { useStickToBottom } from "use-stick-to-bottom";
import { FilesPopover } from "@/app/components/TasksFilesSidebar";
import { useQueryState } from "nuqs";
import { toast } from "sonner";
import { fileTab } from "../hooks/useSidebarFiles";
import { WorkspaceFileDialog } from "@/app/components/WorkspaceFileDialog";
import { MemoryFileDialog, MemoryMarkdownPreview } from "@/app/components/MemoryFileDialog";
import { MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import { FILE_LINK_EVENT, isMarkdownFile, type FileLinkEventDetail } from "@/lib/fileLink";
import {
  parseModelCommand,
  type ModelOverride,
} from "@/lib/modelCommand";
import { useAvailableModels } from "@/app/hooks/useAvailableModels";
import { CHATGPT } from "@/lib/chatgpt";
import { CodingPlanUsageIndicator } from "@/app/components/CodingPlanUsageIndicator";
import { ContextUsageIndicator } from "@/app/components/ContextUsageIndicator";
import { computeContextUsage } from "@/lib/contextUsage";
import { ModelPickerDialog, type ManagedModelOption } from "@/app/components/ModelPickerDialog";
import { canonicalProvider, isScopedModel } from "@/lib/modelAccounts";
import { BrandLogoSvg, modelBrandIcon } from "@/lib/providerIcons";
import { getConfig } from "@/lib/config";
import {
  codexRegenerationBlockReason,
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
import { ChatAttachment } from "@/app/components/ChatAttachment";
import { PaperReferenceCard } from "@/app/components/PaperReferenceCard";
import { SolarDataReference } from "@/app/components/solar/SolarDataReference";
import type { DailyPaper } from "@/lib/dailyPapers";
import { formatResearchMessage, splitResearchMessage, type ChatDraft, type ObjectMention } from "@/lib/researchMessage";
import { ObjectMentions } from "./ObjectMentions";
import { useComposerMentions, useObjectMentions } from "@/app/hooks/useComposerMentions";
import { solarFile, solarQuestions, type SolarReference } from "@/lib/solarData";
import { ImageLightbox } from "@/app/components/ImageLightbox";
import { BackgroundCommandFloat } from "@/components/trace/BackgroundCommandFloat";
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
  | { view: "tasks" }
  | { view: "workspace" }
  | { view: "projects" };

export interface ProjectPrompt {
  projectId: string;
  text: string;
  files?: File[];
  mentions?: ObjectMention[];
  onConsumed: () => void;
}

interface ChatInterfaceProps {
  initialDraft?: ChatDraft | ProjectPrompt;
  // Open the Agents board from the composer's running indicator.
  onShowAgents?: () => void;
  // Navigate to a memory tab / the schedule view from the empty-state dashboard.
  onNavigate?: (target: DashboardNavTarget) => void;
  // Open a pinned thread from the empty-state dashboard.
  onOpenThread?: (id: string) => void;
  onOpenProjectHome: (projectId: string) => void;
  // Toggle the file browser in the right workspace drawer.
  onToggleWorkspace?: () => void;
  workspaceOpen?: boolean;
  // Mirrors ChatSurface visibility: false while another view (e.g. the task
  // workspace) covers the canvas. The welcome dashboard pauses its fetches
  // while hidden and refreshes when the chat becomes visible again, so task
  // counts reflect edits made in the other view.
  visible?: boolean;
  botView?: boolean;
  // Replace the default welcome dashboard (used by the 金乌 bot view).
  emptyState?: ReactNode;
  // Expose composer control to the surrounding view (bot empty-state prompts).
  onComposerReady?: (api: { setText: (text: string) => void; focus: () => void } | null) => void;
  // Register a "submit a message on THIS (main) thread" function up to page so
  // the Agents board can loop an async result back to the main agent. Returns
  // false if the main chat is mid-run (can't take a turn). Cleared on unmount.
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

function ComposerTextarea({
  commandItems,
  ...props
}: React.ComponentPropsWithRef<"textarea"> & { commandItems: ComposerMenuItem[] }) {
  const feedback = useChatFeedback();
  const backdrop = useRef<HTMLDivElement>(null);
  const text = typeof props.value === "string" ? props.value : "";
  const input = text.trim();
  let command = swarmCommandPrefix.exec(input)?.[0];
  if (!command && !hasPendingFeedback(feedback)) {
    command =
      goalCommandPrefix.exec(input)?.[0] ?? infoCommandPattern.exec(input)?.[0];
    if (!command && parseModelCommand(input)) command = "/model";
  }
  // Menu-only actions count only while an exact, enabled option is offered.
  if (!command && commandItems.some(({ disabled, id }) => !disabled && id === input)) {
    command = input;
  }

  // Paint only the backing behind the token. The native textarea still draws
  // all visible text, the caret, selections and IME composition.
  const layout = "py-2.5 pl-4 pr-1 text-base leading-6";
  return (
    <div className="relative min-w-0 flex-1 overflow-hidden">
      <div
        ref={backdrop}
        aria-hidden="true"
        className={cn(
          layout,
          "pointer-events-none absolute inset-0 select-none whitespace-pre-wrap break-words text-transparent forced-colors:hidden"
        )}
      >
        {command && (
          <>
            {text.slice(0, text.length - text.trimStart().length)}
            <span
              data-jw-composer-command
              className="-ml-0.5 rounded-[5px] bg-blue-500/20 py-px pl-0.5 pr-px ring-1 ring-blue-500/50 dark:bg-blue-500/40 dark:ring-blue-300/70"
            >
              {command}
            </span>
          </>
        )}
      </div>
      <textarea
        {...props}
        className={cn(layout, "relative block", props.className)}
        onScroll={({ currentTarget }) => {
          if (backdrop.current) {
            backdrop.current.style.transform = `translateY(${-currentTarget.scrollTop}px)`;
          }
        }}
      />
    </div>
  );
}

function ComposerSendButton({
  canSend,
  submitDisabled,
  isUploadingFiles,
  emptySwarm,
  onSubmit,
}: {
  canSend: boolean;
  submitDisabled: boolean;
  isUploadingFiles: boolean;
  emptySwarm: boolean;
  onSubmit: () => void;
}) {
  const feedback = useChatFeedback();
  // With quotes/annotations waiting, the plain submit button must go through the
  // feedback-aware path (buildFeedbackMessage) or the pending items would be
  // silently left behind for a later turn.
  const hasFeedback = hasPendingFeedback(feedback);
  const disabled = !canSend || submitDisabled || isUploadingFiles;
  const sendClassName = "inline-flex items-center justify-center rounded-full p-0 transition-all enabled:active:scale-95 disabled:cursor-not-allowed";
  const arrow = <ArrowUp size={23} />;

  if (hasFeedback || emptySwarm) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onSubmit}
        data-jw-composer-send="true"
        aria-label="发送消息"
        className={sendClassName}
      >
        {arrow}
      </button>
    );
  }

  return (
    <ComposerPrimitive.Send
      disabled={disabled}
      aria-label="发送消息"
      className={sendClassName}
    >
      {arrow}
    </ComposerPrimitive.Send>
  );
}

// A message typed while the agent is busy. It waits in the queue and is sent
// verbatim (append-only — never replaces what's already in the thread) once the
// current turn finishes or is stopped. Each carries its own attached files.
interface QueuedMessage {
  id: number;
  text: string;
  files: UploadedWorkspaceFile[];
  solar?: SolarReference;
  paper?: DailyPaper;
  mentions?: ObjectMention[];
  threadId: string | null;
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

const ChatThreadTitle = React.memo(function ChatThreadTitle({
  threadId,
  projects,
  boundProjectId,
  onOpenProjectHome,
}: {
  threadId: string;
  projects: ProjectItem[];
  boundProjectId: string | null;
  onOpenProjectHome: (projectId: string) => void;
}) {
  const { data } = useThreads({ loadAll: true, untilThreadId: threadId, watchTitles: true });
  const thread = data?.flat().find(item => item.id === threadId && item.kind === "chat");
  if (!thread?.title) return null;
  const displayTitle = stripSwarmPrefix(thread.title);

  // The URL may still name a previously visited project. Match the history sidebar.
  const projectId = projectIdFromWorkspacePath(thread.cwd) ?? boundProjectId;
  const projectName = projects.find(project => project.id === projectId)?.name ?? projectId;

  return (
    <div className="chat-thread-title flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium">
      {projectId && (
        <>
          <Link
            href={`/?view=project&projectId=${encodeURIComponent(projectId)}`}
            prefetch={false}
            onNavigate={event => {
              event.preventDefault();
              onOpenProjectHome(projectId);
            }}
            title={`打开课题主页：${projectName}`}
            className="max-w-[40%] shrink-0 truncate rounded-sm py-1 text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {projectName}
          </Link>
          <span aria-hidden="true" className="shrink-0 text-muted-foreground/60">/</span>
        </>
      )}
      <h2 className="min-w-0 truncate text-sm font-medium text-foreground/85" title={displayTitle}>
        {displayTitle}
      </h2>
    </div>
  );
});

export const CodexChatInterface = React.memo<ChatInterfaceProps>(
  ({
    initialDraft,
    onShowAgents,
    onNavigate,
    onOpenThread,
    onOpenProjectHome,
    onToggleWorkspace,
    workspaceOpen,
    visible,
    botView,
    emptyState,
    onComposerReady,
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
    const [threadId, setThreadId] = useQueryState("threadId");

    const [input, setInput] = useState("");
    const [solar, setSolar] = useState<SolarReference>();
    const [paper, setPaper] = useState<DailyPaper>();
    const { mentions, setMentions, addMention } = useObjectMentions();
    const emptySwarm = parseSwarmCommand(input) === "empty";
    const composerThreadRef = useRef(threadId);
    useEffect(() => {
      const previousThreadId = composerThreadRef.current;
      composerThreadRef.current = threadId;
      if (previousThreadId !== null && previousThreadId !== threadId) {
        setComposerText("");
      }
      if (previousThreadId !== threadId) {
        setSolar(undefined);
        setPaper(undefined);
        setMentions([]);
      }
    }, [setComposerText, setMentions, threadId]);
    const [composerHeight, setComposerHeight] = useState<number>();
    const [composerCaret, setComposerCaret] = useState(0);
    const [commandMenuIndex, setCommandMenuIndex] = useState(0);
    const [commandMenuClosedToken, setCommandMenuClosedToken] = useState<string | null>(null);
    const [codexCommandResult, setCodexCommandResult] = useState<{ title: string; text: string } | null>(null);
    const [draggingFiles, setDraggingFiles] = useState(false);
    const dragDepth = useRef(0);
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
    const [activeProjectId, selectActiveProject] = useActiveProjectId();
    const { projects, error: projectsError, isLoading: projectsLoading } = useProjects(true);
    const [projectMenuOpen, setProjectMenuOpen] = useState(false);
    const projectMenuRef = useRef<HTMLDivElement | null>(null);
    const boundProjectId = projectIdFromWorkspacePath(workspaceDir);
    const supportsExperts = !botView && !threadId?.startsWith("cronjob-");
    const roster = useProjectExperts(supportsExperts);
    const mentionNames = useMemo(
      () => new Set(roster?.map(expert => expert.name)),
      [roster]
    );
    const replyToExpert = useCallback((name: string) => {
      const draft = textareaRef.current?.value ?? "";
      if (!mentionNames.has(name)) return;
      if (draft.trimStart().startsWith("/")) {
        toast.info("当前草稿是命令，请先处理命令再回复专家。");
        return;
      }
      const mention = "@" + name;
      const next = draft.split(/\s+/).includes(mention)
        ? draft
        : (draft ? draft + (/\s$/.test(draft) ? "" : " ") : "") + mention + " ";
      setComposerText(next);
      setComposerCaret(next.length);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el?.value !== next) return;
        el.focus();
        el.setSelectionRange(next.length, next.length);
      });
    }, [mentionNames, setComposerText]);
    const displayedProjectId = boundProjectId ?? activeProjectId;
    const projectBindingFixed = Boolean(boundProjectId);
    const projectOptions = useMemo(
      () =>
        projects.length > 0
          ? projects
          : [
              {
                id: DEFAULT_PROJECT_ID,
                name: DEFAULT_PROJECT_ID,
                description: "",
                createdAt: "",
                runs: 0,
                isDefault: true,
              },
            ],
      [projects]
    );
    const displayedProjectLabel = useMemo(
      () =>
        projects.find((p) => p.id === displayedProjectId)?.name ??
        displayedProjectId,
      [displayedProjectId, projects]
    );
    useEffect(() => {
      if (projectBindingFixed) setProjectMenuOpen(false);
    }, [projectBindingFixed]);
    useEffect(() => {
      if (!projectMenuOpen) return;
      const onPointerDown = (event: PointerEvent) => {
        if (!projectMenuRef.current?.contains(event.target as Node)) {
          setProjectMenuOpen(false);
        }
      };
      document.addEventListener("pointerdown", onPointerDown);
      return () => document.removeEventListener("pointerdown", onPointerDown);
    }, [projectMenuOpen]);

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
    const sidebar = React.useContext(MarkdownSidebar);
    const openMarkdown = sidebar?.open;
    const tabbed = sidebar?.tabbed;
    const [workspaceFilePath, setWorkspaceFilePath] = useState<string | null>(
      null
    );
    const [memoryFilePath, setMemoryFilePath] = useState<string | null>(null);
    useEffect(() => {
      const onOpenFile = (e: Event) => {
        const detail = (e as CustomEvent<FileLinkEventDetail>).detail;
        if (!detail) return;
        if (openMarkdown && (isMarkdownFile(detail.path) || (tabbed && detail.kind !== "memory"))) {
          setWorkspaceFilePath(null);
          setMemoryFilePath(null);
          if (detail.kind === "memory") {
            openMarkdown(close => <MemoryMarkdownPreview path={detail.path} onClose={close} />,
              { key: "memory:" + detail.path, title: detail.path.split("/").pop() || detail.path, kind: "file" });
          } else {
            const source = detail.origin;
            if (source && !source.threadId) {
              toast.error("找不到此文件的来源会话。");
              return;
            }
            openMarkdown(close => <WorkspaceFileDialog
              inline linked path={detail.path} onClose={close}
              previewThreadId={source?.threadId ?? undefined}
              sourceRun={source?.sourceRun} sourceLabel={source?.sourceLabel}
              readOnly={source?.readOnly || visible === false}
            />, fileTab(source?.threadId ?? threadId, detail.path, source?.readOnly === false ? undefined : source?.sourceRun));
          }
        } else if (detail.kind === "memory") {
          setMemoryFilePath(detail.path);
        } else {
          setWorkspaceFilePath(detail.path);
        }
      };
      window.addEventListener(FILE_LINK_EVENT, onOpenFile);
      return () => window.removeEventListener(FILE_LINK_EVENT, onOpenFile);
    }, [openMarkdown, tabbed, threadId, visible]);
    // Auto-approve is per-thread and persisted (see lib/autoApprove): it follows
    // the conversation across view switches (Skills/Memory unmount this), thread
    // switches, and reloads. Seed from storage for whatever thread is active on
    // mount so returning from another view restores the right setting.
    const [autoApprove, setAutoApproveState] = useState(() =>
      getThreadAutoApprove(threadId)
    );
    const [autoApproveMenuOpen, setAutoApproveMenuOpen] = useState(false);
    const [retryingAgentInitialization, setRetryingAgentInitialization] = useState(false);
    const [modelPickerOpen, setModelPickerOpen] = useState(false);
    const modelTriggerRef = useRef<HTMLButtonElement>(null);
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
    const {
      getMessageBranches,
      messages,
      todos,
      files,
      setFiles,
      isLoading: running,
      outgoing,
      sending,
      clearOutgoing,
      isStopping,
      isThreadLoading,
      interrupt,
      reserveWorkspaceThreadId,
      sendMessage,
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
      summarizationEvent,
      modelOverride,
      setModelOverride,
      reasoningEffort,
      setReasoningEffort,
      canSend,
      runtime,
      failure,
      codexItems,
      codexTurnStatuses,
      codexActiveTurnId,
      codexTokenUsage,
    } = useChatContext();
    const isLoading = running || sending;
    const sendError = outgoing?.error;
    const { scrollRef, contentRef, scrollToBottom } = useStickToBottom({
      resize: outgoing ? "instant" : undefined,
    });
    const composerDockRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const viewport = scrollRef.current;
      const dock = composerDockRef.current;
      if (!viewport || !dock) return;
      // Growing drafts resize the regular viewport, not its observed content.
      // The floating Bot dock instead needs a spacer for the entire stack.
      const observer = new ResizeObserver(() => {
        const anchor = modelTriggerRef.current?.offsetParent ?? dock;
        const room = anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        if (botView) {
          viewport.style.setProperty("--bot-dock-height", `${dock.offsetHeight}px`);
        }
        dock.style.setProperty("--model-picker-room", `${room}px`);
        void scrollToBottom({ animation: "instant", preserveScrollPosition: true });
      });
      observer.observe(dock);
      observer.observe(viewport, { box: "border-box" });
      return () => {
        observer.disconnect();
        viewport.style.removeProperty("--bot-dock-height");
        dock.style.removeProperty("--model-picker-room");
      };
    }, [botView, scrollRef, scrollToBottom]);
    const getRegenerationBlockReason = useCallback(
      (messageId: string) => codexRegenerationBlockReason(codexItems, messageId, codexTurnStatuses),
      [codexItems, codexTurnStatuses]
    );
    // Picker source: only the provider-native models exposed by model
    // management. There is deliberately no static registry or curated fallback.
    const selectedProvider = canonicalProvider(modelOverride?.model_provider ?? modelRegistry.defaultEntry?.provider ?? undefined);
    const subscriptionThread = Boolean(threadId && selectedProvider === CHATGPT);
    const selectedAccount = modelRegistry.accounts?.find((account) => account.id === selectedProvider);
    const pickerModels = useMemo(() => {
      return modelRegistry.entries
        .filter((e) => {
          const provider = canonicalProvider(e.provider.toLowerCase());
          if (provider === CHATGPT) return !emptyState && (!threadId || subscriptionThread);
          if (subscriptionThread) return false;
          if (provider === "openai") return true;
          if (e.accountName || provider === "custom-openai") {
            return isScopedModel(e.name);
          }
          return false;
        })
        .map((e) => ({
          model: e.name,
          model_provider: e.provider,
          accountName: e.accountName,
        }));
    }, [modelRegistry.entries, threadId, subscriptionThread, emptyState]);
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
        return formatModel(modelOverride.model, selectedAccount?.name ?? modelOverride.model_provider);
      }
      if (modelRegistry.defaultEntry) {
        return formatModel(
          modelRegistry.defaultEntry.name,
          selectedAccount?.name ?? modelRegistry.defaultEntry.provider ?? undefined
        );
      }
      if (pickerModels.length) return { name: "选择模型", provider: null };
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
      return !threadId && !emptyState ? { name: "连接模型", provider: null } : null;
    }, [
      messages,
      threadId,
      emptyState,
      modelOverride,
      modelRegistry.defaultEntry,
      selectedAccount,
      pickerModels,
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
    const submitDisabled = Boolean(sendError) ||
      isLoading || isThreadLoading || !canSend || hasPendingInterrupt;
    const { pendingFiles, setPendingFiles, isUploadingFiles, uploadWorkspaceFiles, boundThreadId } =
      useComposerUploads(threadId, reserveWorkspaceThreadId, displayedProjectId, setWorkspaceDir);

    const sendComposed = useCallback((message: Pick<QueuedMessage, "text" | "files" | "solar" | "paper" | "mentions">) => {
      return sendMessage(formatResearchMessage(message.text, message), message.solar && solarFile(message.solar));
    }, [sendMessage]);

    const autoFireInFlightRef = useRef(false);
    useEffect(() => {
      autoFireInFlightRef.current = false;
    }, [isLoading, threadId]);

    // Drain the user-message queue: when the thread goes idle (and no interrupt is
    // pending), send the head as the next turn. One per idle window — the
    // autoFireInFlightRef latch (shared with auto-report) covers the gap before
    // isLoading flips true so two messages can't race onto the thread. After Stop,
    // isLoading drops and the queue still drains (queued = intent to send).
    useEffect(() => {
      if (
        !canSend || failure || sendError || isLoading ||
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
      void sendComposed(head);
    }, [
      canSend,
      failure,
      sendError,
      isLoading,
      isThreadLoading,
      hasPendingInterrupt,
      queuedMessages,
      sendComposed,
      threadId,
    ]);

    // Clear the queue when switching to a *different* conversation, but NOT on the
    // null→real-id transition that happens when the first message of a brand-new
    // chat creates its thread (the queue belongs to this same conversation).
    const queueThreadRef = useRef(threadId);
    useEffect(() => {
      const prev = queueThreadRef.current;
      queueThreadRef.current = threadId;
      if (prev === null && threadId !== null && outgoing?.threadId === threadId) {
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
    }, [outgoing?.threadId, threadId]);

    useEffect(() => {
      const previousThreadId = observedTitleThreadRef.current;
      observedTitleThreadRef.current = threadId;
      if (
        pendingAutoTitleRef.current &&
        previousThreadId !== threadId &&
        (previousThreadId !== null || outgoing?.threadId !== threadId)
      ) {
        pendingAutoTitleRef.current = null;
      }
      const pending = pendingAutoTitleRef.current;
      if (!threadId || !running || !pending) return;
      pendingAutoTitleRef.current = null;
      void generateAutomaticThreadTitle(
        threadId,
        pending.context,
        pending.runtime,
        pending.modelOverride
      ).catch(() => {});
    }, [outgoing?.threadId, running, threadId]);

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
        outgoing?.threadId === threadId &&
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
      migrateAutoApproveForCreatedThreadRef.current = false;
      previousThreadIdRef.current = threadId;
    }, [outgoing?.threadId, threadId]);

    const clearFileDrag = useCallback(() => {
      dragDepth.current = 0;
      setDraggingFiles(false);
    }, []);

    useEffect(() => {
      clearFileDrag();
      if (visible === false) return;
      const preventFileNavigation = (event: DragEvent) => {
        if (event.dataTransfer && hasFileTransfer(event.dataTransfer)) {
          if (!event.defaultPrevented) event.dataTransfer.dropEffect = "none";
          event.preventDefault();
          if (event.type === "drop") clearFileDrag();
        }
      };
      window.addEventListener("dragover", preventFileNavigation);
      window.addEventListener("drop", preventFileNavigation);
      window.addEventListener("dragend", clearFileDrag);
      window.addEventListener("blur", clearFileDrag);
      return () => {
        window.removeEventListener("dragover", preventFileNavigation);
        window.removeEventListener("drop", preventFileNavigation);
        window.removeEventListener("dragend", clearFileDrag);
        window.removeEventListener("blur", clearFileDrag);
      };
    }, [clearFileDrag, threadId, visible]);

    const handleFileTransfer = (event: React.DragEvent | React.ClipboardEvent) => {
      const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
      const files = transferredFiles(transfer);
      if (!files.length) return;
      event.preventDefault();
      if (!hasPendingInterrupt) void uploadWorkspaceFiles(files);
    };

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
    }, [setPendingFiles]);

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
              managed.model_provider ? ` (${managed.accountName ?? managed.model_provider})` : ""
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
      if (subscriptionThread) {
        toast.error("请新建会话使用默认 API 账号。");
        return false;
      }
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
    }, [setModelOverride, subscriptionThread]);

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
        // Pre-thread picks are staged in useCodexConversation and applied to the first
        // run; no threadId guard needed.
        try {
          if (cmd.kind === "reset") {
            await resetManagedModel();
          } else {
            if (modelRegistryLoading) {
              toast.error("模型管理列表仍在加载，请稍后重试。");
              return;
            }
            const matches = pickerModels.filter(
              (item) =>
                item.model === cmd.model &&
                (!cmd.provider || item.model_provider === cmd.provider || item.accountName === cmd.provider)
            );
            if (matches.length > 1) {
              toast.error("多个账号提供该模型，请在模型列表中选择账号。");
              setModelPickerOpen(true);
              return;
            }
            const managed = matches[0];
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
      const argument = messageText.replace(goalCommandPrefix, "").trim();
      if (!argument) return executeGoalAction("get");
      if (argument === "pause") return executeGoalAction("pause");
      if (argument === "resume") return executeGoalAction("resume");
      if (argument === "clear") return executeGoalAction("clear");
      return executeGoalAction("set", argument);
    }, [executeGoalAction]);

    const sendBlocked = !canSend || hasPendingInterrupt || isUploadingFiles || isThreadLoading || Boolean(sendError);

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
        const swarm = parseSwarmCommand(rawTrimmed);
        if (swarm === "empty") {
          toast.info("请在 /swarm 后填写研究任务。");
          return { accepted: false, reason: "empty" } as const;
        }
        if (!rawTrimmed && !hasPendingFeedback) {
          return { accepted: false, reason: "empty" } as const;
        }

        if (!hasPendingFeedback) {
          const infoCommand = rawTrimmed.match(infoCommandPattern);
          if (infoCommand) {
            const kind = infoCommand[1] === "memories" ? "memory" : infoCommand[1];
            void executeCodexInfoCommand(kind as "usage" | "mcp" | "skills" | "memory" | "copy").then((ok) => {
              if (ok) setInput("");
            });
            return { accepted: true } as const;
          }
          if (goalCommandPrefix.test(rawTrimmed)) {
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
              userTextFirst: swarm === "task" || (supportsExperts && hasExpertMention(rawTrimmed, roster)),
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
        if (sendBlocked) return { accepted: false, reason: "blocked" } as const;
        if (!threadId && !modelOverride && !modelRegistry.defaultEntry && pickerModels.some(m => m.model_provider === CHATGPT)) {
          setModelPickerOpen(true);
          return { accepted: false, reason: "blocked" } as const;
        }
        const composed = { text: messageText, files: pendingFiles, solar, paper, mentions };
        // Agent busy → queue it. The queue drains and sends
        // automatically once this turn finishes (or is stopped); the message is
        // appended as the next turn — it never replaces what's already running.
        if (isLoading) {
          const id = (queueIdRef.current += 1);
          setQueuedMessages((prev) => [
            ...prev,
            { ...composed, id, threadId },
          ]);
        } else {
          migrateAutoApproveForCreatedThreadRef.current =
            threadId === null && autoApprove;
          if (threadId === null && !pendingAutoTitleRef.current) {
            pendingAutoTitleRef.current = {
              context: messageText,
              runtime: runtime.agentRuntime ?? "codex",
              modelOverride,
            };
          }
          void sendComposed(composed);
        }
        setComposerText("");
        setPendingFiles([]);
        setSolar(undefined);
        setPaper(undefined);
        setMentions([]);
        feedbackRef.current.clearAll();
        return { accepted: true, queued: isLoading } as const;
      },
      [
        applyModelCommand,
        executeCodexInfoCommand,
        executeGoalSlashCommand,
        sendBlocked,
        autoApprove,
        isLoading,
        pendingFiles,
        setPendingFiles,
        supportsExperts,
        roster,
        modelOverride,
        modelRegistry.defaultEntry,
        pickerModels,
        runtime.agentRuntime,
        sendComposed,
        mentions,
        setMentions,
        solar,
        paper,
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
      if (!onComposerReady) return;
      onComposerReady({ setText: setComposerText, focus: focusComposerTextarea });
      return () => onComposerReady(null);
    }, [focusComposerTextarea, onComposerReady, setComposerText]);

    useEffect(() => {
      const stageFileAnnotation = (event: Event) => {
        const detail = (event as CustomEvent<FileFeedbackDetail>).detail;
        if (!detail || detail.threadId !== threadId || !detail.quote.trim()) return;
        const draft = textareaRef.current?.value ?? input;
        const prompt = buildFileFeedbackPrompt(detail);
        setComposerText(draft ? `${draft}\n\n${prompt}` : prompt);
        setComposerHeight(height => Math.max(height ?? 44, Math.min(260, window.innerHeight * 0.35)));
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
      setSolar(target.solar);
      setPaper(target.paper);
      setMentions(target.mentions ?? []);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(target.text.length, target.text.length);
        }
      });
    }, [setComposerText, setPendingFiles, setMentions]);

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
    const showSwarmHint = emptySwarm && (!activeComposerTrigger || activeComposerTrigger.query.toLowerCase() === "swarm");

    const slashCommandItems = useMemo<ComposerMenuItem[]>(() => {
      const usable: ComposerMenuItem[] = [
        { id: "/model", label: "/model", group: "Codex 命令", description: "选择当前会话的模型" },
        { id: "/permissions", label: "/permissions", group: "Codex 命令", description: "设置工具审批模式" },
        { id: "/compact", label: "/compact", group: "Codex 命令", description: "压缩当前会话上下文", disabled: !threadId },
        { id: "/goal", label: "/goal", group: "Codex 命令", description: "设置或管理持续目标" },
        { id: "/swarm", label: "/swarm", group: "Codex 命令", description: "提出创新方案并行验证", hint: "/swarm <任务> 或 / swarm <任务> · 审阅后发送 /swarm 确认启动" },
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
        { id: "/mention", label: "/mention", group: "Codex 命令", description: supportsExperts ? "邀请专家，引用文件、会话、项目或数据集" : "引用文件、会话、项目或数据集" },
        { id: "/stop", label: "/stop", group: "Codex 命令", description: "停止当前轮次", disabled: !running },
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
    }, [running, onShowAgents, threadId, supportsExperts]);

    const mentionMenu = useComposerMentions({
      trigger: activeComposerTrigger, threadId, projects, projectsLoading, projectsError,
      experts: supportsExperts && !parseSwarmCommand(input), roster,
      workspace: { files: workspaceMentionFiles, loading: workspaceMentionLoading },
    });
    const commandItems = activeComposerTrigger?.trigger === "/" ? slashCommandItems.filter((item) => {
      const query = activeComposerTrigger.query.toLowerCase();
      if (activeComposerTrigger.swarmAlias) return item.id === "/swarm";
      if (item.id === "/swarm" && input.slice(0, activeComposerTrigger.start).trim()) return false;
      return !query || item.label.toLowerCase().includes(query) || item.description.toLowerCase().includes(query);
    }) : mentionMenu.items;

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
      if (boundThreadId) params.set("threadId", boundThreadId);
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
    }, [activeComposerTrigger?.trigger, activeComposerTrigger?.start, boundThreadId]);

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
        if (textareaRef.current?.value !== next || textareaRef.current.selectionStart !== textareaRef.current.selectionEnd) return;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(caret, caret);
      });
    }, [activeComposerTrigger, input, setComposerText]);

    const selectComposerCommand = useCallback((item: ComposerMenuItem, options?: { submit?: boolean }) => {
      if (item.disabled || !activeComposerTrigger) return;
      if (activeComposerTrigger.trigger === "@") {
        if (item.mention) addMention(item.mention);
        replaceActiveComposerToken(item.mention ? "" : `${item.label} `);
        return;
      }

      switch (item.id) {
        case "/swarm":
          replaceActiveComposerToken("/swarm ");
          return;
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
          setSolar(undefined);
          setPaper(undefined);
          setMentions([]);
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
      addMention,
      setMentions,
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
        if (isUploadingFiles && e.key === "Enter" && (!e.shiftKey || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          return;
        }
        // Keep the completion shortcut when the exact command replaces the menu.
        if (activeComposerTrigger && (!showSwarmHint || e.key === "Enter" || e.key === "Tab")) {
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
          if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
            const item = commandItems[Math.min(commandMenuIndex, commandItems.length - 1)];
            if (activeComposerTrigger.trigger === "@" && (!item || item.disabled)) {
              if (mentionMenu.loading && e.key === "Enter") e.preventDefault();
              return;
            }
            e.preventDefault();
            if (item) selectComposerCommand(item, { submit: e.key === "Enter" });
            return;
          }
        }
        // ↑ on an empty composer pulls the most recent queued message back to edit.
        if (
          e.key === "ArrowUp" &&
          input.length === 0 && !solar && !paper && !mentions.length &&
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
        if (e.key === "Enter" && !e.shiftKey && (sendError || isUploadingFiles || !canSend || isThreadLoading)) {
          e.preventDefault();
          return;
        }
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          (emptySwarm || hasPendingFeedback(feedbackRef.current))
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
        mentionMenu.loading,
        editQueuedMessage,
        canSend,
        isThreadLoading,
        sendError,
        hasPendingInterrupt,
        isUploadingFiles,
        input,
        solar,
        paper,
        mentions.length,
        emptySwarm,
        showSwarmHint,
        selectComposerCommand,
        submitMessageText,
      ]
    );

    const handleComposerResizeStart = useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        const startHeight =
          textareaRef.current?.getBoundingClientRect().height ?? composerHeight ?? 44;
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

    const stageSolarQuestion = useCallback((question: string, reference: SolarReference) => {
      const draft = textareaRef.current?.value.trim() ?? "";
      const previous = Object.values(solarQuestions).find(text => draft === text || draft.endsWith(`\n${text}`));
      const custom = previous ? draft.slice(0, -previous.length).trimEnd() : draft;
      setSolar(reference);
      handleSuggestedPrompt(custom ? `${custom}\n${question}` : question);
    }, [handleSuggestedPrompt]);

    // Show the submitted text immediately, including while models are loading.
    const pendingProjectSend = useRef<(ProjectPrompt & { uploadStarted?: boolean }) | null>(null);
    const projectPrompt =
      typeof initialDraft === "object" && "projectId" in initialDraft
        ? initialDraft
        : null;
    useEffect(() => {
      if (!projectPrompt) return;
      if (!threadId && visible && !botView && !input) {
        pendingProjectSend.current = { ...projectPrompt };
        setMentions(projectPrompt.mentions ?? []);
        handleSuggestedPrompt(projectPrompt.text);
      }
      projectPrompt.onConsumed();
    }, [projectPrompt, threadId, visible, botView, input, handleSuggestedPrompt, setMentions]);

    // Only send an unchanged draft in the original, still-empty chat. Disarm
    // before dispatch so a re-render cannot submit the same message twice.
    useEffect(() => {
      const pending = pendingProjectSend.current;
      if (projectPrompt || !pending) return;
      if (
        threadId || !visible || botView || input !== pending.text ||
        getActiveProjectId() !== pending.projectId
      ) {
        pendingProjectSend.current = null;
        return;
      }
      // Reserve the workspace only after the new chat has mounted and
      // restored the selected project, so uploads and the turn use one ID.
      if (displayedProjectId !== pending.projectId || isUploadingFiles) return;
      if (pending.files?.length && !pending.uploadStarted) {
        pending.uploadStarted = true;
        void uploadWorkspaceFiles(pending.files, { silent: true });
        return;
      }
      if (modelRegistryLoading) return;
      pendingProjectSend.current = null;
      // A failed upload must never silently turn into a context-free request.
      if ((pending.files?.length ?? 0) !== pendingFiles.length) return;
      if (modelRegistry.defaultEntry) submitMessageText(pending.text);
      else setModelPickerOpen(true);
    }, [
      projectPrompt, threadId, visible, botView, input, modelRegistryLoading,
      modelRegistry.defaultEntry, submitMessageText, isUploadingFiles, pendingFiles.length,
      displayedProjectId, uploadWorkspaceFiles,
    ]);

    useEffect(() => {
      if (!initialDraft || (typeof initialDraft === "object" && "projectId" in initialDraft)) return;
      if (typeof initialDraft !== "string" && "paper" in initialDraft) {
        setPaper(initialDraft.paper);
        focusComposerTextarea();
        return;
      }
      setSolar(typeof initialDraft === "string" ? undefined : initialDraft.solar);
      handleSuggestedPrompt(typeof initialDraft === "string" ? initialDraft : initialDraft.text);
    }, [focusComposerTextarea, handleSuggestedPrompt, initialDraft]);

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

    const groupedTodos = {
      in_progress: todos.filter((t: TodoItem) => t.status === "in_progress"),
      pending: todos.filter((t: TodoItem) => t.status === "pending"),
      completed: todos.filter((t: TodoItem) => t.status === "completed"),
    };

    const hasTasks = todos.length > 0;
    const hasFiles = Object.keys(files).length > 0;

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
        const original = typeof result?.text === "string" ? result.text : text;
        const restored = splitResearchMessage(original);
        setSolar(restored?.solar);
        setPaper(restored?.paper);
        setMentions(restored?.mentions ?? []);
        if (restored) setPendingFiles(restored.files);
        setComposerText(restored?.text ?? original);
        requestAnimationFrame(() => textareaRef.current?.focus());
        toast.success("会话已回退到该消息之前，原提示词已填入输入框。");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "无法撤回消息。");
      }
    }, [runtime.agentRuntime, setComposerText, setPendingFiles, setMentions, withdrawMessage]);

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

    const botTrace = useMemo(
      () => botView ? { turnStatuses: codexTurnStatuses, waiting: hasPendingInterrupt } : undefined,
      [botView, codexTurnStatuses, hasPendingInterrupt]
    );
    const { runtime: assistantRuntime, threadMessages } = useCodexAssistantRuntime({
      items: codexItems ?? [],
      backendMessages: messages,
      botTrace,
      outgoing,
      isLoading: running,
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
        if (parseSwarmCommand(message)) {
          toast.info("请在输入框中直接输入 /swarm 命令。");
          return;
        }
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
        if (!canSend || hasPendingInterrupt || sendError || isThreadLoading || isUploadingFiles) {
          toast.error("当前无法发送 GenUI 操作，请稍后重试。");
          return;
        }
        sendMessage(message);
      },
      [
        isLoading,
            canSend,
        hasPendingInterrupt,
        sendError,
        isThreadLoading,
        isUploadingFiles,
        sendMessage,
        threadId,
      ]
    );

    const uploadDisabled = hasPendingInterrupt || isUploadingFiles || (!threadId && sending);
    const uploadControl = (
      <>
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          onChange={handleFilesSelected}
          disabled={uploadDisabled}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => uploadInputRef.current?.click()}
          disabled={uploadDisabled}
          aria-label="上传文件到工作区"
          title="点击、拖入或粘贴文件（单个文件最大 50 MB）"
          className="chat-composer-plus disabled:opacity-50"
        >
          {isUploadingFiles ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-label="正在上传附件" />
          ) : (
            <Plus className="size-6" aria-hidden="true" />
          )}
        </button>
      </>
    );
    const composerInput = (
      <ComposerPrimitive.Input
        render={
          <ComposerTextarea
            commandItems={commandItems}
            style={composerHeight !== undefined && !botView && !solar
              ? { height: composerHeight }
              : { fieldSizing: "content", minHeight: composerHeight ?? 44 }}
          />
        }
        ref={textareaRef}
        onKeyDown={handleKeyDown}
        onPaste={handleFileTransfer}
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
            : paper
            ? "关于这篇论文，你想问什么？"
            : isLoading
            ? botView ? "本轮结束后发送…" : "输入后续消息，将在当前轮次完成后发送…"
            : supportsExperts ? "金乌会按需邀请专家，输入 @ 指定专家或引用资料" : "向金乌提问……"
        }
        className="font-inherit max-h-[45vh] min-h-11 w-full resize-none overflow-y-auto border-0 bg-transparent text-foreground outline-none placeholder:text-secondary focus:border-transparent focus:shadow-none focus:outline-none focus:ring-0 focus:ring-offset-0 disabled:cursor-not-allowed"
        rows={1}
      />
    );
    const sendControl = running ? (
      <ComposerPrimitive.Cancel
        disabled={isStopping}
        aria-label={isStopping ? "正在停止生成" : "停止生成"}
        className="inline-flex items-center justify-center rounded-full p-0 transition-transform active:scale-95 disabled:cursor-not-allowed"
      >
        <Square size={12} fill="currentColor" />
      </ComposerPrimitive.Cancel>
    ) : (
      <ComposerSendButton
        canSend={canSend}
        submitDisabled={submitDisabled}
        isUploadingFiles={isUploadingFiles}
        emptySwarm={emptySwarm}
        onSubmit={() => submitMessageText(input)}
      />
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
        {/* Only the message list should scroll when opening the preview reflows a long thread. */}
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip" data-jw-queued-count={queuedMessages.length}>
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
          <div className="chat-workspace-controls relative z-10 flex shrink-0 items-center justify-end gap-3 px-4 pt-2 sm:px-5">
            {threadId && (
              <ChatThreadTitle
                threadId={threadId}
                projects={projects}
                boundProjectId={boundProjectId}
                onOpenProjectHome={onOpenProjectHome}
              />
            )}
            <button
              id="workspace-sidebar-toggle"
              type="button"
              onClick={onToggleWorkspace}
              title={workspaceOpen ? "关闭工作区侧栏" : "打开工作区侧栏"}
              aria-label={workspaceOpen ? "关闭工作区侧栏" : "打开工作区侧栏"}
              aria-controls="chat-workspace-drawer"
              aria-expanded={Boolean(workspaceOpen)}
              aria-pressed={Boolean(workspaceOpen)}
              data-testid="workspace-sidebar-toggle"
              className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-full border shadow-sm backdrop-blur-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                workspaceOpen
                  ? "border-[var(--brand)]/35 bg-[var(--brand)]/10 text-[var(--brand)]"
                  : "border-border/70 bg-background/80 text-muted-foreground hover:bg-accent/80 hover:text-foreground"
              )}
            >
              {workspaceOpen ? <PanelRightClose size={19} aria-hidden /> : <PanelRightOpen size={19} aria-hidden />}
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
                {messages.length === 0 && !isLoading && !outgoing && (
                  emptyState ? (
                    <div className="bot-empty-wrap">{emptyState}</div>
                  ) : (
                  <div className="flex min-h-[42vh] flex-col items-center justify-center px-3 pt-12 text-center sm:pt-16">
                    <h2 className="text-pretty text-xl font-semibold tracking-tight sm:text-2xl">
                      今天想做点什么？
                    </h2>
                    {onNavigate && onOpenThread && (
                      <ResearchDashboard
                        onNavigate={onNavigate}
                        onOpenThread={onOpenThread}
                        visible={visible}
                      />
                    )}
                  </div>
                  )
                )}
                  <ConversationArtifacts
                    key={threadId}
                    threadId={threadId}
                    history={threadMessages}
                    queue={queuedMessages}
                    onSendComments={text => {
                      // Send the reviewed excerpts separately from the main
                      // composer's draft, pending attachments and references.
                      if (!threadId || sendBlocked) {
                        return { accepted: false, reason: "blocked" };
                      }
                      if (isLoading || queuedMessagesRef.current.length) {
                        const id = ++queueIdRef.current;
                        setQueuedMessages(previous => [...previous, { id, text, files: [], threadId }]);
                        return { accepted: true, queued: true };
                      }
                      void sendComposed({ text, files: [] });
                      return { accepted: true };
                    }}
                    onCompose={text => {
                      const draft = textareaRef.current?.value ?? "";
                      handleSuggestedPrompt(draft.trim() ? draft + "\n\n" + text : text);
                    }}
                  >
                    <CodexAssistantThread
                      threadId={threadId}
                      botView={botView}
                      mentionNames={mentionNames}
                      onMention={replyToExpert}
                      onSolarQuestion={stageSolarQuestion}
                      getMessageBranches={getMessageBranches}
                      onSelectBranch={selectBranch}
                      onEditUserMessage={handleEditUserMessage}
                      onWithdrawUserMessage={handleWithdrawUserMessage}
                      onForkAssistantMessage={forkMessage}
                      onRegenerateAssistantMessage={regenerateMessage}
                      getRegenerationBlockReason={getRegenerationBlockReason}
                      messageActionsDisabled={isLoading || isThreadLoading}
                    />
                  </ConversationArtifacts>
                {outgoing && sendError && (
                  <div role="alert" className={cn("mb-5 flex flex-wrap items-center justify-end gap-3 text-xs", !botView && "-mt-4")}>
                    <span className="text-destructive">发送未确认：{sendError}</span>
                    <button
                      type="button"
                      className="text-primary hover:underline disabled:opacity-50"
                      disabled={!canSend || isLoading || isThreadLoading || hasPendingInterrupt || isUploadingFiles}
                      onClick={() => {
                        clearOutgoing();
                        void sendMessage(outgoing.content, outgoing.pendingUpload);
                      }}
                    >重试发送</button>
                    <button type="button" className="text-muted-foreground hover:underline" onClick={() => {
                      pendingAutoTitleRef.current = null;
                      migrateAutoApproveForCreatedThreadRef.current = false;
                      clearOutgoing();
                    }}>移除</button>
                  </div>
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

        <div
          ref={composerDockRef}
          className={cn("chat-composer-dock", botView && "bot-composer-dock")}
        >
          {threadId && visible !== false && !isThreadLoading && (
            <BackgroundCommandFloat
              key={threadId}
              codexItems={codexItems}
              messages={messages}
              threadId={threadId}
              activeTurnId={codexActiveTurnId}
            />
          )}
          {questionCardQuestions && (
            <div className="chat-composer-panel relative z-20 mx-auto mb-2 w-[calc(100%-16px)] max-w-[960px] px-2 sm:w-[calc(100%-24px)]">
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
              className="chat-composer-panel relative mx-auto -mb-4 w-[calc(100%-16px)] max-w-[960px] px-2 sm:w-[calc(100%-24px)]"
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
                    input.trim().length > 0 || pendingFiles.length > 0 || Boolean(solar || paper || mentions.length);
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
                        <ObjectMentions items={q.mentions} />
                        {q.solar && <span className="text-xs text-muted-foreground">{q.solar.meta.label}</span>}
                        {q.paper && <span className="truncate text-xs text-muted-foreground">{q.paper.title_zh || q.paper.title}</span>}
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
                          onToggle={(event) => {
                            if (botView && event.currentTarget.open) {
                              event.currentTarget.querySelector("div")?.scrollIntoView({ block: "nearest" });
                            }
                          }}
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
            onDragEnter={(event) => {
              if (!hasFileTransfer(event.dataTransfer)) return;
              event.preventDefault();
              dragDepth.current++;
              setDraggingFiles(true);
            }}
            onDragOver={(event) => {
              if (!hasFileTransfer(event.dataTransfer)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = hasPendingInterrupt ? "none" : "copy";
            }}
            onDragLeave={() => {
              if (--dragDepth.current <= 0) clearFileDrag();
            }}
            onDrop={(event) => {
              clearFileDrag();
              handleFileTransfer(event);
            }}
            className={cn(
              "chat-composer-surface relative z-10 mx-auto mb-1.5 flex w-[calc(100%-16px)] max-w-[960px] flex-shrink-0 flex-col rounded-[1.4rem] px-1.5 sm:w-[calc(100%-24px)]",
              draggingFiles && !hasPendingInterrupt && "outline outline-2 outline-offset-2 outline-sky-600 dark:outline-sky-300"
            )}
          >
            {draggingFiles && !hasPendingInterrupt && (
              <span role="status" className="pointer-events-none absolute left-1/2 top-0 z-20 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-sky-700 px-3 py-1 text-xs font-medium text-white shadow-md dark:bg-sky-300 dark:text-slate-950">
                <Paperclip className="size-3.5" aria-hidden="true" />
                松开添加附件
              </span>
            )}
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
                className={cn(
                  "flex items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100",
                  !hasTasks && !hasFiles && !metaOpen && !codexGoal && "rounded-t-[1.35rem]"
                )}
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
            <ComposerPrimitive.Root className="relative flex flex-col [container-type:inline-size]">
              {!showSwarmHint && activeComposerTrigger && (
                <ComposerCommandMenu
                  items={commandItems}
                  mentions={activeComposerTrigger.trigger === "@" ? mentionMenu : undefined}
                  activeIndex={Math.min(commandMenuIndex, Math.max(commandItems.length - 1, 0))}
                  onActiveIndexChange={setCommandMenuIndex}
                  onSelect={selectComposerCommand}
                />
              )}
              {showSwarmHint && (
                <p role="status" className="px-4 pt-2 text-xs text-muted-foreground">
                  已识别 /swarm，请在空格后输入任务。
                </p>
              )}
              <PendingAnnotationsBar
                sendDisabled={!canSend || submitDisabled || isUploadingFiles}
                composerText={input}
              />
              <ObjectMentions items={mentions} className="mx-3 mt-2.5" onChange={next => {
                setMentions(next);
                focusComposerTextarea();
              }} />
              {solar && <SolarDataReference solar={solar} threadId={threadId} onQuestion={stageSolarQuestion} onRemove={() => {
                setSolar(undefined);
                focusComposerTextarea();
              }} />}
              {paper && (
                <div className="mx-3 mt-2.5 min-w-0">
                  <PaperReferenceCard paper={paper} onRemove={() => {
                    setPaper(undefined);
                    focusComposerTextarea();
                  }} />
                </div>
              )}
              {pendingFiles.length > 0 && (
                <div
                  aria-label="已附加文件"
                  className="flex flex-wrap gap-2 border-b border-border px-3 py-2"
                >
                  {pendingFiles.map((file) => (
                    <ChatAttachment
                      key={file.path}
                      name={file.name}
                      path={file.path}
                      onRemove={() => removePendingFile(file.path)}
                    />
                  ))}
                </div>
              )}
              {runtime.agentRuntime === "codex" && <ResearchModeReviewCard threadId={threadId} />}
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
                  className="h-0.5 w-12 rounded-full bg-slate-400/70 transition-colors group-focus-within:bg-[var(--brand)] group-hover:bg-[var(--brand)]"
                />
              </div>
              <div className="flex items-end gap-2.5 sm:gap-3">
                {uploadControl}
                <div className="chat-composer-field">
                  {composerInput}
                  {sendControl}
                </div>
              </div>
              <div className="chat-composer-tools mt-1 flex items-center justify-between gap-2 px-1">
                <div className="flex min-w-0 flex-wrap items-center gap-1">
                  {projectBindingFixed ? (
                    <span
                      title={`本会话所属项目：${displayedProjectLabel}`}
                      aria-label={`本会话所属项目：${displayedProjectLabel}`}
                      className="chat-composer-control h-7 min-w-0 max-w-[min(10rem,42vw)] gap-1 px-2 text-xs"
                    >
                      <FolderOpen
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 truncate font-medium text-foreground/85">
                        {displayedProjectLabel}
                      </span>
                    </span>
                  ) : (
                    <div ref={projectMenuRef} className="relative">
                      <button
                        type="button"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => setProjectMenuOpen((open) => !open)}
                        disabled={hasPendingInterrupt || isUploadingFiles}
                        title={`新会话将共享项目工作区：${displayedProjectLabel}。点击切换项目`}
                        aria-label="选择项目工作区"
                        aria-haspopup="menu"
                        aria-expanded={projectMenuOpen}
                        className="chat-composer-control h-7 min-w-0 max-w-[min(10rem,42vw)] gap-1 px-2 text-xs disabled:opacity-50"
                      >
                        <FolderOpen
                          className="size-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {displayedProjectLabel}
                        </span>
                        <ChevronDown
                          className="size-3 shrink-0"
                          aria-hidden="true"
                        />
                      </button>
                      {projectMenuOpen && (
                        <div
                          role="menu"
                          aria-label="新会话项目"
                          className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded-2xl border border-white/50 bg-background/85 p-1.5 shadow-2xl shadow-black/10 backdrop-blur-2xl dark:border-white/10 dark:shadow-black/40"
                        >
                          <div className="px-2.5 pb-1.5 pt-2 text-xs font-medium text-muted-foreground">
                            新会话项目
                          </div>
                          {projectsError && (
                            <div className="mx-1.5 mb-1 rounded-xl border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs leading-5 text-red-700 dark:text-red-300">
                              {projectsError.message}
                            </div>
                          )}
                          <div className="max-h-56 overflow-y-auto">
                            {projectOptions.map((row) => {
                              const active = row.id === displayedProjectId;
                              const subtitle =
                                row.description ||
                                (row.name !== row.id
                                  ? row.id
                                  : row.runs === 0
                                    ? "暂无项目文件"
                                    : "同项目会话共享文件");
                              return (
                                <button
                                  key={row.id}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={active}
                                  onClick={() => {
                                    selectActiveProject(row.id);
                                    setProjectMenuOpen(false);
                                  }}
                                  className="grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <span className="min-w-0">
                                    <span className="block truncate text-sm font-medium text-foreground">
                                      {row.name}
                                    </span>
                                    <span className="mt-0.5 block truncate text-xs leading-5 text-muted-foreground">
                                      {subtitle}
                                    </span>
                                  </span>
                                  {active && (
                                    <Check
                                      className="size-4 shrink-0 text-[var(--brand)]"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          {onNavigate && (
                            <div className="mt-1 border-t border-border/60 pt-1">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setProjectMenuOpen(false);
                                  onNavigate({ view: "projects" });
                                }}
                                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <Settings
                                  className="size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>管理项目…</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {currentModel && (
                    <div className="[@container(min-width:48rem)]:relative">
                      <button
                        ref={modelTriggerRef}
                        type="button"
                        onClick={() => setModelPickerOpen((open) => !open)}
                        title={`当前模型：${currentModel.name}${currentModel.provider ? `（${currentModel.provider}）` : ""}。点击更改`}
                        aria-label="更改当前会话的模型"
                        aria-haspopup="dialog"
                        aria-expanded={modelPickerOpen}
                        className="chat-composer-control h-7 min-w-0 max-w-[min(12rem,42vw)] gap-1 px-2 text-xs"
                      >
                        <ModelTriggerIcon model={currentModel} />
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {selectedProvider === CHATGPT ? "ChatGPT · " : selectedAccount ? `${selectedAccount.name} · ` : ""}{currentModel.name}
                        </span>
                        <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
                      </button>
                      <ModelPickerDialog
                        open={modelPickerOpen}
                        triggerRef={modelTriggerRef}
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
                        canReset={Boolean(modelOverride) && !subscriptionThread}
                        defaultEffort={modelRegistry.reasoningEffort}
                        effort={reasoningEffort}
                        onEffortChange={setReasoningEffort}
                        loading={modelRegistryLoading}
                        error={modelRegistryError}
                        onSelect={selectManagedModel}
                        onReset={resetManagedModel}
                      />
                    </div>
                  )}
                  {selectedProvider !== CHATGPT && <CodingPlanUsageIndicator
                    activeProvider={
                      modelOverride?.model_provider ??
                      modelRegistry.defaultEntry?.provider ??
                      null
                    }
                    activeModel={modelOverride?.model ?? modelRegistry.defaultEntry?.name ?? null}
                  />}
                  {runtime.agentRuntime !== "codex" && <div ref={autoApproveMenuRef} className="relative">
                    <button
                      type="button"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => setAutoApproveMenuOpen((open) => !open)}
                      aria-pressed={autoApprove}
                      aria-haspopup="menu"
                      aria-expanded={autoApproveMenuOpen}
                      title="选择当前会话的工具审批模式"
                      className={cn(
                        "h-8 gap-1.5 px-2.5 text-xs font-medium",
                        autoApprove
                          ? "inline-flex items-center rounded-full border border-solid border-amber-500/60 bg-amber-700 text-white shadow-sm transition-colors hover:bg-amber-800"
                          : "chat-composer-control"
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
                  </div>}
                </div>
                <ContextUsageIndicator
                  className="[&>[role=dialog]]:right-0"
                  usage={contextUsage}
                  canCompact={Boolean(threadId && !isLoading)}
                  onCompact={
                    threadId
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

CodexChatInterface.displayName = "CodexChatInterface";
