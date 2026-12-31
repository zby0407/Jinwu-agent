import type { ToolCallMessagePart } from "@assistant-ui/react";
import { mcpResultPayload, parseJsonText } from "./codexMcp.ts";

const scopes = {
  exploratory: "探索性分析",
  review: "复核意见",
  proposal: "实验提案",
} as const;

export const researchLabels = {
  diagnosis: "主动诊断",
  hypotheses: "竞争性假设",
  lineage: "实验继承",
  decision: "自主决策",
} as const;

export const hypothesisLabels = {
  supported: "获得支持",
  unsupported: "未获支持",
  inconclusive: "尚无定论",
  untested: "待检验",
} as const;

type Note = {
  summary: string;
  detail: string;
  evidence?: string;
  status?: keyof typeof hypothesisLabels;
};
type Group = { key: keyof typeof researchLabels; notes: Note[] };
export type ResearchAnnotation = { scope: string; groups: Group[] };
export type ReplayResearch = ResearchAnnotation & {
  source: "程序复算" | "仅流程验证";
  receipt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function parseAnnotation(value: unknown, replay: boolean): ResearchAnnotation | null {
  if (
    !isRecord(value) || value.type !== "research" ||
    typeof value.scope !== "string" || !Object.hasOwn(scopes, value.scope) ||
    (replay && value.scope !== "exploratory")
  ) return null;

  const groups: Group[] = [];
  for (const key of Object.keys(researchLabels) as Group["key"][]) {
    if (!replay && !Object.hasOwn(value, key)) continue;
    const hypotheses = key === "hypotheses";
    const entries = hypotheses ? value[key] : [value[key]];
    if (!Array.isArray(entries) || (hypotheses && (entries.length < 2 || entries.length > 4))) return null;
    const notes: Note[] = [];
    for (const entry of entries) {
      if (!isRecord(entry) || !isText(entry.summary) || !isText(entry.detail)) return null;
      const note: Note = { summary: entry.summary, detail: entry.detail };
      if (entry.evidence !== undefined) {
        if (!isText(entry.evidence)) return null;
        note.evidence = entry.evidence;
      }
      if (hypotheses) {
        const status = !replay && entry.status === undefined ? "untested" : entry.status;
        if (typeof status !== "string" || !Object.hasOwn(hypothesisLabels, status)) return null;
        note.status = status as keyof typeof hypothesisLabels;
      }
      notes.push(note);
    }
    groups.push({ key, notes });
  }
  if (!groups.length) return null;
  return { scope: scopes[value.scope as keyof typeof scopes], groups };
}

export function parseResearchGenui(raw: string): ResearchAnnotation | null {
  return parseAnnotation(parseJsonText(raw), false);
}

function isNonErrorRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !value.error && !value.isError;
}

export function replayResearchAnnotations(parts: readonly ToolCallMessagePart[]): ReplayResearch[] {
  const byReceipt = new Map<string, ReplayResearch>();
  for (const part of parts) {
    const item = part.artifact;
    if (
      part.type !== "tool-call" || part.toolName !== "mcpToolCall" || part.isPreliminary || part.isError ||
      !isNonErrorRecord(part.result) || !isNonErrorRecord(item) || item.type !== "mcpToolCall" ||
      item.server !== "jw" || item.tool !== "jw_flare_replay" || item.status !== "completed" ||
      !isNonErrorRecord(item.result)
    ) continue;
    const payload = mcpResultPayload(item);
    if (!isNonErrorRecord(payload) || (payload.status !== "ok" && payload.status !== "limited")) continue;
    const receipt = payload.receipt_sha256;
    if (typeof receipt !== "string" || !/^[0-9a-f]{64}$/.test(receipt) || byReceipt.has(receipt)) continue;
    const annotation = parseAnnotation(payload.research_genui, true);
    if (!annotation) continue;
    byReceipt.set(receipt, {
      ...annotation,
      source: payload.status === "limited" ? "仅流程验证" : "程序复算",
      receipt,
    });
  }
  return [...byReceipt.values()];
}

export function researchAnnotationText(data: ResearchAnnotation | ReplayResearch): string {
  const replay = "receipt" in data ? data : null;
  const lines = data.groups.map(({ key, notes }) => {
    const text = notes.map(({ summary, detail, status, evidence }) => {
      const label = status ? `【${hypothesisLabels[status]}】` : "";
      return `${label}${summary}（${detail}）${evidence ? `［依据：${evidence}］` : ""}`;
    });
    return `${researchLabels[key]}：${text.join("；")}`;
  });
  if (replay) {
    return [`${data.scope} · ${replay.source}（非独立验证）`, `回执 SHA-256：${replay.receipt}`, ...lines].join("\n");
  }
  const hasClaims = data.groups.some(({ notes }) => notes.some(note => note.status || note.evidence));
  return [hasClaims ? `${data.scope} · AI 判断` : data.scope, ...lines].join("\n");
}

export function researchGenuiText(content: string): string {
  return content.replace(
    /^ {0,3}```genui[ \t]*\r?\n([\s\S]*?)^ {0,3}```[ \t]*\r?$/gim,
    (fence: string, raw: string) => {
      const annotation = parseResearchGenui(raw);
      return annotation ? researchAnnotationText(annotation) : fence;
    }
  );
}
