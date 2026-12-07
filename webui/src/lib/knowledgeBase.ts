import { getConfig } from "@/lib/config";

/**
 * Client for the backend's read-only knowledge-base REST surface
 * (`GET ${deploymentUrl}/api/kb/*`, mounted by
 * `jw/langgraph_dev/knowledge_api.py`). URL resolution mirrors
 * other backend clients: the configured deployment URL + optional API key,
 * no hardcoded origin.
 */

export interface KbEntrySummary {
  id: string;
  type: string;
  title: string;
  status: string;
  confidence: string;
  valid_range: string;
  updated_at: string;
  source_ref: string;
}

export interface KbEntryVersion {
  version: number;
  changed_at: string;
  changed_by: string;
  reason: string;
}

export interface KbEntryDetail {
  id: string;
  type: string;
  title: string;
  content: Record<string, unknown>;
  source_type: string;
  source_ref: string;
  confidence: string;
  status: string;
  valid_range: string;
  related_ids: unknown[];
  provenance: Record<string, unknown>;
  version: number;
  created_at: string;
  updated_at: string;
  created_by: string;
  versions: KbEntryVersion[];
  version_count: number;
  evidence: Record<string, KbEvidenceItem>;
  evidence_gaps: Array<{ field?: string; note?: string }>;
  related_entries: Array<{
    id: string;
    type: string;
    title: string;
    status: string;
  }>;
  backlinks?: Array<{
    id: string;
    type: string;
    title: string;
    status: string;
  }>;
  source: KbSourceSummary | null;
}

export interface KbEvidenceItem {
  quote?: string;
  location?: string;
  text?: string;
}

export interface KbOverviewGap {
  code: string;
  label: string;
  count: number;
  severity: "high" | "medium" | "low";
  hint: string;
}

export interface KbOverview {
  entries: number;
  sources: number;
  source_families: number;
  fetched_sources: number;
  distilled_sources: number;
  distillations: number;
  literature_deltas: number;
  literature_baseline_sources: number;
  literature_task_bundles: number;
  literature_impacts: number;
  wiki_patch_proposals: number;
  usage_reads: number;
  by_type: Record<string, number>;
  by_status: Record<string, number>;
  by_provider: Record<string, number>;
  coverage: {
    fetch_rate: number;
    distillation_rate: number;
    canonical_rate: number;
  };
  gaps: KbOverviewGap[];
}

export interface KbBuiltInCatalogEntry {
  id: string;
  type: string;
  module: string;
  title_zh: string;
  state: "seeded" | "planned" | "candidate" | "canonical" | string;
  priority: "P0" | "P1" | "P2" | string;
  path: string;
  live: KbEntrySummary | null;
}

export interface KbBuiltInTaskBundle {
  id: string;
  title_zh: string;
  purpose_zh: string;
  modules: string[];
  seed_entries: KbBuiltInCatalogEntry[];
  missing_seed_paths: string[];
  live_count: number;
}

export interface KbBuiltInWiki {
  available: boolean;
  error?: string;
  wiki_id: string;
  version: string;
  status: string;
  language: string;
  design_basis: string;
  purpose: {
    primary_stage?: string;
    consumer?: string;
    loading_strategy?: string;
    statement_zh?: string;
    boundary_zh?: string;
  };
  scope: {
    primary?: string[];
    secondary?: string[];
    out_of_scope?: string[];
  };
  always_load: Array<{ path: string; title: string }>;
  task_bundles: KbBuiltInTaskBundle[];
  catalog_entries: KbBuiltInCatalogEntry[];
  stats: {
    catalog_total: number;
    seeded_total: number;
    seeded_live: number;
    canonical_live: number;
    planned_total: number;
    task_bundle_total: number;
    state_counts: Record<string, number>;
    module_counts: Record<string, Record<string, number>>;
  };
}

export interface KbSourceSummary {
  source_id: string;
  family_id: string;
  canonical_source_id: string;
  provider: string;
  source_version: string;
  content_fingerprint: string;
  title: string;
  authors: string[];
  year: number | null;
  publication_date: string;
  doi: string;
  url: string;
  is_refereed: boolean;
  is_retracted: boolean;
  abstract_chars: number;
  fetched_at: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  distillation_count: number;
  stage: "cached" | "fetched" | "distilled";
}

export interface KbSourceDetail extends KbSourceSummary {
  abstract: string;
  distillations: Array<{
    focus: string;
    research_question: string;
    entry_id: string;
    relevance: string;
    created_at: string;
    entry_type: string | null;
    entry_title: string | null;
    entry_status: string | null;
    entry_confidence: string | null;
  }>;
}

