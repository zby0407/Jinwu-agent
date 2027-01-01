import { codexItemsToThreadMessages } from "@/lib/codexAssistantMessages";
import type { ChatMessage } from "@/lib/chatMessage";
import { getConfig } from "@/lib/config";

export type PinnedGroundTruthKind =
  | "anchor_paper"
  | "baseline_table"
  | "data_dictionary"
  | "project_file"
  | "note";

export type PinnedGroundTruthMode = "pinned" | "on_demand";

export interface PinnedOnDemandMeta {
  pool?: string;
  doi?: string;
  url?: string;
  entry_id?: string;
  source_type?: string;
  authors?: string;
  year?: number;
  bytes?: number;
  sha256?: string;
}

export interface PinnedGroundTruthItem {
  id: string;
  kind: PinnedGroundTruthKind;
  mode: PinnedGroundTruthMode;
  ref_code: string;
  title: string;
  summary: string;
  content: string;
  source_path: string;
  source_id: string;
  on_demand_meta: PinnedOnDemandMeta;
  pinned_at: string;
}

export interface ContextBudgetBreakdownItem {
  id: string;
  title: string;
  kind: PinnedGroundTruthKind;
  mode: PinnedGroundTruthMode;
  ref_code: string;
  chars: number;
  tokens: number;
  omitted: boolean;
}

export interface OnDemandPoolStats {
  mode: "on_demand_retrieval";
  wiki_entries: number;
  literature_papers: number;
  project_files: number;
  on_demand_refs: number;
}

export interface ProjectContextBudget {
  budget_tokens: number;
  pinned_tokens: number;
  pinned_chars: number;
  instructions_tokens: number;
  instructions_chars: number;
  pinned_heading_tokens: number;
  has_pinned_heading: boolean;
  pinned_items_tokens: number;
  pinned_items_chars: number;
  pinned_items_count: number;
  on_demand_items_count: number;
  utilization: number;
  utilization_pct: number;
  status: "ok" | "warning" | "exceeded";
  remaining_tokens: number;
  overflow_tokens: number;
  will_truncate: boolean;
  omitted_items: string[];
  prefix_digest: string;
  item_breakdown: ContextBudgetBreakdownItem[];
  on_demand_pool: OnDemandPoolStats;
}

export interface ProjectPrefixPreview {
  text: string;
  truncated: boolean;
  raw_tokens: number;
  injected_tokens: number;
  budget_tokens: number;
  omitted_items: string[];
  digest: string;
}

export interface ProjectHomeProject {
  id: string;
  name: string;
  display_name: string;
  description: string;
  created_at: string;
  updated_at: string;
  runs: number;
  is_default: boolean;
  instructions: string;
  pinned_ground_truth: PinnedGroundTruthItem[];
  context_budget_tokens: number;
  has_instructions: boolean;
  pinned_count: number;
  pinned_tokens: number;
  utilization_pct: number;
  budget_status: "ok" | "warning" | "exceeded";
}

export interface ProjectHomeThread {
  id: string;
  title: string;
  status: "idle" | "busy" | "interrupted" | "error";
  pinned: boolean;
  needs_user_input: boolean;
  updated_at: string;
  cwd: string;
}

export interface ProjectHomeTask {
  id: string;
  code: string;
  title: string;
  status: "backlog" | "todo" | "in_progress" | "in_review" | "done" | "canceled";
  priority: "urgent" | "high" | "normal" | "low";
  swarm_id?: string | null;
  swarm_role?: string | null;
  branch_key?: string | null;
  assigned_thread_id?: string | null;
  updated_at: string;
  completed_at?: string | null;
}

export interface ProjectHomeTasksSummary {
  counts: {
    backlog: number;
    todo: number;
    in_progress: number;
    in_review: number;
    done: number;
    canceled: number;
    total: number;
  };
  items: ProjectHomeTask[];
}

export interface ProjectHomeSwarmBranch {
  branch_key: string;
  title: string;
  task_id?: string | null;
  task_code?: string | null;
  branch_state: string;
  settled: boolean;
}

export interface ProjectHomeSwarm {
  id: string;
  code: string;
  title: string;
  goal: string;
  status: string;
  parent_task_id?: string | null;
  parent_task_code?: string | null;
  paper_count: number;
  progress: {
    total?: number;
    settled?: number;
    running?: number;
    done?: number;
    failed?: number;
    all_settled?: boolean;
  };
  branches: ProjectHomeSwarmBranch[];
  recommended_branch?: string | null;
  project_context_digest?: string;
  updated_at: string;
}

export interface ProjectHomeDeliverable {
  id: string;
  name: string;
  path: string;
  source: "run_deliverable" | "task_artifact";
  run_id?: string | null;
  thread_id?: string | null;
  size_bytes: number;
  updated_at: string;
  task_id?: string | null;
  task_code?: string | null;
  artifact_id?: string | null;
  download_url?: string | null;
}

export interface ProjectSharedFile {
  path: string;
  relative_path: string;
  name: string;
  bytes: number;
  updated_at: string;
}

