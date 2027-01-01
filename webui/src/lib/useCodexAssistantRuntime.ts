import { useMemo } from "react";
import {
  useExternalStoreRuntime,
  type AppendMessage,
  type ExternalThreadQueueAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import type { ChatMessage as Message } from "@/lib/chatMessage";
import { codexItemsToThreadMessages, type BotTraceState } from "@/lib/codexAssistantMessages";
import { linkBotTaskReplies } from "@/lib/botTaskReplies";

const convertMessage = (message: ThreadMessageLike) => message;

export function getAppendMessageText(message: AppendMessage): string {
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

export function useCodexAssistantRuntime({
  items,
  backendMessages,
  botTrace,
  outgoing,
  isLoading,
  isThreadLoading,
  activeRunId,
  onSend,
  onCancel,
  queue,
}: {
  items: readonly unknown[];
  backendMessages: readonly Message[];
  botTrace?: BotTraceState;
  outgoing?: { id: string; content: string; error?: string } | null;
  isLoading: boolean;
  isThreadLoading: boolean;
  activeRunId?: string | null;
  onSend: (text: string) => Promise<void> | void;
  onCancel?: () => Promise<void> | void;
  queue?: ExternalThreadQueueAdapter;
}) {
  const history = useMemo(
    () => {
      const messages = codexItemsToThreadMessages(items, backendMessages, activeRunId, botTrace);
      return botTrace ? linkBotTaskReplies(messages, activeRunId) : messages;
    },
    [activeRunId, backendMessages, items, botTrace]
  );
  const threadMessages = useMemo<ThreadMessageLike[]>(() => outgoing ? [
    ...history,
    {
      id: outgoing.id,
      role: "user",
      content: [{ type: "text", text: outgoing.content }],
      metadata: { custom: { jwKind: outgoing.error ? "failed" : "sending" } },
    },
  ] : history, [history, outgoing]);

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages: threadMessages,
    convertMessage,
    isRunning: isLoading,
    activeRunId: activeRunId ?? undefined,
    isLoading: isThreadLoading,
    queue,
    onNew: async (message) => {
      const text = getAppendMessageText(message);
      if (text) await onSend(text);
    },
    onCancel: onCancel ? async () => { await onCancel(); } : undefined,
  });
  return { runtime, history, threadMessages };
}
