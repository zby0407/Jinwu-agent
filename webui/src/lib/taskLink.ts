// Detect task code references like `TASK-2`, `task 2`, or `Task 3` inside
// Markdown prose or inline code and turn them into click-to-open links.
// Kept pure TypeScript (no React or path aliases) so Node `--experimental-strip-types`
// tests can import this module directly.

export const TASK_LINK_EVENT = "jw:open-task";
export const TASK_LINK_HREF_PREFIX = "#jw-task:";

export interface TaskLinkDetail {
  code: string;
  taskId?: string;
}

export type TaskReference = TaskLinkDetail & { title: string };

// Generated conversation titles also include the assigned task code.
export function stripSwarmPrefix(title: string): string {
  return title.replace(/^(TASK-\d+\s+)?\[SWARM-\d+(?:[·•.\s][^\]\s]+)?\]\s*(?=\S)/i, "$1");
}

const WHOLE_TASK_CODE_RE = /^\s*task(?:\s*-\s*|\s+)(\d+)\s*$/i;
const INLINE_TASK_CODE_RE =
  /(?<![A-Za-z0-9_/-])task(?:\s*-\s*|\s+)(\d+)(?![A-Za-z0-9_-])/gi;

const SKIP_PARENT_TAGS = new Set([
  "a",
  "code",
  "pre",
  "script",
  "style",
  "kbd",
  "samp",
]);

function validTaskNumber(rawDigits: string): number | null {
  const num = Number.parseInt(rawDigits, 10);
  if (!Number.isFinite(num) || num < 1 || num > 999999) return null;
  return num;
}

export function normalizeTaskCode(raw: string): string | null {
  const match = raw.match(WHOLE_TASK_CODE_RE);
  if (!match) return null;
  const num = validTaskNumber(match[1]);
  if (num === null) return null;
  return `TASK-${num}`;
}

export function detectTaskLink(text: string): string | null {
  return normalizeTaskCode(text);
}

export function parseTaskLinkHref(href: string | undefined): string | null {
  if (!href || !href.startsWith(TASK_LINK_HREF_PREFIX)) return null;
  const encoded = href.slice(TASK_LINK_HREF_PREFIX.length);
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    decoded = encoded;
  }
  return normalizeTaskCode(decoded);
}

export function dispatchTaskLink(code: string, taskId?: string): void {
  const normalized = normalizeTaskCode(code);
  if (!normalized || typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TaskLinkDetail>(TASK_LINK_EVENT, {
      detail: { code: normalized, taskId },
    })
  );
}

export function splitTaskLinks(value: string): Array<{ text: string; code?: string }> {
  const parts: Array<{ text: string; code?: string }> = [];
  let cursor = 0;
  for (const match of value.matchAll(INLINE_TASK_CODE_RE)) {
    const num = validTaskNumber(match[1]);
    if (num === null) continue;
    if (match.index > cursor) parts.push({ text: value.slice(cursor, match.index) });
    parts.push({ text: match[0], code: `TASK-${num}` });
    cursor = match.index + match[0].length;
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor) });
  return parts;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/**
 * Rehype plugin: turn bare-text references such as `TASK-2` or `task 2` into
 * `<a href="#jw-task:TASK-2">...</a>` nodes before rehypeSanitize runs.
 */
export function rehypeTaskLinks() {
  const transform = (node: HastNode): void => {
    if (!node.children || node.children.length === 0) return;
    const out: HastNode[] = [];
    for (const child of node.children) {
      if (
        child.type === "element" &&
        SKIP_PARENT_TAGS.has(child.tagName ?? "")
      ) {
        out.push(child);
        continue;
      }
      if (child.type === "element") {
        transform(child);
        out.push(child);
        continue;
      }
      if (child.type !== "text" || typeof child.value !== "string") {
        out.push(child);
        continue;
      }
      const parts = splitTaskLinks(child.value);
      if (!parts.some(part => part.code)) {
        out.push(child);
        continue;
      }
      for (const { text, code } of parts) {
        if (!code) {
          out.push({ type: "text", value: text });
          continue;
        }
        out.push({
          type: "element",
          tagName: "a",
          properties: {
            href: `${TASK_LINK_HREF_PREFIX}${encodeURIComponent(code)}`,
          },
          children: [{ type: "text", value: text }],
        });
      }
    }
    node.children = out;
  };
  return (tree: HastNode) => transform(tree);
}
