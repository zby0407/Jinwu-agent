export interface QuoteItem {
  id: string;
  text: string;
  messageId?: string;
}

export interface TextAnnotationItem {
  id: string;
  quote: string;
  comment: string;
  messageId?: string;
  createdAt: number;
}

export interface FileFeedbackSource {
  threadId: string;
  path: string;
}

export interface FileFeedbackDetail extends FileFeedbackSource {
  quote: string;
  comment?: string;
}

export const FILE_FEEDBACK_EVENT = "jw:stage-file-feedback";

export function stageFileFeedback(detail: FileFeedbackDetail): boolean {
  return !window.dispatchEvent(
    new CustomEvent<FileFeedbackDetail>(FILE_FEEDBACK_EVENT, {
      detail,
      cancelable: true,
    })
  );
}

export function buildFileFeedbackPrompt({ path, quote, comment }: FileFeedbackDetail): string {
  const sections = [
    `文件${comment ? "批注" : "引用"}（${path}）`,
    `原文\n${formatBlockquote(quote.trim())}`,
  ];
  if (comment?.trim()) sections.push(`批注\n${comment.trim()}`);
  return sections.join("\n\n");
}

export interface ImageAnnotationBox {
  id: string;
  index: number;
  /** Normalized image coordinates in [0, 1]. */
  x: number;
  y: number;
  w: number;
  h: number;
  comment: string;
  kind?: "box" | "point";
}

export interface ImageFeedbackDraft {
  id: string;
  /** Original image src or workspace path. */
  sourceLabel: string;
  workspacePath?: string;
  /** Uploaded annotated PNG path in the workspace (if upload succeeded). */
  annotatedFilePath?: string;
  annotatedFileName?: string;
  /** Preview object URL or data URL for display in the pending bar. */
  previewUrl?: string;
  annotations: ImageAnnotationBox[];
  createdAt: number;
}

export interface LightboxImageItem {
  src: string;
  alt?: string;
  workspacePath?: string;
  external?: boolean;
  messageId?: string;
}

export type FeedbackSubmitReason = "blocked" | "empty";

export interface FeedbackSubmitResult {
  /** The feedback was taken over: sent now, or queued for the next idle window. */
  accepted: boolean;
  /** It will go out with a later turn rather than right now. */
  queued?: boolean;
  /** Why nothing was accepted. */
  reason?: FeedbackSubmitReason;
}

export interface PendingFeedbackGroups {
  quotes?: unknown[];
  textAnnotations?: unknown[];
  imageFeedbacks?: unknown[];
}

/** True when any quote, text annotation, or image annotation is waiting to be sent. */
export function hasPendingFeedback(feedback: PendingFeedbackGroups | null | undefined): boolean {
  if (!feedback) return false;
  return (
    (feedback.quotes?.length ?? 0) > 0 ||
    (feedback.textAnnotations?.length ?? 0) > 0 ||
    (feedback.imageFeedbacks?.length ?? 0) > 0
  );
}

