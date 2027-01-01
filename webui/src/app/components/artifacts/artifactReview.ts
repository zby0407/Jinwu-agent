import { refLabel, type ChatArtifact, type Reference } from "../../../lib/chatArtifacts.ts";

export type ReviewNote = {
  id: string;
  ref: Reference;
  docKey: string;
  number: number;
  quote: string;
  text: string;
  offset?: number;
  status: "queued" | "sending" | "failed" | "sent";
};

function header(doc: ChatArtifact, item: Reference) {
  const revision = doc.versions[item.version - 1];
  const label = [doc.code, refLabel(item), revision.title, revision.author].filter(Boolean).join(" · ");
  return (doc.kind === "plan" ? "方案" : "结果") + "批注（" + label + "）";
}

// Selection.toString() adds line breaks across Markdown blocks. Count only
// non-whitespace characters, independent of layout and inline formatting.
const compact = (text: string) => text.replace(/\s/g, "");

function startOffset(range: Range) {
  const node = range.startContainer;
  const paper = (node instanceof Element ? node : node.parentElement)?.closest(".art-paper");
  if (!paper) return "";
  const before = document.createRange();
  before.selectNodeContents(paper);
  before.setEnd(node, range.startOffset);
  return "（位置 " + compact(before.toString()).length + "）";
}

export function commentMessage(doc: ChatArtifact, item: Reference, notes: { quote: string; text: string; range: Range }[]) {
  return [
    header(doc, item),
    ...notes.map(({ quote, text, range }, index) =>
      (index + 1) + ". 原文" + startOffset(range) + "\n" +
      quote.split("\n").map(line => "> " + line).join("\n") + "\n\n评论\n" + text.trim()),
  ].join("\n\n");
}

// Only collapse a complete review of a known revision. A manually edited
// message or one from a different branch must remain readable as plain text.
export function parseReview(raw: string, messageId: string, docs: Map<string, ChatArtifact>, status: ReviewNote["status"]) {
  const match = /^(?:结果|方案)批注（(?:[^·\n]+ · )?(A\d+) · v(\d+) · /.exec(raw);
  if (!match) return;
  const ref = { id: match[1], version: Number(match[2]) };
  const doc = docs.get(ref.id);
  if (!doc?.versions[ref.version - 1]) return;
  const message = raw.replace(/\r\n/g, "\n");
  const prefix = header(doc, ref);
  if (!message.startsWith(prefix + "\n\n")) return;
  const parts = Array.from(message.matchAll(/\n\n(\d+)\. 原文(?:（位置 (\d+)）)?\n((?:> [^\n]*\n)+)\n评论\n/g));
  if (parts[0]?.index !== prefix.length) return;
  const notes: ReviewNote[] = [];
  for (const [index, part] of parts.entries()) {
    const number = index + 1;
    const text = message.slice(part.index + part[0].length, parts[index + 1]?.index).trim();
    const quote = part[3].slice(0, -1).replace(/^> /gm, "");
    if (part[1] !== String(number) || !text || !quote.trim()) return;
    notes.push({
      id: messageId + ":" + number, docKey: doc.key, ref, number, quote, text, status,
      offset: part[2] === undefined ? undefined : Number(part[2]),
    });
  }
  return notes;
}

// For older messages without a position, only jump if the excerpt is unique.
export function locateExcerpt(content: string, quote: string, offset?: number) {
  const needle = compact(quote);
  if (!needle) return;
  if (offset !== undefined && content.startsWith(needle, offset)) return [offset, offset + needle.length];
  const start = content.indexOf(needle);
  if (start >= 0 && content.indexOf(needle, start + 1) < 0) return [start, start + needle.length];
}

export function restoreNotes(paper: Element, notes: ReviewNote[]) {
  const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT);
  const spans: { node: Text; start: number; end: number }[] = [];
  let content = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const start = content.length;
    content += compact(node.data);
    if (content.length > start) spans.push({ node, start, end: content.length });
  }
  // Map just the two endpoints per note, without a per-character DOM index.
  function point(index: number) {
    const { node, start } = spans.find(span => index < span.end)!;
    let position = start;
    for (let i = 0; i < node.length; i++) {
      if (!/\s/.test(node.data[i]) && position++ === index) return { node, offset: i };
    }
    throw new Error("Invalid annotation offset");
  }
  return notes.flatMap(sent => {
    const bounds = locateExcerpt(content, sent.quote, sent.offset);
    if (!bounds) return [];
    const first = point(bounds[0]);
    const last = point(bounds[1] - 1);
    const range = document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset + 1);
    return [{ range, text: sent.text, quote: sent.quote, sent }];
  });
}
