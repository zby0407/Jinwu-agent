import type { ThreadMessageLike } from "@assistant-ui/react";
import { expertAssignment, expertDisplayName, extractCodexSubAgentRuns } from "./codexAssistantMessages.ts";
import { mcpResultPayload } from "./codexMcp.ts";
import { artifactSource } from "./artifacts.js";
import { parseTaskActivity } from "./taskActivity.ts";
import { stripSwarmPrefix } from "./taskLink.ts";

export type ArtifactFile = {
  name: string;
  type: string;
  size?: number;
  url?: string;
  content?: string;
};
export type Revision = {
  title: string;
  author: string;
  body: string;
  summary?: string;
  files?: ArtifactFile[];
  sources?: Reference[];
  rows?: { name: string; metrics: string }[];
};
export type Reference = { id: string; version: number; showFiles?: boolean };
export type ChatArtifact = {
  key: string;
  id: string;
  kind: "plan" | "result";
  versions: Revision[];
  code?: string;
  group?: string;
};
export const refLabel = (ref: Reference) => ref.id + " · v" + ref.version;
export const sameRef = (a: Reference | undefined, b: Reference) => a?.id === b.id && a.version === b.version;

type Data = Record<string, unknown>;
const record = (v: unknown): Data => v && typeof v === "object" && !Array.isArray(v) ? v as Data : {};
const list = (v: unknown) => Array.isArray(v) ? v.map(record) : [];
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
const segment = (v: string) => /^[a-zA-Z0-9_-]+$/.test(v);

// Build the two allowed download URLs from identifiers. Never fetch model-supplied URLs.
function taskFiles(task: Data, result: Data): ArtifactFile[] {
  const id = str(task.id);
  if (!segment(id)) return [];
  return list(result.artifacts).flatMap(file => {
    const key = str(file.id);
    if (!segment(key) || !str(file.filename)) return [];
    return [{
      name: str(file.filename), type: str(file.media_type),
      size: typeof file.size_bytes === "number" ? file.size_bytes : undefined,
      url: "/api/tasks/" + id + "/artifacts/" + key,
    }];
  });
}

function workspaceFiles(body: string, threadId?: string | null): ArtifactFile[] {
  if (!threadId) return [];
  const paths = body.match(/(?<![\w./\\-])(?:deliverables|outputs|reports|results|artifacts)\/(?:[\p{L}\p{N}_-][\p{L}\p{N}._-]*\/)*[\p{L}\p{N}_-][\p{L}\p{N}._-]*\.(?:md|csv|tsv|json|pdf|png|jpe?g|webp|svg|txt|py|xlsx|zip|ipynb)\b/giu);
  return [...new Set(paths)].filter(path => artifactSource(path)).map(path => ({
    name: path.split("/").pop()!, type: "",
    url: "/api/workspace/file?" + new URLSearchParams({ path, download: "1", threadId }),
  }));
}

const planFields = {
  angle: "研究思路", hypothesis: "研究假设", method: "实验步骤", control: "对照设置",
  success_criteria: "判断标准", risks: "风险", boundary_check: "边界条件", evidence_gap: "证据缺口",
};

function proposalBody(proposal: Data) {
  return Object.entries(planFields).flatMap(([key, label]) => {
    const text = str(proposal[key]);
    return text ? ["### " + label + "\n\n" + text] : [];
  }).join("\n\n");
}

