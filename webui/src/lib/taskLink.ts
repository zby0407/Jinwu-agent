// Detect task code references like `TASK-2`, `task 2`, or `Task 3` inside
// Markdown prose or inline code and turn them into click-to-open links.
// Kept pure TypeScript (no React or path aliases) so Node `--experimental-strip-types`
// tests can import this module directly.

export const TASK_LINK_EVENT = "jw:open-task";
export const TASK_LINK_HREF_PREFIX = "#jw-task:";

export interface TaskLinkDetail {
  code: string;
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

export function dispatchTaskLink(code: string): void {
  const normalized = normalizeTaskCode(code);
  if (!normalized || typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<TaskLinkDetail>(TASK_LINK_EVENT, {
      detail: { code: normalized },
    })
  );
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
      const value = child.value;
      INLINE_TASK_CODE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      let cursor = 0;
      let replaced = false;
      while ((match = INLINE_TASK_CODE_RE.exec(value)) !== null) {
        const num = validTaskNumber(match[1]);
        if (num === null) continue;
        replaced = true;
        if (match.index > cursor) {
          out.push({ type: "text", value: value.slice(cursor, match.index) });
        }
        out.push({
          type: "element",
          tagName: "a",
          properties: {
            href: `${TASK_LINK_HREF_PREFIX}${encodeURIComponent(`TASK-${num}`)}`,
          },
          children: [{ type: "text", value: match[0] }],
        });
        cursor = match.index + match[0].length;
      }
      if (!replaced) {
        out.push(child);
        continue;
      }
      if (cursor < value.length) {
        out.push({ type: "text", value: value.slice(cursor) });
      }
    }
    node.children = out;
  };
  return (tree: HastNode) => transform(tree);
}
