import type { ChatMessage as Message } from "@/lib/chatMessage";

export interface TokenUsageBreakdown {
  totalTokens?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
}

export interface CodexTokenUsage {
  total?: TokenUsageBreakdown | null;
  last?: TokenUsageBreakdown | null;
  modelContextWindow?: number | null;
}

export interface ContextUsageSnapshot {
  usedTokens: number;
  contextWindow: number;
  percent: number;
  estimated: boolean;
  source: "codex" | "message" | "estimated";
  modelName?: string | null;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  cumulativeTotalTokens?: number;
  compacted?: boolean;
}

export const DEFAULT_CONTEXT_WINDOW = 200_000;

const KNOWN_MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  "qwen3.6-27b": 262_000,
  "qwen3.6-35b-a3b": 262_000,
  "qwen3.7-max": 1_000_000,
  "qwen3.7-plus": 1_000_000,
  "qwen3.8-max": 1_000_000,
  "qwen3.8-plus": 1_000_000,
  "kimi-for-coding": 1_000_000,
  "kimi-k3": 1_000_000,
  "grok-build-0.1": 256_000,
  "grok-4.5": 500_000,
  "claude-haiku-4-5": 200_000,
  "claude-sonnet-4-6": 1_000_000,
  "claude-opus-4-6": 1_000_000,
  "minimax-m3": 1_000_000,
  "glm-5.2": 1_000_000,
  "hy3": 262_000,
  "gpt-4o": 128_000,
  "gpt-4o-mini": 128_000,
  "gpt-4.1": 1_047_576,
  "gpt-4.1-mini": 1_047_576,
  "gpt-4.1-nano": 1_047_576,
  "o3": 200_000,
  "o4-mini": 200_000,
};

const KNOWN_MODEL_FAMILIES: ReadonlyArray<readonly [string, number]> = [
  ["claude-sonnet-4-6", 1_000_000],
  ["claude-opus-4-6", 1_000_000],
  ["claude-4.6", 1_000_000],
  ["claude-", 200_000],
  ["gpt-5.6", 1_050_000],
  ["gpt-5.5", 1_050_000],
  ["gpt-5", 400_000],
  ["gemini-3", 1_050_000],
  ["gemini-2.5", 1_048_576],
  ["gemini-2.0", 1_048_576],
  ["kimi-k2", 262_000],
  ["glm-5", 203_000],
  ["glm-4", 128_000],
  ["deepseek-v4", 1_050_000],
  ["deepseek", 128_000],
  ["mimo-v2.5", 1_050_000],
  ["qwen3.6", 1_000_000],
  ["qwen", 131_072],
];

function positiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

function nonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

export function resolveModelContextWindow(
  modelName: string | null | undefined,
  explicitWindow?: number | null
): number {
  const direct = positiveInt(explicitWindow);
  if (direct !== null) return direct;
  if (typeof modelName === "string" && modelName.trim()) {
    const lowered = modelName.trim().toLowerCase();
    if (lowered in KNOWN_MODEL_CONTEXT_WINDOWS) {
      return KNOWN_MODEL_CONTEXT_WINDOWS[lowered];
    }
    const short = lowered.split("/").pop() || lowered;
    if (short in KNOWN_MODEL_CONTEXT_WINDOWS) {
      return KNOWN_MODEL_CONTEXT_WINDOWS[short];
    }
    for (const [pattern, window] of KNOWN_MODEL_FAMILIES) {
      if (lowered.includes(pattern)) return window;
    }
  }
  return DEFAULT_CONTEXT_WINDOW;
}

