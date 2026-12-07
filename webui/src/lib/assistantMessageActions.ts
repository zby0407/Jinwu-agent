type MessageLike = {
  id?: unknown;
  type?: unknown;
  tool_calls?: unknown;
  invalid_tool_calls?: unknown;
  additional_kwargs?: unknown;
};

type ThreadStateLike = {
  values?: {
    messages?: unknown;
  } | null;
};

function hasToolCalls(message: MessageLike): boolean {
  if (
    Array.isArray(message.tool_calls) &&
    message.tool_calls.length > 0
  ) {
    return true;
  }
  if (
    Array.isArray(message.invalid_tool_calls) &&
    message.invalid_tool_calls.length > 0
  ) {
    return true;
  }
  if (
    message.additional_kwargs &&
    typeof message.additional_kwargs === "object"
  ) {
    const additional = message.additional_kwargs as Record<string, unknown>;
    if (Array.isArray(additional.tool_calls) && additional.tool_calls.length > 0) {
      return true;
    }
    if (additional.function_call) return true;
  }
  return false;
}

export function langGraphRegenerationBlockReason(
  messages: readonly MessageLike[],
  messageId: string
): string | null {
  const targetIndex = messages.findIndex(
    (message) => message.id === messageId && message.type === "ai"
  );
  if (targetIndex < 0) return "此回答已不在当前会话中。";

  let humanIndex = targetIndex - 1;
  while (humanIndex >= 0 && messages[humanIndex].type !== "human") {
    humanIndex -= 1;
  }
  if (humanIndex < 0) return "找不到此回答对应的用户消息。";

  const turn = messages.slice(humanIndex + 1, targetIndex + 1);
  if (messages.slice(targetIndex + 1).length > 0) {
    return "此回答之后已有新消息；为避免改变后续对话与工作区，不能重新生成。";
  }
  if (
    turn.some(
      (message) =>
        message.type === "tool" ||
        (message.type === "ai" && hasToolCalls(message))
    )
  ) {
    return "本轮已调用工具；为避免重复副作用，不能安全地重新生成。";
  }
  return null;
}

export function findAssistantForkSnapshot<T extends ThreadStateLike>(
  history: readonly T[],
  messageId: string
): T | null {
  return (
    history.find((state) => {
      const messages = state.values?.messages;
      if (!Array.isArray(messages) || messages.length === 0) return false;
      const last = messages[messages.length - 1] as MessageLike;
      return last.id === messageId && last.type === "ai";
    }) ?? null
  );
}

export function codexRegenerationBlockReason(
  items: readonly unknown[],
  messageId: string,
  turnStatuses?: Readonly<Record<string, string>>
): string | null {
  const rows = items.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null
  );
  const targetIndex = rows.findIndex(
    (item) => item.id === messageId && item.type === "agentMessage"
  );
  if (targetIndex < 0) return "此回复不再存在于当前 Codex 会话中。";

  const target = rows[targetIndex];
  const turnId = target.turnId;
  if (typeof turnId !== "string" || !turnId) {
    return "此回复缺少可验证的轮次检查点。";
  }
  if (turnStatuses?.[turnId] !== "completed") {
    return "此回复没有已验证成功的完成检查点。";
  }
  if (
    typeof target.phase === "string" &&
    !["final_answer", "final"].includes(target.phase.toLowerCase())
  ) {
    return "只能重新生成已完成的最终回复。";
  }

  const turnItems = rows.filter((item) => item.turnId === turnId);
  const userMessages = turnItems.filter((item) => item.type === "userMessage");
  const userContent = userMessages[0]?.content;
  if (
    userMessages.length !== 1 ||
    !Array.isArray(userContent) ||
    userContent.length === 0 ||
    userContent.some(
      (part) =>
        !part ||
        typeof part !== "object" ||
        (part as Record<string, unknown>).type !== "text"
    )
  ) {
    return "此轮提示包含非文本输入，当前无法安全重放。";
  }

  const allowedTypes = new Set([
    "userMessage",
    "agentMessage",
    "reasoning",
    "contextCompaction",
  ]);
  if (turnItems.some((item) => !allowedTypes.has(String(item.type || "")))) {
    return "本轮已调用工具或执行操作；为避免重复副作用，不能安全地重新生成。";
  }

  const lastAssistantIndex = rows.reduce(
    (last, item, index) =>
      item.turnId === turnId && item.type === "agentMessage" ? index : last,
    -1
  );
  if (lastAssistantIndex !== targetIndex) {
    return "只能从本轮最后一条助手回复安全地重新生成。";
  }
  return null;
}

export function assistantWikiCandidatePayload(
  threadId: string | null,
  messageId: string,
  text: string
) {
  const fullText = text.trim();
  const titleComment = fullText.match(
    /<!--\s*title\s*:\s*([^\n>]+?)\s*-->/i
  );
  const heading = fullText.match(/^#{1,3}\s+(.+)$/m);
  const plainText = fullText
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[#>*`]/g, "")
    .trim()
    .split(/\n+/)[0];
  const title = (
    titleComment?.[1]?.trim() ||
    heading?.[1]?.replace(/[*_`]/g, "").trim() ||
    plainText ||
    "概念解释沉淀"
  ).slice(0, titleComment?.[1]?.trim() || heading?.[1]?.trim() ? 80 : 60);
  const plainSummary = fullText
    .replace(/```(?:genui|visual|interactive)\b[\s\S]*?```/gi, "")
    .trim();

  return {
    title,
    entry_type: "concept",
    source_type: "derived",
    source_ref: threadId
      ? `chat:${threadId}:${messageId}`
      : `chat:${messageId}`,
    confidence: "medium",
    content: {
      definition: plainSummary.slice(0, 4000) || title,
      physical_notes: fullText,
    },
  };
}