export interface KbLiteratureFeedRun {
  id: number;
  feed_id: string;
  providers: string[];
  status: "ok" | "partial" | "unavailable";
  result_count: number;
  new_source_count: number;
  new_family_count: number;
  diagnostics: Record<string, unknown>;
  started_at: string;
  completed_at: string;
}

export interface KbLiteratureFeed {
  id: string;
  title_zh: string;
  query: string;
  providers: string[];
  lookback_years: number;
  sort: "relevance" | "recent";
  limit: number;
  enabled: boolean;
  custom?: boolean;
  required_terms?: string[];
  required_any_terms?: string[];
  required_any_title_terms?: string[];
  source_count: number;
  latest_run: KbLiteratureFeedRun | null;
}

export interface NewLiteratureFeedInput {
  id: string;
  title_zh?: string;
  query: string;
  providers: string[];
  lookback_years?: number;
  limit?: number;
  sort?: "relevance" | "recent";
  required_terms?: string[];
  required_any_terms?: string[];
  required_any_title_terms?: string[];
}

export interface KbLiteratureFeedCatalog {
  status: "ok" | "unavailable";
  schema_version?: string;
  total_sources: number;
  feeds: KbLiteratureFeed[];
  notice?: string;
  diagnostic?: string;
}

export interface KbLiteratureDelta {
  id: number;
  event_key: string;
  event_type:
    | "baseline_source"
    | "new_source"
    | "new_version"
    | "metadata_updated"
    | "source_retracted"
    | "feed_discovered"
    | "feed_removed"
    | string;
  source_id: string;
  family_id: string;
  feed_id: string;
  prior_source_version: string;
  source_version: string;
  prior_fingerprint: string;
  source_fingerprint: string;
  payload: Record<string, unknown>;
  detected_at: string;
}

export interface KbLiteratureImpact {
  id: number;
  source_id: string;
  family_id: string;
  entry_id: string;
  relation: "supports" | "contradicts" | "qualifies" | "extends" | string;
  affected_fields: string[];
  scope: Record<string, unknown>;
  quote: string;
  location: string;
  rationale: string;
  confidence: "low" | "medium" | string;
  status: string;
  entry_title?: string;
  source_title?: string;
  created_at: string;
  updated_at: string;
}

export interface KbWikiCandidatePatch {
  patch_id: string;
  target_entry_id: string;
  base_version: number;
  source_id: string;
  family_id: string;
  impact_id: number;
  relation: string;
  patch: {
    content?: Record<string, unknown>;
    valid_range?: string | null;
    rationale?: string;
  };
  patch_sha256: string;
  status: "proposal_only" | "stale" | string;
  entry_title?: string;
  source_title?: string;
  created_at: string;
  updated_at: string;
}

export interface KbGraphNode {
  id: string;
  kind: "entry" | "source";
  type: string;
  title: string;
  status: string;
  confidence: string;
  source_type: string;
  degree: number;
  evidence_count?: number;
  source_id?: string;
  family_id?: string;
  provider?: string;
  year?: number | null;
  doi?: string;
  url?: string;
  abstract_chars?: number;
}

export interface KbGraphEdge {
  source: string;
  target: string;
  relation: "related_to" | "distilled_into" | "shares_source" | string;
  weight: number;
  signal: string;
}

export interface KbGraph {
  nodes: KbGraphNode[];
  edges: KbGraphEdge[];
  stats: {
    nodes: number;
    edges: number;
    orphans: number;
    entry_nodes?: number;
    source_nodes?: number;
  };
}

export interface KbUsageRow {
  id: number;
  run_id: string;
  agent: string;
  entry_id: string;
  purpose: string;
  ts: string;
  entry_title: string | null;
}

export interface KbGrowthJob {
  job_id: string;
  job_type: string;
  status: "pending" | "running" | "done" | "failed" | string;
  attempts: number;
  last_error: string;
  updated_at: string;
  result: Record<string, unknown>;
}

export interface KbGrowthMetrics {
  status?: string;
  counts?: {
    entries?: Record<string, number>;
    reproduction?: Record<string, number>;
    distillation?: Record<string, number>;
    [key: string]: unknown;
  };
  reuse_rate?: number;
  injection_rate?: number;
  promotion_precision?: number;
  distillation_conversion?: number;
  reads_per_run?: number;
  [key: string]: unknown;
}

export interface KbGrowthDashboard {
  status: string;
  jobs: KbGrowthJob[];
  metrics: KbGrowthMetrics;
}