export function normalizeSelectionText(raw: string): string {
  return raw.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function truncateExcerpt(text: string, maxLen = 140): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function normalizeBoxCoords(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { x: number; y: number; w: number; h: number } {
  const left = clamp01(Math.min(x1, x2));
  const top = clamp01(Math.min(y1, y2));
  const right = clamp01(Math.max(x1, x2));
  const bottom = clamp01(Math.max(y1, y2));
  return {
    x: Number(left.toFixed(4)),
    y: Number(top.toFixed(4)),
    w: Number((right - left).toFixed(4)),
    h: Number((bottom - top).toFixed(4)),
  };
}

function formatBlockquote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

const uploadHeader = "\n\nWorkspace files uploaded for this request:\n";

export function formatMessageWithFiles(text: string, files: readonly { path: string }[]): string {
  if (!files.length) return text;
  return text + uploadHeader + files.map((file) => `- ${file.path}`).join("\n");
}

export function splitMessageFiles(text: string): { body: string; names: string[] } {
  const start = text.lastIndexOf(uploadHeader);
  const unchanged = { body: text, names: [] };
  if (start === -1) return unchanged;

  const names: string[] = [];
  const prefix = "- /inputs/";
  for (const line of text.slice(start + uploadHeader.length).split("\n")) {
    if (!line.startsWith(prefix)) return unchanged;
    const name = line.slice(prefix.length);
    if (!name || name.trim() !== name || name === "." || name === ".." || /[\\/\p{Cc}\u2028\u2029]/u.test(name)) {
      return unchanged;
    }
    names.push(name);
  }
  return { body: text.slice(0, start), names };
}

function quoteHeader(index: number, multiple: boolean): string {
  return multiple ? `引用片段 ${index + 1}：` : "引用内容：";
}

export function splitFeedbackQuotes(text: string): { quotes: string[]; body: string } | null {
  const start = /^\/[ \t]*swarm\s/i.test(text) ? text.search(/\n\n引用(?:内容|片段 1)：\n> /) : -1;
  const command = start < 0 ? [] : [text.slice(0, start)];
  if (start >= 0) text = text.slice(start + 2);
  const multiple = text.startsWith(quoteHeader(0, true));
  if (!multiple && !text.startsWith(quoteHeader(0, false))) return null;

  const quotes: string[] = [];
  const sections = text.split("\n\n");
  for (const section of sections) {
    const prefix = `${quoteHeader(quotes.length, multiple)}\n`;
    if (!section.startsWith(prefix)) break;
    const lines = section.slice(prefix.length).split("\n");
    if (!lines.every((line) => line.startsWith("> "))) break;
    const quote = lines.map((line) => line.slice(2)).join("\n");
    if (!quote || quote !== quote.trim()) break;
    quotes.push(quote);
    if (!multiple) break;
  }
  if (quotes.length < (multiple ? 2 : 1)) return null;
  return { quotes, body: command.concat(sections.slice(quotes.length)).join("\n\n") };
}

/**
 * Assemble the final user prompt combining quoted snippets, text annotations,
 * image annotation feedback, and optional extra user instructions.
 */
export function buildFeedbackMessage(options: {
  userText: string;
  userTextFirst?: boolean;
  quotes?: QuoteItem[];
  textAnnotations?: TextAnnotationItem[];
  imageFeedbacks?: ImageFeedbackDraft[];
}): string {
  const sections: string[] = [];
  const quotes = options.quotes ?? [];
  const textAnnotations = options.textAnnotations ?? [];
  const imageFeedbacks = options.imageFeedbacks ?? [];
  const trimmedUserText = options.userText.trim();

  if (quotes.length > 0) {
    const quoteBlocks = quotes.map((q, idx) => {
      const header = quoteHeader(idx, quotes.length > 1);
      return `${header}\n${formatBlockquote(q.text.trim())}`;
    });
    sections.push(quoteBlocks.join("\n\n"));
  }

  if (textAnnotations.length > 0) {
    const lines: string[] = ["请根据以下文本批注修改上述回复："];
    textAnnotations.forEach((item, idx) => {
      lines.push(`${idx + 1}. 原文片段：`);
      lines.push(formatBlockquote(item.quote.trim()));
      lines.push(`   修改意见：${item.comment.trim()}`);
    });
    sections.push(lines.join("\n"));
  }

  if (imageFeedbacks.length > 0) {
    imageFeedbacks.forEach((img, imgIdx) => {
      const lines: string[] = [];
      const title =
        imageFeedbacks.length > 1
          ? `请根据以下图片批注（图 ${imgIdx + 1}）修改图像：`
          : "请根据以下图片批注修改图像：";
      lines.push(title);
      lines.push(`- 原图引用：${img.workspacePath || img.sourceLabel}`);
      if (img.annotatedFilePath) {
        lines.push(`- 带标注预览图：${img.annotatedFilePath}`);
      }
      img.annotations.forEach((box, idx) => {
        const num = idx + 1;
        const rect = `[${box.x.toFixed(3)}, ${box.y.toFixed(3)}, ${box.w.toFixed(3)}, ${box.h.toFixed(3)}]`;
        const kindLabel = box.kind === "point" ? "标点" : "框选区域";
        const note = box.comment.trim() || "请检查并优化此处";
        lines.push(`  ${num}. ${kindLabel} ${rect}：${note}`);
      });
      sections.push(lines.join("\n"));
    });
  }

  if (trimmedUserText) {
    if (options.userTextFirst) {
      sections.unshift(trimmedUserText);
    } else if (textAnnotations.length > 0 || imageFeedbacks.length > 0) {
      sections.push(`补充说明：\n${trimmedUserText}`);
    } else {
      sections.push(trimmedUserText);
    }
  }

  return sections.join("\n\n").trim();
}