function heading(body: string) {
  return body.match(/^#{1,3}\s+(.+)$/m)?.[1]?.replace(/[*_\x60]/g, "").trim();
}
function textKind(body: string, planner = false) {
  if (planner || /^(?:#{1,3} +|\*{2})?(?:[^\n]{0,38}(?:研究方案|实验方案|技术方案|研究计划|实验设计|实施方案)|方案)(?:[一二三四\dAB：:\s*]|$)/m.test(body)) return "plan";
  if (/^(?:#{1,3} +|\*{2})?(?:[^\n]{0,38}(?:研究报告|实验报告|分析报告|实验结果|分析结论|验证结果)|结论|结果)(?:[：:\s*]|$)/m.test(body)) return "result";
}

// References are numbered in conversation order. Persist user changes by source
// key, since a regenerated branch can reuse a visible A-number.
export function collectArtifacts(history: readonly ThreadMessageLike[], threadId?: string | null) {
  const docs = new Map<string, ChatArtifact>();
  const anchors = new Map<string, Reference[]>();
  const results = new Set<string>();
  let pending: Data[] = [];
  let dispatch: Data = {};
  let userTurn = "";
  let completedTask = "";
  let turnPlans: Reference[] = [];
  let expertResults = false;

  function add(anchor: string, key: string, kind: ChatArtifact["kind"], revision: Revision, code?: string, group?: string) {
    const doc: ChatArtifact = docs.get(key) ?? { key, id: "A" + (docs.size + 1), kind, versions: [], code, group };
    docs.set(key, doc);
    doc.versions.push(revision);
    const ref = { id: doc.id, version: doc.versions.length };
    const refs = anchors.get(anchor) ?? [];
    anchors.set(anchor, [...refs.filter(r => r.id !== ref.id), ref]);
    return ref;
  }

  for (const message of history) {
    const meta = message.metadata?.custom;
    const kind = meta?.jwKind;
    const id = message.id;
    if (!id) continue;
    if (message.role === "user" || kind === "task-dispatch") {
      pending = [];
      dispatch = record(meta?.dispatch);
      userTurn = id;
      const first = typeof message.content === "string" ? message.content : message.content[0];
      const notice = kind === "bot-wake" ? parseTaskActivity(typeof first === "string" ? first : first?.type === "text" ? first.text : "") : null;
      completedTask = notice?.kind === "task_events" && notice.events.some(e => e.type === "completed") ? notice.taskId ?? "" : "";
      turnPlans = [];
      expertResults = false;
      continue;
    }
    const parts = typeof message.content === "string" ? [] : message.content;
    if (kind === "codex-trace" || kind === "codex-experts") {
      for (const part of parts) {
        if (part.type !== "tool-call" || part.isError || part.isPreliminary) continue;
        const raw = record(part.artifact);
        if (raw.type === "jwSubagent" && kind === "codex-experts") {
          const [run] = extractCodexSubAgentRuns([raw]);
          if (!run || run.status !== "completed" || run.error) continue;
          const { expert, task } = expertAssignment(run);
          const author = expert?.slice(1) || expertDisplayName(run.agent);
          const body = run.resultText.trim();
          if (!body || body.startsWith("{")) continue;
          const files = workspaceFiles(body, threadId);
          const type = textKind(body, /planner/.test(run.agent) || /规划/.test(author)) ??
            (files.length || body.length >= 80 ? "result" : null);
          if (!type) continue;
          const subject = task.split("\n")[0].trim().slice(0, 80).replace(/[。.]$/, "");
          const title = heading(body) || (subject ? subject + " · " : "") + (type === "plan" ? "研究方案" : "研究报告");
          const ref = add(run.id, "expert:" + run.id, type, { title, body, author, files }, undefined, userTurn);
          if (type === "plan") turnPlans.push(ref);
          else expertResults = true;
        } else if (raw.server === "jw") {
          const tool = str(raw.tool);
          const delivery = ["jw_bot_swarm_propose", "jw_bot_swarm_synthesize", "jw_task_complete", "jw_bot_task_close"].includes(tool);
          const readOnCompletion = completedTask && ["jw_bot_task", "jw_bot_tasks"].includes(tool);
          if (!delivery && !readOnCompletion) continue;
          const payload = record(mcpResultPayload(raw));
          if (payload.error || (readOnCompletion && record(payload.task).id !== completedTask)) continue;
          pending.push(payload);
        }
      }
      continue;
    }
    if (message.role !== "assistant" || (kind && kind !== "bot-answer") || message.status?.type === "running") continue;
    const body = typeof message.content === "string" ? message.content.trim()
      : parts.flatMap(p => p.type === "text" ? [p.text] : []).join("\n").trim();
    if (!body) continue;
    const author = kind === "bot-answer" ? "金乌 bot" : "金乌";
    const hadDelivery = pending.length > 0;
    for (const payload of pending) {
      const swarm = record(payload.swarm);
      const group = str(swarm.id) || str(swarm.code);
      const sources: Reference[] = [];
      const names = new Map<string, string>();
      for (const proposal of list(swarm.proposals)) {
        const branch = str(proposal.branch_key);
        const title = str(proposal.title);
        const content = proposalBody(proposal);
        if (!group || !branch || !title || !content) continue;
        names.set(branch, title);
        const key = "proposal:" + group + ":" + branch;
        const found = docs.get(key);
        const ref = found ? { id: found.id, version: 1 } :
          add(id, key, "plan", { title, body: content, author }, str(swarm.parent_task_code), group);
        sources.push(ref);
      }
      const task = record(payload.parent_task ?? payload.task);
      const result = record(task.result);
      const synthesis = record(swarm.synthesis);
      const summary = str(synthesis.summary) || str(result.conclusion);
      const key = str(task.id) || str(swarm.parent_task_id);
      const version = str(result.id) || str(synthesis.synthesized_at) || id;
      if (!key || !summary || results.has(version)) continue;
      results.add(version);
      const title = stripSwarmPrefix(str(task.title) || str(swarm.title) || "任务报告");
      const rows = list(synthesis.comparison_table).map(row => ({
        name: names.get(str(row.branch_key)) || str(row.branch_key),
        metrics: str(row.key_metrics) || str(row.verdict) || str(row.vs_baseline),
      }));
      add(id, "task:" + key, "result", {
        title, author, body, summary, files: taskFiles(task, result), rows, sources,
      }, str(task.code) || str(swarm.parent_task_code));
    }
    pending = [];
    if (anchors.has(id) || hadDelivery) continue;

    // Only explicit documents and deliverables qualify outside structured tool calls.
    const files = workspaceFiles(body, threadId);
    const type = textKind(body) ?? (files.length || completedTask ? "result" : undefined);
    if (!type || (type === "plan" && turnPlans.length) || (type === "result" && expertResults && !files.length)) continue;
    const task = completedTask ? record(record(meta?.botTaskReply).quote) : dispatch;
    const title = str(task.title) || heading(body) || files[0]?.name || body.split("\n")[0].replace(/[*#\x60]/g, "").slice(0, 70);
    add(id, "answer:" + id, type, { title, body, author, files }, str(task.code), userTurn);
  }
  return { docs: [...docs.values()], anchors };
}