export interface ProjectHomeData {
  project: ProjectHomeProject;
  context_budget: ProjectContextBudget;
  prefix_preview: ProjectPrefixPreview;
  threads: ProjectHomeThread[];
  tasks: ProjectHomeTasksSummary;
  swarms: ProjectHomeSwarm[];
  deliverables: ProjectHomeDeliverable[];
  project_files: ProjectSharedFile[];
  next_ref_code: string;
}

export interface ProjectContextMutationResult {
  project: ProjectHomeProject;
  context_budget: ProjectContextBudget;
  prefix_preview: ProjectPrefixPreview;
  next_ref_code: string;
  item?: PinnedGroundTruthItem;
  deleted_id?: string;
}

export interface KbPaperCandidate {
  source_id: string;
  title: string;
  authors: string;
  year: number | null;
  doi: string;
  url: string;
  abstract: string;
}

export function paperReferenceFields(paper: KbPaperCandidate) {
  return {
    kind: "anchor_paper" as const,
    title: paper.title,
    summary: [paper.authors, paper.year, paper.doi].filter(Boolean).join(" · ").slice(0, 600),
    content: paper.abstract,
    source_path: paper.url,
    source_id: paper.source_id,
    on_demand_meta: {
      pool: "literature",
      doi: paper.doi || undefined,
      url: paper.url || undefined,
      year: paper.year || undefined,
      authors: paper.authors || undefined,
    },
  };
}

export interface KbWikiCandidate {
  id: string;
  type: string;
  title: string;
  status: string;
  summary: string;
}

export interface ProjectKbCandidates {
  papers: KbPaperCandidate[];
  wiki_entries: KbWikiCandidate[];
}

export const PINNED_KIND_LABELS: Record<PinnedGroundTruthKind, string> = {
  anchor_paper: "锚点论文",
  baseline_table: "基线指标表",
  data_dictionary: "数据字典",
  project_file: "项目文件",
  note: "基准摘录",
};

export const BUDGET_PRESETS = [4000, 8000, 16000, 32000] as const;

export const CHARTER_TEMPLATES = [
  {
    id: "pinned_redlines",
    label: "插入 ## pinned 硬红线",
    snippet: `## pinned
- **数据口径**：所有实验统一使用本课题注册的原始观测数据集；训练/验证/测试严格按时间或活动区（NOAA AR）切分，禁止随机打乱造成跨窗口泄漏。
- **统计检验红线**：所有提升须在同一样本与协议下与基线对比，报告 95% 置信区间或多次种子方差；未做显著性检验不得宣称“显著提升”。
- **图表与论文规范**：图表含物理单位、误差棒与图例，交付物统一写入 \`deliverables/\` 并附来源与复现脚本路径。`,
  },
  {
    id: "leakage_guard",
    label: "防泄漏约束",
    snippet: `## 防泄漏与数据血缘约束
- 特征归一化、缺失值插补与特征选择仅在训练集上拟合，再应用到验证/测试集。
- 禁止将未来窗口标签或事件聚合统计量回灌到历史时刻特征中。`,
  },
  {
    id: "paper_format",
    label: "论文与图表格式",
    snippet: `## 论文与交付物格式规范
- 指标表采用 Markdown 表格，保留 3 位小数，明确标注样本量 N、正例率与评估时间范围。
- 输出图表分辨率 ≥ 300 DPI，配色兼顾色盲友好与黑白打印可读性。`,
  },
] as const;

export function estimateTokensClient(text: string): number {
  if (!text) return 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 127) nonAscii += 1;
  }
  const ascii = text.length - nonAscii;
  return Math.max(1, Math.ceil(nonAscii * 0.7 + ascii / 4));
}

export function detectPinnedHeading(instructions: string): boolean {
  return /^##\s+pinned\b/im.test(instructions);
}

function backendBaseUrl(): string {
  const configured = getConfig()?.deploymentUrl?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "/be";
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  fallbackError = "请求项目数据失败。"
): Promise<T> {
  const base = backendBaseUrl();
  const response = await fetch(`${base}${path}`, {
    cache: "no-store",
    ...init,
  });
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: unknown; message?: unknown })
    | null;
  if (!response.ok) {
    const message =
      (typeof payload?.error === "string" && payload.error) ||
      (typeof payload?.message === "string" && payload.message) ||
      fallbackError;
    throw new Error(message);
  }
  return payload as T;
}

export async function fetchProjectsWithReferences(): Promise<ProjectHomeProject[]> {
  const result = await requestJson<{ projects: ProjectHomeProject[] }>(
    "/api/projects",
    undefined,
    "加载项目列表失败。"
  );
  return result.projects;
}

export async function fetchProjectHome(
  projectId: string
): Promise<ProjectHomeData> {
  return requestJson<ProjectHomeData>(
    `/api/projects/${encodeURIComponent(projectId)}/home`,
    undefined,
    "加载课题主页失败。"
  );
}

