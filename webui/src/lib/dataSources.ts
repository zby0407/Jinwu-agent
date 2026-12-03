import { kbSend } from "@/lib/knowledgeBase";
import { getConfig } from "@/lib/config";

/**
 * Client for the observational data-source surface
 * (`${deploymentUrl}/api/data-sources`, mounted by
 * `jw/langgraph_dev/data_sources_api.py`).
 */

export interface DataSourceRegistration {
  registered_at: string | null;
  retrieved_at: string | null;
  data_path: string | null;
  bytes: number | null;
  project: string | null;
  coverage_start: string | null;
  coverage_end: string | null;
  row_count: number | null;
}

export interface ObservationalDataSource {
  id: string;
  relative?: string;
  title_zh: string;
  provider: string;
  authority_url: string;
  docs_url?: string;
  category: "solar" | "astronomy";
  query_mode: "local_dataset" | "tap" | "mast" | "horizons" | "goes";
  default_query?: string;
  description?: string;
  enabled: boolean;
  registration: DataSourceRegistration | null;
}

export interface DataSourceCatalog {
  status: string;
  sources: ObservationalDataSource[];
}

export interface DataSourceQueryResult {
  status: string;
  source_id: string;
  query: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  row_count: number;
  truncated: boolean;
  fetched_at: string;
  source_url: string;
}

async function dataSourceRequest(
  path: string,
  signal?: AbortSignal
): Promise<Response> {
  const cfg = getConfig();
  if (!cfg) throw new Error("尚未配置 Deployment URL。");
  const base = cfg.deploymentUrl.replace(/\/$/, "");
  const headers: Record<string, string> = {};
  const apiKey =
    cfg.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  if (apiKey) headers["X-Api-Key"] = apiKey;
  return fetch(`${base}${path}`, { headers, cache: "no-store", signal });
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await dataSourceRequest(path, signal);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

export interface DataSourcePreviewColumn {
  name: string;
  numeric: boolean;
  missing: number;
}

export interface DataSourcePreviewStat {
  name: string;
  min: number;
  max: number;
  mean: number;
  missing: number;
}

export interface DataSourcePreviewSeries {
  name: string;
  column: string;
  points: Array<{ label: string; value: number }>;
  point_count: number;
}

export interface DataSourcePreview {
  dataset_id: string;
  file: string;
  registered: boolean;
  columns: DataSourcePreviewColumn[];
  stats: DataSourcePreviewStat[];
  row_count: number;
  head_rows: Array<Array<string | number | null>>;
  tail_rows: Array<Array<string | number | null>>;
  omitted_rows: number;
  series: DataSourcePreviewSeries[];
}

export interface DataSourcePage {
  columns: string[];
  rows: Array<Array<string | number | null>>;
  row_count: number;
  total_row_count?: number;
  page: number;
  page_size: number;
}

export async function fetchDataSources(): Promise<DataSourceCatalog> {
  return getJson<DataSourceCatalog>("/api/data-sources");
}

export async function fetchDataSourcePreview(
  datasetId: string
): Promise<DataSourcePreview> {
  const result = await getJson<{ status: string; preview: DataSourcePreview }>(
    `/api/data-sources/${encodeURIComponent(datasetId)}/preview`
  );
  return result.preview;
}

export async function fetchDataSourcePage(
  datasetId: string,
  page: number,
  signal?: AbortSignal,
  options: {
    query?: string;
    sortBy?: string;
    sortDirection?: "asc" | "desc";
  } = {}
): Promise<DataSourcePage> {
  const search = new URLSearchParams({ page: String(page) });
  if (options.query) search.set("q", options.query);
  if (options.sortBy) {
    search.set("sort_by", options.sortBy);
    search.set("sort_direction", options.sortDirection ?? "asc");
  }
  const result = await getJson<{ page: DataSourcePage }>(
    `/api/data-sources/${encodeURIComponent(datasetId)}/preview?${search}`,
    signal
  );
  return result.page;
}

export async function downloadDataSourceCsv(datasetId: string): Promise<Blob> {
  const response = await dataSourceRequest(
    `/api/data-sources/${encodeURIComponent(datasetId)}/download`
  );
  if (response.status === 404) throw new Error("找不到可下载的本地数据文件。");
  if (!response.ok)
    throw new Error(`数据下载失败（HTTP ${response.status}）。`);
  return response.blob();
}

export async function setDataSourceEnabled(
  datasetId: string,
  enabled: boolean
): Promise<{ id: string; enabled: boolean }> {
  return kbSend(`/api/data-sources/${encodeURIComponent(datasetId)}`, "PUT", {
    enabled,
  });
}

export async function queryDataSource(
  sourceId: string,
  params: Record<string, string | number>
): Promise<DataSourceQueryResult> {
  return kbSend(
    `/api/data-sources/${encodeURIComponent(sourceId)}/query`,
    "POST",
    params
  );
}
