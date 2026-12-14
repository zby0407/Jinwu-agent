export const REASONING_LEVELS = [
  ["none", "关闭"],
  ["minimal", "极低"],
  ["low", "低"],
  ["medium", "中"],
  ["high", "高"],
  ["xhigh", "极高"],
] as const;

export type ReasoningEffort = (typeof REASONING_LEVELS)[number][0];

export function parseReasoningEffort(value: unknown): ReasoningEffort | null {
  return REASONING_LEVELS.find(([level]) => level === value)?.[0] ?? null;
}
