import { formatMessageWithFiles, splitMessageFiles } from "./chatFeedback";
import type { DailyPaper } from "./dailyPapers";
import {
  formatSolarMessage,
  splitSolarMessage,
  type ResearchDraft,
  type SolarReference,
} from "./solarData";

export type ChatDraft = ResearchDraft | { paper: DailyPaper };

export const mentionLabels = { thread: "会话", project: "项目", dataset: "数据集" } as const;
export type ObjectMention = { kind: keyof typeof mentionLabels; id: string; title: string };
const mentionMarker = "\n\n引用内容：\n> 对象引用：";

// Keep the question first, followed by quoted evidence and finally the ordinary
// upload list. The runtime uses this boundary for network consent and scope.
const paperMarker = "\n\n引用内容：\n> 每日论文：";

export function formatResearchMessage(
  text: string,
  {
    paper,
    solar,
    mentions,
    files,
  }: {
    paper?: DailyPaper;
    solar?: SolarReference;
    mentions?: ObjectMention[];
    files: readonly { path: string }[];
  }
) {
  if (mentions?.length)
    text += mentionMarker + JSON.stringify(mentions).replaceAll("@", "\\u0040");
  // An @ in the abstract must never expand a workspace file mention.
  if (paper)
    text += paperMarker + JSON.stringify(paper).replaceAll("@", "\\u0040");
  return solar
    ? formatSolarMessage(text, solar, files)
    : formatMessageWithFiles(text, files);
}

function splitPaperAndSolar(text: string) {
  const selection = splitSolarMessage(text);
  const at = text.lastIndexOf(paperMarker);
  if (at >= 0) {
    const { body, names } = selection
      ? { body: selection.text, names: [] }
      : splitMessageFiles(text);
    try {
      const paper: DailyPaper = JSON.parse(body.slice(at + paperMarker.length));
      if (
        paper &&
        [paper.id, paper.title, paper.abstract].every(
          (v) => typeof v === "string"
        ) &&
        paper.id &&
        paper.title &&
        Array.isArray(paper.authors) &&
        paper.authors.every((v) => typeof v === "string") &&
        [
          paper.title_zh,
          paper.journal,
          paper.published,
          paper.url,
          paper.pdf_url,
          paper.doi,
          paper.arxiv_id,
          paper.source_id,
        ].every((v) => v == null || typeof v === "string")
      ) {
        return {
          text: body.slice(0, at),
          paper,
          solar: selection?.solar,
          files:
            selection?.files ??
            names.map((name) => ({ name, path: `/inputs/${name}`, size: 0 })),
        };
      }
    } catch {
      // A hand-written or truncated marker is ordinary message text.
    }
  }
  return selection && { ...selection, paper: undefined };
}

export function splitResearchMessage(text: string) {
  const selection = splitPaperAndSolar(text);
  if (text.includes(mentionMarker)) {
    const { body, names } = selection ? { body: selection.text, names: [] } : splitMessageFiles(text);
    const at = body.lastIndexOf(mentionMarker);
    if (at > 0) {
      try {
        const mentions: ObjectMention[] = JSON.parse(body.slice(at + mentionMarker.length));
        if (Array.isArray(mentions) && mentions.length && mentions.every(item =>
          item && Object.hasOwn(mentionLabels, item.kind) &&
          typeof item.id === "string" && item.id && typeof item.title === "string" && item.title
        )) {
          return {
            text: body.slice(0, at),
            mentions,
            paper: selection?.paper,
            solar: selection?.solar,
            files: selection?.files ?? names.map(name => ({ name, path: `/inputs/${name}`, size: 0 })),
          };
        }
      } catch {
        // Leave incomplete metadata visible as ordinary message text.
      }
    }
  }
  return selection && { ...selection, mentions: undefined };
}