/** Estimate token count for mixed CJK + Latin text. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    }
  }
  const otherCount = text.length - cjkCount;
  return Math.ceil(cjkCount / 1.5 + otherCount / 4);
}

function extractText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(extractText).filter(Boolean).join("\n");
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.content === "string") return record.content;
    if (Array.isArray(record.content)) return extractText(record.content);
    if (typeof record.aggregatedOutput === "string") return record.aggregatedOutput;
    if (typeof record.output === "string") return record.output;
    if (typeof record.command === "string") return record.command;
    if (Array.isArray(record.summary)) return extractText(record.summary);
  }
  return "";
}

export function estimateTokensFromConversation(
  messages: readonly Message[],
  codexItems?: readonly unknown[]
): number {
  let tokens = 0;
  if (Array.isArray(codexItems) && codexItems.length > 0) {
    for (const item of codexItems) {
      const text = extractText(item);
      if (text) tokens += estimateTokensFromText(text) + 12;
    }
    return tokens;
  }
  for (const message of messages) {
    const text = extractText(message.content);
    if (text) tokens += estimateTokensFromText(text) + 12;
    const toolCalls = (message as { tool_calls?: unknown[] }).tool_calls;
    if (Array.isArray(toolCalls)) {
      for (const tc of toolCalls) {
        try {
          tokens += estimateTokensFromText(JSON.stringify(tc)) + 8;
        } catch {
          tokens += 16;
        }
      }
    }
  }
  return tokens;
}

function extractMessageUsage(
  messages: readonly Message[]
): {
  usedTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  reasoningOutputTokens?: number;
  contextWindow?: number;
} | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i] as Record<string, unknown>;
    if (msg.type !== "ai") continue;
    const rm = msg.response_metadata as Record<string, unknown> | undefined;
    const authoritativeWindow =
      positiveInt(rm?.model_context_window) ??
      positiveInt(rm?.context_window) ??
      positiveInt(rm?.max_input_tokens) ??
      undefined;
    const um = msg.usage_metadata as Record<string, unknown> | undefined;
    if (um && typeof um === "object") {
      const input = nonNegativeInt(um.input_tokens);
      const output = nonNegativeInt(um.output_tokens);
      const total = nonNegativeInt(um.total_tokens);
      const inputDetails = um.input_token_details as Record<string, unknown> | undefined;
      const outputDetails = um.output_token_details as Record<string, unknown> | undefined;
      const cached = nonNegativeInt(inputDetails?.cache_read);
      const reasoning = nonNegativeInt(outputDetails?.reasoning);
      const used = total ?? ((input ?? 0) + (output ?? 0));
      if (used > 0) {
        return {
          usedTokens: used,
          inputTokens: input,
          outputTokens: output,
          cachedInputTokens: cached,
          reasoningOutputTokens: reasoning,
          contextWindow: authoritativeWindow,
        };
      }
    }
    const tokenUsage = (rm?.token_usage ?? rm?.usage) as Record<string, unknown> | undefined;
    if (tokenUsage && typeof tokenUsage === "object") {
      const input = nonNegativeInt(tokenUsage.prompt_tokens ?? tokenUsage.input_tokens);
      const output = nonNegativeInt(tokenUsage.completion_tokens ?? tokenUsage.output_tokens);
      const total = nonNegativeInt(tokenUsage.total_tokens);
      const used = total ?? ((input ?? 0) + (output ?? 0));
      if (used > 0) {
        return {
          usedTokens: used,
          inputTokens: input,
          outputTokens: output,
          contextWindow: authoritativeWindow,
        };
      }
    }
  }
  return null;
}

export function computeContextUsage(params: {
  messages: readonly Message[];
  codexItems?: readonly unknown[];
  codexTokenUsage?: CodexTokenUsage | null;
  modelName?: string | null;
  compacted?: boolean;
}): ContextUsageSnapshot {
  const { messages, codexItems, codexTokenUsage, modelName, compacted } = params;
  const contextWindow = resolveModelContextWindow(
    modelName,
    codexTokenUsage?.modelContextWindow
  );

  const last = codexTokenUsage?.last;
  const total = codexTokenUsage?.total;
  if (last && typeof last === "object") {
    const inputTokens = nonNegativeInt(last.inputTokens);
    const outputTokens = nonNegativeInt(last.outputTokens);
    const cachedInputTokens = nonNegativeInt(last.cachedInputTokens);
    const cacheWriteInputTokens = nonNegativeInt(last.cacheWriteInputTokens);
    const reasoningOutputTokens = nonNegativeInt(last.reasoningOutputTokens);
    const lastTotal =
      nonNegativeInt(last.totalTokens) ??
      ((inputTokens ?? 0) + (outputTokens ?? 0));
    if (lastTotal > 0) {
      const percent = Math.max(0, Math.min(100, (lastTotal / contextWindow) * 100));
      return {
        usedTokens: lastTotal,
        contextWindow,
        percent,
        estimated: false,
        source: "codex",
        modelName,
        inputTokens,
        cachedInputTokens,
        cacheWriteInputTokens,
        outputTokens,
        reasoningOutputTokens,
        cumulativeTotalTokens: nonNegativeInt(total?.totalTokens),
        compacted,
      };
    }
  }

  const messageUsage = extractMessageUsage(messages);
  if (messageUsage) {
    const messageContextWindow = resolveModelContextWindow(
      modelName,
      messageUsage.contextWindow ?? codexTokenUsage?.modelContextWindow
    );
    const percent = Math.max(
      0,
      Math.min(100, (messageUsage.usedTokens / messageContextWindow) * 100)
    );
    return {
      usedTokens: messageUsage.usedTokens,
      contextWindow: messageContextWindow,
      percent,
      estimated: false,
      source: "message",
      modelName,
      inputTokens: messageUsage.inputTokens,
      outputTokens: messageUsage.outputTokens,
      cachedInputTokens: messageUsage.cachedInputTokens,
      reasoningOutputTokens: messageUsage.reasoningOutputTokens,
      compacted,
    };
  }

  const estimatedTokens = estimateTokensFromConversation(messages, codexItems);
  const percent =
    contextWindow > 0
      ? Math.max(0, Math.min(100, (estimatedTokens / contextWindow) * 100))
      : 0;
  return {
    usedTokens: estimatedTokens,
    contextWindow,
    percent,
    estimated: true,
    source: "estimated",
    modelName,
    compacted,
  };
}

export function formatTokenCount(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens < 0) return "0";
  if (tokens >= 1_000_000) {
    const value = tokens / 1_000_000;
    return `${value >= 10 ? value.toFixed(1) : value.toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  if (tokens >= 1_000) {
    const value = tokens / 1_000;
    return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(tokens));
}

export function formatContextPercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return "0%";
  if (percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

export type ContextUsageTone = "normal" | "warning" | "critical";

export function contextUsageTone(percent: number): ContextUsageTone {
  if (!Number.isFinite(percent)) return "normal";
  if (percent >= 92) return "critical";
  if (percent >= 80) return "warning";
  return "normal";
}