export async function updateProjectContext(
  projectId: string,
  patch: {
    instructions?: string;
    pinned_ground_truth?: PinnedGroundTruthItem[];
    context_budget_tokens?: number;
    display_name?: string;
    description?: string;
  }
): Promise<ProjectContextMutationResult> {
  return requestJson<ProjectContextMutationResult>(
    `/api/projects/${encodeURIComponent(projectId)}/context`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
    "保存课题认知配置失败。"
  );
}

export async function addPinnedGroundTruth(
  projectId: string,
  item: {
    kind: PinnedGroundTruthKind;
    mode: PinnedGroundTruthMode;
    ref_code?: string;
    title: string;
    summary?: string;
    content?: string;
    source_path?: string;
    source_id?: string;
    on_demand_meta?: PinnedOnDemandMeta;
  }
): Promise<ProjectContextMutationResult> {
  return requestJson<ProjectContextMutationResult>(
    `/api/projects/${encodeURIComponent(projectId)}/pinned`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
    },
    "添加置顶资料失败。"
  );
}

export async function deletePinnedGroundTruth(
  projectId: string,
  itemId: string
): Promise<ProjectContextMutationResult> {
  return requestJson<ProjectContextMutationResult>(
    `/api/projects/${encodeURIComponent(projectId)}/pinned/${encodeURIComponent(itemId)}`,
    { method: "DELETE" },
    "移除置顶资料失败。"
  );
}

export async function searchProjectKbCandidates(
  projectId: string,
  query = "",
  limit = 12
): Promise<ProjectKbCandidates> {
  const qs = new URLSearchParams();
  if (query.trim()) qs.set("q", query.trim());
  qs.set("limit", String(limit));
  return requestJson<ProjectKbCandidates>(
    `/api/projects/${encodeURIComponent(projectId)}/kb-candidates?${qs.toString()}`,
    undefined,
    "检索知识库与文献失败。"
  );
}

export function projectFileContentUrl(
  projectId: string,
  filePath: string,
  runId?: string | null,
  download = false
): string {
  const base = backendBaseUrl();
  const qs = new URLSearchParams({ path: filePath });
  if (runId) qs.set("run_id", runId);
  if (download) qs.set("download", "1");
  return `${base}/api/projects/${encodeURIComponent(projectId)}/files/content?${qs.toString()}`;
}

export function deliverableDownloadUrl(
  projectId: string,
  item: ProjectHomeDeliverable,
  download = false
): string {
  const base = backendBaseUrl();
  if (item.source === "task_artifact" && item.download_url) {
    return `${base}${item.download_url}`;
  }
  return projectFileContentUrl(projectId, item.path, item.run_id, download);
}

export async function fetchDeliverableText(
  projectId: string,
  item: ProjectHomeDeliverable
): Promise<string> {
  const url = deliverableDownloadUrl(projectId, item, false);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(errPayload?.error || "无法读取交付物内容。");
  }
  return response.text();
}

export type ProjectReference =
  | { kind: "file"; file: ProjectHomeDeliverable }
  | { kind: "thread"; thread: ProjectHomeThread };

// Resolve references only on submit. Keep the original bytes for binary
// deliverables, and use the same visible turns the chat renders for transcripts.
export async function projectContextFile(
  projectId: string,
  reference: ProjectReference,
  signal: AbortSignal
): Promise<File> {
  if (reference.kind === "file") {
    const { file } = reference;
    if (file.size_bytes > 50 * 1024 * 1024)
      throw new Error("「" + file.name + "」超过 50 MB 附件上限。");
    const response = await fetch(deliverableDownloadUrl(projectId, file, true), {
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new Error("无法引用「" + file.name + "」，请确认文件仍然存在。");
    const data = await response.blob();
    return new File([data], file.name, { type: data.type });
  }

  const { thread } = reference;
  const error = "无法读取会话「" + thread.title + "」。";
  const snapshot = await requestJson<{
    threadId: string;
    thread?: { projectId?: string };
    items: unknown[];
    messages: ChatMessage[];
  }>("/api/codex/threads/" + encodeURIComponent(thread.id), { signal }, error);
  if (
    !snapshot ||
    snapshot.threadId !== thread.id ||
    (snapshot.thread?.projectId && snapshot.thread.projectId !== projectId)
  ) {
    throw new Error(error);
  }
  const turns: string[] = [];
  for (const message of codexItemsToThreadMessages(snapshot.items ?? [], snapshot.messages ?? [])) {
    if (message.role !== "assistant" && message.role !== "user") continue;
    const kind = message.metadata?.custom?.jwKind;
    if (message.role === "assistant" && kind && kind !== "task-dispatch") continue;
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
    const speaker = kind === "task-dispatch" ? "金乌 bot" : message.role === "user" ? "用户" : "金乌";
    if (text.trim()) turns.push(`## ${speaker}\n\n${text}`);
  }
  if (!turns.length) throw new Error("「" + thread.title + "」还没有可引用的对话。");
  const name = Array.from(thread.title.replace(/[\\/:"*?<>|\p{Cc}\u2028\u2029]/gu, "_"))
    .slice(0, 48)
    .join("");
  const source = ["# " + thread.title, ...turns].join("\n\n");
  return new File([source], "会话 - " + name + ".md", { type: "text/markdown" });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