export interface KbConflictAdjudication {
  adjudication_id: string;
  decision: "uphold_canonical" | "overturn_canonical" | "defer" | string;
  rationale: string;
  created_at: string;
  created_by: string;
}

export interface KbConflictRow {
  candidate_id: string;
  candidate_title: string;
  canonical_id: string;
  canonical_title: string;
  status: string;
  adjudications: KbConflictAdjudication[];
}

export interface KbConflictList {
  status: string;
  count: number;
  conflicts: KbConflictRow[];
}

function kbRequest(path: string): {
  url: string;
  headers: Record<string, string>;
} {
  const cfg = getConfig();
  if (!cfg) throw new Error("尚未配置 Deployment URL。");
  const base = cfg.deploymentUrl.replace(/\/$/, "");
  const headers: Record<string, string> = {};
  const apiKey =
    cfg.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  if (apiKey) headers["X-Api-Key"] = apiKey;
  return { url: `${base}${path}`, headers };
}

export async function kbGet<T>(path: string): Promise<T> {
  const { url, headers } = kbRequest(path);
  const r = await fetch(url, { headers, cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** Mutating counterpart of {@link kbFetch}; surfaces backend `error` messages. */
export async function kbSend<T>(
  path: string,
  method: "POST" | "PUT",
  body?: unknown
): Promise<T> {
  const { url, headers } = kbRequest(path);
  const r = await fetch(url, {
    method,
    headers: { ...headers, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!r.ok) {
    let message = `HTTP ${r.status}`;
    try {
      const data = (await r.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // keep the status-only message
    }
    throw new Error(message);
  }
  return (await r.json()) as T;
}

export async function fetchKbEntries(filters: {
  type?: string;
  status?: string;
  q?: string;
  limit?: number;
}): Promise<KbEntrySummary[]> {
  const params = new URLSearchParams();
  if (filters.type) params.set("type", filters.type);
  if (filters.status) params.set("status", filters.status);
  if (filters.q) params.set("q", filters.q);
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return kbGet<KbEntrySummary[]>(`/api/kb/entries${qs ? `?${qs}` : ""}`);
}

export async function fetchKbOverview(): Promise<KbOverview> {
  return kbGet<KbOverview>("/api/kb/overview");
}

export async function fetchKbBuiltInWiki(): Promise<KbBuiltInWiki> {
  return kbGet<KbBuiltInWiki>("/api/kb/builtin");
}

export async function fetchKbEntry(id: string): Promise<KbEntryDetail> {
  return kbGet<KbEntryDetail>(`/api/kb/entries/${encodeURIComponent(id)}`);
}

export async function fetchKbSources(filters: {
  provider?: string;
  state?: string;
  q?: string;
  feed_id?: string;
  limit?: number;
}): Promise<KbSourceSummary[]> {
  const params = new URLSearchParams();
  if (filters.provider) params.set("provider", filters.provider);
  if (filters.state) params.set("state", filters.state);
  if (filters.q) params.set("q", filters.q);
  if (filters.feed_id) params.set("feed_id", filters.feed_id);
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return kbGet<KbSourceSummary[]>(`/api/kb/sources${qs ? `?${qs}` : ""}`);
}

export async function fetchKbLiteratureFeeds(): Promise<KbLiteratureFeedCatalog> {
  return kbGet<KbLiteratureFeedCatalog>("/api/kb/literature/feeds");
}

export async function setLiteratureFeedEnabled(
  feedId: string,
  enabled: boolean
): Promise<{ id: string; enabled: boolean }> {
  return kbSend(`/api/kb/literature/feeds/${encodeURIComponent(feedId)}`, "PUT", {
    enabled,
  });
}

export async function createLiteratureFeed(
  feed: NewLiteratureFeedInput
): Promise<KbLiteratureFeed> {
  return kbSend("/api/kb/literature/feeds", "POST", feed);
}

export async function fetchKbLiteratureDeltas(filters: {
  event_type?: string;
  feed_id?: string;
  source_id?: string;
  include_baseline?: boolean;
  limit?: number;
} = {}): Promise<KbLiteratureDelta[]> {
  const params = new URLSearchParams();
  if (filters.event_type) params.set("event_type", filters.event_type);
  if (filters.feed_id) params.set("feed_id", filters.feed_id);
  if (filters.source_id) params.set("source_id", filters.source_id);
  if (filters.include_baseline) params.set("include_baseline", "true");
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return kbGet<KbLiteratureDelta[]>(
    `/api/kb/literature/deltas${qs ? `?${qs}` : ""}`
  );
}

export async function fetchKbLiteratureImpacts(filters: {
  entry_id?: string;
  source_id?: string;
  status?: string;
  limit?: number;
} = {}): Promise<KbLiteratureImpact[]> {
  const params = new URLSearchParams();
  if (filters.entry_id) params.set("entry_id", filters.entry_id);
  if (filters.source_id) params.set("source_id", filters.source_id);
  if (filters.status) params.set("status", filters.status);
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return kbGet<KbLiteratureImpact[]>(
    `/api/kb/literature/impacts${qs ? `?${qs}` : ""}`
  );
}

export async function fetchKbWikiPatches(filters: {
  status?: string;
  entry_id?: string;
  limit?: number;
} = {}): Promise<KbWikiCandidatePatch[]> {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.entry_id) params.set("entry_id", filters.entry_id);
  if (filters.limit) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return kbGet<KbWikiCandidatePatch[]>(
    `/api/kb/wiki/patches${qs ? `?${qs}` : ""}`
  );
}

export async function fetchKbSource(id: string): Promise<KbSourceDetail> {
  return kbGet<KbSourceDetail>(`/api/kb/sources/${encodeURIComponent(id)}`);
}

export async function fetchKbGraph(limit = 200): Promise<KbGraph> {
  return kbGet<KbGraph>(`/api/kb/graph?limit=${limit}`);
}

export async function fetchKbUsage(runId = ""): Promise<KbUsageRow[]> {
  const qs = runId ? `?run_id=${encodeURIComponent(runId)}` : "";
  return kbGet<KbUsageRow[]>(`/api/kb/usage${qs}`);
}

export async function fetchKbGrowth(): Promise<KbGrowthDashboard> {
  return kbGet<KbGrowthDashboard>("/api/kb/growth");
}

export async function runKbGrowth(): Promise<{
  status: string;
  result?: Record<string, unknown>;
  dashboard?: KbGrowthDashboard;
  error?: string;
}> {
  return kbSend("/api/kb/growth/run", "POST", {});
}

export async function uploadKbDocuments(
  files: FileList | File[]
): Promise<{
  status: string;
  job_id: string;
  files: string[];
  message: string;
}> {
  const { url, headers } = kbRequest("/api/kb/upload");
  const form = new FormData();
  const list = Array.from(files);
  for (const file of list) {
    form.append("files", file, file.name);
  }
  const r = await fetch(url, {
    method: "POST",
    headers,
    body: form,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(data?.error || `上传失败 (${r.status})`);
  }
  return data;
}

export async function fetchKbConflicts(limit = 50): Promise<KbConflictList> {
  return kbGet<KbConflictList>(`/api/kb/conflicts?limit=${limit}`);
}

export async function adjudicateKbConflict(input: {
  candidate_id: string;
  canonical_id: string;
  decision: "uphold_canonical" | "overturn_canonical" | "defer";
  rationale: string;
  evidence_ref?: string;
}): Promise<{ status: string; decision: string; retired_entry_id: string }> {
  return kbSend("/api/kb/conflicts", "POST", input);
}

export interface AddKbSourceInput {
  source_id?: string;
  title: string;
  authors?: string[];
  year?: number | null;
  publication_date?: string;
  doi?: string;
  url?: string;
  abstract?: string;
  provider?: string;
  is_refereed?: boolean;
}

export async function addKbSource(
  input: AddKbSourceInput,
): Promise<{ status: string; source: KbSourceSummary }> {
  return kbSend("/api/kb/sources", "POST", input);
}

export interface ProposeKbEntryInput {
  entry_type:
    | "concept"
    | "mechanism"
    | "data_source"
    | "experiment_paradigm"
    | "hypothesis_template"
    | "finding"
    | "counterexample"
    | "lesson";
  title: string;
  content: Record<string, unknown>;
  source_type?: string;
  source_ref: string;
  confidence?: "high" | "medium" | "low";
  valid_range?: string;
  run_id?: string;
  source_id?: string;
}

export async function proposeKbEntry(
  input: ProposeKbEntryInput,
): Promise<{
  status: string;
  entry: KbEntrySummary;
  conflicts?: unknown[];
  warning?: string;
}> {
  return kbSend("/api/kb/entries", "POST", input);
}

export async function adjudicateKbCandidateEntry(
  entryId: string,
  decision: "approve" | "reject",
  reason?: string,
): Promise<{ status: string; entry?: KbEntrySummary }> {
  return kbSend(
    `/api/kb/entries/${encodeURIComponent(entryId)}/adjudicate`,
    "POST",
    { decision, reason: reason ?? "" },
  );
}
