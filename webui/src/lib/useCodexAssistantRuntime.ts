import { useMemo } from "react";
import {
  useExternalStoreRuntime,
  type AppendMessage,
  type ExternalThreadQueueAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import type { ChatMessage as Message } from "@/lib/chatMessage";
import { codexItemsToThreadMessages } from "@/lib/codexAssistantMessages";

export function getAppendMessageText(message: AppendMessage): string {
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

export function useCodexAssistantRuntime({
  items,
  backendMessages,
  isLoading,
  isThreadLoading,
  activeRunId,
  onSend,
  onCancel,
  queue,
}: {
  items: readonly unknown[];
  backendMessages: readonly Message[];
  isLoading: boolean;
  isThreadLoading: boolean;
  activeRunId?: string | null;
  onSend: (text: string) => Promise<void> | void;
  onCancel?: () => Promise<void> | void;
  queue?: ExternalThreadQueueAdapter;
}) {
  const threadMessages = useMemo(
    () => codexItemsToThreadMessages(items, backendMessages, activeRunId),
    [activeRunId, backendMessages, items]
  );

  return useExternalStoreRuntime<ThreadMessageLike>({
    messages: threadMessages,
    convertMessage: (message) => message,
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
}
