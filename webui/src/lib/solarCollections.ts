import { getConfig } from "@/lib/config";
import { solarDraft, summarizeTelemetry, type ResearchDraft } from "@/lib/solarData";
import {
  SWPC_EVENT_TYPE_ZH,
  findRegionKey,
  formatChineseDate,
  instrumentMeta,
  typeKey,
  type SolarActiveRegionRow,
  type SolarCoronalHoleRow,
  type SolarMonitorManifest,
  type SolarPanelItem,
  type SolarTelemetryResponse,
  type SolarTimeZone,
  type SwpcEventRow,
  type TelemetryInstrument,
} from "@/lib/solarMonitor";

/* ---------- Core Types ---------- */

export type SolarRecordType =
  | "full_disk"
  | "active_region"
  | "coronal_hole"
  | "swpc_event"
  | "telemetry"
  | "daily_snapshot";

export type SolarAnnotationCategory =
  | "observation"
  | "hypothesis"
  | "anomaly"
  | "measurement"
  | "todo";

export type SolarAnnotation = {
  id: string;
  text: string;
  category: SolarAnnotationCategory;
  tags: string[];
  created_at: string;
  updated_at: string;
};

export type SolarBookmarkAsset = {
  folder?: "pngs" | "fits";
  sub?: string;
  filename?: string;
  fits_filename?: string | null;
  caption?: string | null;
};

export type SolarObservationBookmark = {
  id: string;
  record_key: string;
  record_type: SolarRecordType;
  date: string;
  title: string;
  region: string | null;
  instrument: string | null;
  coronal_hole: string | null;
  event_id: string | null;
  asset: SolarBookmarkAsset | null;
  metadata: Record<string, unknown>;
  note: string;
  tags: string[];
  annotations: SolarAnnotation[];
  created_at: string;
  updated_at: string;
};

export type SolarResearchDataset = {
  id: string;
  schema_version: "jw.solar_user_dataset.v1";
  name: string;
  description: string;
  research_goal: string;
  tags: string[];
  bookmark_ids: string[];
  record_count: number;
  annotation_count: number;
  date_range: { start: string | null; end: string | null };
  regions: string[];
  record_type_counts: Record<string, number>;
  dataset_dir: string;
  files: {
    manifest: string;
    records_jsonl: string;
    records_csv: string;
    annotations: string;
    readme: string;
  };
  created_at: string;
  updated_at: string;
};

export type SolarResearchDatasetDetail = SolarResearchDataset & {
  records: SolarObservationBookmark[];
};

export type CreateBookmarkInput = {
  record_key?: string;
  record_type: SolarRecordType;
  date: string;
  title: string;
  region?: string | null;
  instrument?: string | null;
  coronal_hole?: string | null;
  event_id?: string | null;
  asset?: SolarBookmarkAsset | null;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
};

export type UpdateBookmarkInput = {
  title?: string;
  note?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  asset?: SolarBookmarkAsset | null;
};

export type CreateDatasetInput = {
  name: string;
  description?: string;
  research_goal?: string;
  tags?: string[];
  bookmark_ids: string[];
};

export type UpdateDatasetInput = {
  name?: string;
  description?: string;
  research_goal?: string;
  tags?: string[];
  bookmark_ids?: string[];
  add_bookmark_ids?: string[];
  remove_bookmark_ids?: string[];
};

/* ---------- Constants ---------- */

export const RECORD_TYPE_LABELS_ZH: Record<SolarRecordType, string> = {
  full_disk: "全日面图像",
  active_region: "活动区观测",
  coronal_hole: "日冕洞分割",
  swpc_event: "SWPC 事件",
  telemetry: "空间天气遥测",
  daily_snapshot: "当日观测快照",
};

export const ANNOTATION_CATEGORY_LABELS_ZH: Record<SolarAnnotationCategory, string> = {
  observation: "观测现象",
  hypothesis: "物理假设",
  anomaly: "异常特征",
  measurement: "定量测量",
  todo: "待跟进验证",
};

/* ---------- Record Key & Input Builders ---------- */

export type TelemetryRange = { start: number; end: number };

export function makeRecordKey(params: {
  record_type: SolarRecordType;
  date: string;
  region?: string | null;
  instrument?: string | null;
  probability?: boolean;
  coronal_hole?: string | null;
  event_id?: string | null;
  range?: TelemetryRange | null;
}): string {
  const date = params.date.trim().replace(/^(\d{4})-?(\d{2})-?(\d{2})$/, "$1$2$3");
  switch (params.record_type) {
    case "full_disk":
      return `full_disk:${date}:${params.instrument ?? ""}`;
    case "active_region":
      return `active_region:${date}:${params.region ?? ""}:${params.instrument || "summary"}${params.probability ? ":ap" : ""}`;
    case "coronal_hole":
      return `coronal_hole:${date}:${params.coronal_hole ?? ""}`;
    case "swpc_event":
      return `swpc_event:${date}:${params.event_id ?? ""}`;
    case "telemetry": {
      const key = `telemetry:${date}:${params.instrument ?? ""}`;
      return params.range ? `${key}:${params.range.start}:${params.range.end}` : key;
    }
    case "daily_snapshot":
      return `daily_snapshot:${date}:all`;
  }
}

export function buildFullDiskBookmarkInput(params: {
  date: string;
  instrument: string;
  manifest?: SolarMonitorManifest | null;
  panel?: SolarPanelItem | null;
  asset?: SolarBookmarkAsset | null;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, instrument, manifest, panel } = params;
  const meta = instrumentMeta(instrument);
  const key = typeKey(instrument);
  const fdFile = panel?.file ?? manifest?.fd[key] ?? manifest?.fd[instrument] ?? manifest?.ch?.[key];
  const fitsFile = manifest?.fits[key] ?? manifest?.fits[instrument] ?? null;
  const sub = panel?.inst ?? key.slice(0, 4);

  const derivedAsset: SolarBookmarkAsset | null =
    params.asset !== undefined
      ? params.asset
      : fdFile || fitsFile || panel?.caption
        ? {
            folder: "pngs",
            sub,
            filename: fdFile,
            fits_filename: fitsFile,
            caption: panel?.caption ?? null,
          }
        : null;

  return {
    record_key: makeRecordKey({ record_type: "full_disk", date, instrument }),
    record_type: "full_disk",
    date,
    title: params.title ?? `${formatChineseDate(date)} · ${meta.labelZh}（全日面）`,
    region: null,
    instrument,
    coronal_hole: null,
    event_id: null,
    asset: derivedAsset,
    metadata: {
      instrument_en: meta.en,
      layer: meta.layer,
      temp: meta.temp ?? null,
      caption: panel?.caption ?? null,
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

export function buildActiveRegionBookmarkInput(params: {
  date: string;
  region: string;
  instrument?: string | null;
  row?: SolarActiveRegionRow | null;
  probability?: boolean;
  manifest?: SolarMonitorManifest | null;
  panel?: SolarPanelItem | null;
  asset?: SolarBookmarkAsset | null;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, region, instrument = null, manifest, panel } = params;
  const matchedKey = manifest?.regions ? findRegionKey(manifest.regions, region) : null;
  const regionKey = matchedKey ?? region;
  const row =
    params.row ??
    manifest?.ar_summary?.find((r) => r.number === region || r.number === regionKey) ??
    null;

  const meta = instrument ? instrumentMeta(instrument) : null;
  const key = instrument ? typeKey(instrument) : null;
  const regionAssets = manifest?.regions?.[regionKey];
  const cutouts = params.probability ? regionAssets?.ap : regionAssets?.ar;
  const arFile =
    panel?.file ??
    (key ? cutouts?.[key] : undefined) ??
    (instrument ? cutouts?.[instrument] : undefined);
  const sub = panel?.inst ?? (key ? key.slice(0, 4) : undefined);

  const derivedAsset: SolarBookmarkAsset | null =
    params.asset !== undefined
      ? params.asset
      : arFile || panel?.caption
        ? {
            folder: "pngs",
            sub,
            filename: arFile,
            fits_filename: null,
            caption: panel?.caption ?? null,
          }
        : null;

  return {
    record_key: makeRecordKey({
      record_type: "active_region",
      date,
      region,
      instrument,
      probability: params.probability,
    }),
    record_type: "active_region",
    date,
    title:
      params.title ??
      (meta
        ? `${formatChineseDate(date)} · NOAA ${region} · ${meta.labelZh}${params.probability ? "（概率图）" : ""}`
        : `${formatChineseDate(date)} · NOAA ${region} 活动区`),
    region,
    instrument,
    coronal_hole: null,
    event_id: null,
    asset: derivedAsset,
    metadata: {
      ar_title: manifest?.ar_titles?.[regionKey] ?? null,
      pos: row?.pos ?? null,
      hale: row?.hale[0] || null,
      mcintosh: row?.mcintosh[0] || null,
      area: row?.area[0] || null,
      nspots: row?.nspots[0] || null,
      events: row?.events ?? null,
      instrument_en: meta?.en ?? null,
      layer: meta?.layer ?? null,
      caption: panel?.caption ?? null,
      previous_hale: row?.hale[1] || null,
      previous_mcintosh: row?.mcintosh[1] || null,
      previous_area: row?.area[1] || null,
      previous_nspots: row?.nspots[1] || null,
      ...(params.probability ? { probability: true } : {}),
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

export function buildCoronalHoleBookmarkInput(params: {
  date: string;
  row: SolarCoronalHoleRow;
  manifest?: SolarMonitorManifest | null;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, row, manifest } = params;
  const coronalHole = row.number;
  const chFile = manifest?.ch?.saia_chimr ?? Object.values(manifest?.ch ?? {})[0];

  return {
    record_key: makeRecordKey({
      record_type: "coronal_hole",
      date,
      coronal_hole: coronalHole,
    }),
    record_type: "coronal_hole",
    date,
    title:
      params.title ??
      `${formatChineseDate(date)} · 冕洞 CH ${coronalHole}${row.cent ? `（${row.cent}）` : ""}`,
    region: null,
    instrument: "saia_chimr",
    coronal_hole: coronalHole,
    event_id: null,
    asset: chFile
      ? {
          folder: "pngs",
          sub: "saia",
          filename: chFile,
          fits_filename: null,
          caption: null,
        }
      : null,
    metadata: {
      cent: row.cent,
      xcen: row.xcen,
      ycen: row.ycen,
      ext: row.ext,
      width: row.width,
      area: row.area,
      mB: row.mB,
      phi: row.phi,
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

export function buildSwpcEventBookmarkInput(params: {
  date: string;
  event: SwpcEventRow;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, event } = params;
  const typeZh = SWPC_EVENT_TYPE_ZH[event.type] ?? event.type;
  const regionPart = event.region ? ` · NOAA ${event.region}` : "";
  const detailPart = event.particulars ? `（${event.particulars}）` : "";

  return {
    record_key: makeRecordKey({
      record_type: "swpc_event",
      date,
      event_id: event.event_id,
    }),
    record_type: "swpc_event",
    date,
    title:
      params.title ??
      `${formatChineseDate(date)} · SWPC #${event.event_id} ${typeZh}${detailPart}${regionPart}`,
    region: event.region ?? null,
    instrument: null,
    coronal_hole: null,
    event_id: event.event_id,
    asset: null,
    metadata: {
      event_id: event.event_id,
      type: event.type,
      type_zh: typeZh,
      begin: event.begin,
      max: event.max,
      end: event.end,
      obs: event.obs,
      quality: event.quality,
      loc_frq: event.loc_frq,
      particulars: event.particulars,
      marker: event.marker,
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

export function telemetryRangeOf(bookmark: SolarObservationBookmark): TelemetryRange | null {
  if (bookmark.record_type !== "telemetry") return null;
  const { start_ms: start, end_ms: end } = bookmark.metadata ?? {};
  if (typeof start !== "number" || typeof end !== "number" || start >= end) return null;
  if (new Date(start).getTime() !== start || new Date(end).getTime() !== end) return null;
  return { start, end };
}

export function formatTelemetryRange({ start, end }: TelemetryRange, zone: SolarTimeZone) {
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(start % 60000 || end % 60000 ? { second: "2-digit" } : {}),
    ...(start % 1000 || end % 1000 ? { fractionalSecondDigits: 3 } : {}),
  });
  const from = fmt.format(start);
  const to = fmt.format(end);
  const until = from.slice(0, 10) === to.slice(0, 10) ? to.slice(11) : to;
  return `${from} – ${until} ${zone === "UTC" ? "UTC" : "北京时间"}`;
}

export function buildTelemetryBookmarkInput(params: {
  date: string;
  instrument: TelemetryInstrument;
  label?: string;
  telemetry?: SolarTelemetryResponse | null;
  range?: TelemetryRange | null;
  zone: SolarTimeZone;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, instrument, telemetry, range, zone } = params;
  const label = params.label ?? telemetry?.label ?? instrument;
  const live = telemetry?.live;
  const summary = range && live ? summarizeTelemetry(live, range) : null;

  return {
    record_key: makeRecordKey({
      record_type: "telemetry",
      date,
      instrument,
      range,
    }),
    record_type: "telemetry",
    date,
    title: params.title ?? (range
      ? `${label} · ${formatTelemetryRange(range, zone)}`
      : `${formatChineseDate(date)} · ${label} 遥测光变曲线`),
    region: null,
    instrument,
    coronal_hole: null,
    event_id: null,
    asset: null,
    metadata: {
      label,
      ...(range && {
        start_ms: range.start,
        end_ms: range.end,
        time_zone: zone,
        source_url: live?.source_url,
        summary,
      }),
      is_recent: telemetry?.is_recent ?? null,
      scale: telemetry?.live?.scale ?? null,
      unit: telemetry?.live?.unit ?? null,
      secondary_unit: telemetry?.live?.secondary_unit ?? null,
      archive_plot_path: telemetry?.date === date ? telemetry.archive_plot_path : null,
      external_live_url: telemetry?.external_live_url ?? null,
      caption: telemetry?.caption ?? null,
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

export function buildDailySnapshotBookmarkInput(params: {
  date: string;
  manifest?: SolarMonitorManifest | null;
  title?: string;
  metadata?: Record<string, unknown>;
  note?: string;
  tags?: string[];
}): CreateBookmarkInput {
  const { date, manifest } = params;
  const arCount = manifest?.ar_summary?.length ?? 0;
  const chCount = manifest?.ch_summary?.length ?? 0;
  const regions = (manifest?.ar_summary ?? []).map((r) => r.number);

  return {
    record_key: makeRecordKey({
      record_type: "daily_snapshot",
      date,
    }),
    record_type: "daily_snapshot",
    date,
    title:
      params.title ??
      `${formatChineseDate(date)} · 当日太阳观测快照（${arCount} 活动区 / ${chCount} 冕洞）`,
    region: null,
    instrument: null,
    coronal_hole: null,
    event_id: null,
    asset: null,
    metadata: {
      utc_today: manifest?.utc_today ?? null,
      has_data: manifest?.has_data ?? null,
      ar_count: arCount,
      ch_count: chCount,
      regions,
      smart_count: manifest?.smart_count ?? null,
      charm_count: manifest?.charm_count ?? null,
      issue_time: manifest?.issue_time ?? null,
      source_url: manifest?.source_url ?? null,
      ...(params.metadata ?? {}),
    },
    note: params.note,
    tags: params.tags,
  };
}

/* ---------- Backend API Client ---------- */

function backend() {
  const cfg = getConfig();
  if (!cfg) throw new Error("尚未配置后端连接地址。");
  const apiKey = cfg.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  const headers: Record<string, string> = {};
  if (apiKey) headers["X-Api-Key"] = apiKey;
  return {
    base: cfg.deploymentUrl.replace(/\/$/, ""),
    headers,
  };
}

async function parseErrorMessage(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as
    | { error?: string; detail?: string; message?: string }
    | null;
  return body?.error || body?.detail || body?.message || `HTTP ${response.status}`;
}

export async function fetchSolarBookmarks(filters?: {
  date?: string;
  record_type?: SolarRecordType;
  region?: string;
  tag?: string;
  q?: string;
}): Promise<SolarObservationBookmark[]> {
  const { base, headers } = backend();
  const params = new URLSearchParams();
  if (filters?.date) params.set("date", filters.date);
  if (filters?.record_type) params.set("record_type", filters.record_type);
  if (filters?.region) params.set("region", filters.region);
  if (filters?.tag) params.set("tag", filters.tag);
  if (filters?.q) params.set("q", filters.q);
  const qs = params.toString();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks${qs ? `?${qs}` : ""}`,
    { headers, cache: "no-store" }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmarks?: SolarObservationBookmark[] };
  return data.bookmarks ?? [];
}

export async function upsertSolarBookmark(
  input: CreateBookmarkInput
): Promise<SolarObservationBookmark> {
  const { base, headers } = backend();
  const response = await fetch(`${base}/api/solarmonitor/bookmarks`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmark: SolarObservationBookmark };
  return data.bookmark;
}

export async function updateSolarBookmark(
  bookmarkId: string,
  patch: UpdateBookmarkInput
): Promise<SolarObservationBookmark> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks/${encodeURIComponent(bookmarkId)}`,
    {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmark: SolarObservationBookmark };
  return data.bookmark;
}

export async function deleteSolarBookmark(bookmarkId: string): Promise<void> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks/${encodeURIComponent(bookmarkId)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}

export async function addSolarAnnotation(
  bookmarkId: string,
  input: {
    text: string;
    category?: SolarAnnotationCategory;
    tags?: string[];
  }
): Promise<SolarObservationBookmark> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks/${encodeURIComponent(bookmarkId)}/annotations`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmark: SolarObservationBookmark };
  return data.bookmark;
}

export async function updateSolarAnnotation(
  bookmarkId: string,
  annotationId: string,
  patch: {
    text?: string;
    category?: SolarAnnotationCategory;
    tags?: string[];
  }
): Promise<SolarObservationBookmark> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks/${encodeURIComponent(bookmarkId)}/annotations/${encodeURIComponent(annotationId)}`,
    {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmark: SolarObservationBookmark };
  return data.bookmark;
}

export async function deleteSolarAnnotation(
  bookmarkId: string,
  annotationId: string
): Promise<SolarObservationBookmark> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/bookmarks/${encodeURIComponent(bookmarkId)}/annotations/${encodeURIComponent(annotationId)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { bookmark: SolarObservationBookmark };
  return data.bookmark;
}

export async function fetchSolarDatasets(): Promise<SolarResearchDataset[]> {
  const { base, headers } = backend();
  const response = await fetch(`${base}/api/solarmonitor/datasets`, {
    headers,
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { datasets?: SolarResearchDataset[] };
  return data.datasets ?? [];
}

export async function fetchSolarDatasetDetail(
  datasetId: string
): Promise<SolarResearchDatasetDetail> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/datasets/${encodeURIComponent(datasetId)}`,
    { headers, cache: "no-store" }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { dataset: SolarResearchDatasetDetail };
  return data.dataset;
}

export async function createSolarDataset(
  input: CreateDatasetInput
): Promise<SolarResearchDatasetDetail> {
  const { base, headers } = backend();
  const response = await fetch(`${base}/api/solarmonitor/datasets`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { dataset: SolarResearchDatasetDetail };
  return data.dataset;
}

export async function updateSolarDataset(
  datasetId: string,
  patch: UpdateDatasetInput
): Promise<SolarResearchDatasetDetail> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/datasets/${encodeURIComponent(datasetId)}`,
    {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const data = (await response.json()) as { dataset: SolarResearchDatasetDetail };
  return data.dataset;
}

export async function deleteSolarDataset(datasetId: string): Promise<void> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/datasets/${encodeURIComponent(datasetId)}`,
    {
      method: "DELETE",
      headers,
    }
  );
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}

export function datasetExportUrl(
  datasetId: string,
  format: "csv" | "json" | "jsonl" | "readme"
): string {
  const cfg = getConfig();
  const base = cfg ? cfg.deploymentUrl.replace(/\/$/, "") : "";
  return `${base}/api/solarmonitor/datasets/${encodeURIComponent(datasetId)}/export?format=${encodeURIComponent(format)}`;
}

export type SolarInterpretation = {
  observation: string;
  change: string;
  uncertainty: string;
  sources: { label: string; time: string; detail: string; url: string; image: boolean }[];
};

export async function interpretSolarRecord(
  target: CreateBookmarkInput,
  question: string,
  notes: string,
  history: string,
  signal: AbortSignal
): Promise<SolarInterpretation> {
  const { base, headers } = backend();
  const response = await fetch(`${base}/api/solarmonitor/interpretation`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      record_type: target.record_type,
      date: target.date.replaceAll("-", ""),
      region: target.region || null,
      instrument: target.instrument || null,
      coronal_hole: target.coronal_hole || null,
      event_id: target.event_id || null,
      event_type: target.record_type === "swpc_event" ? target.metadata?.type : undefined,
      filename: target.asset?.filename,
      question,
      notes: notes.slice(-4000),
      history: history.slice(-6000),
    }),
  });
  if (response.status === 404) throw new Error("当前后端尚未提供观测解读，请更新后端。");
  if (!response.ok) throw new Error(await parseErrorMessage(response));
  return response.json();
}

function formatBookmarkSummaryBlock(
  bookmark: SolarObservationBookmark,
  index?: number
): string {
  const prefix = index !== undefined ? `${index + 1}. ` : "";
  const typeLabel = RECORD_TYPE_LABELS_ZH[bookmark.record_type] ?? bookmark.record_type;
  const parts = [
    `${prefix}**${bookmark.title}**`,
    `- 类型：${typeLabel}（\`${bookmark.record_type}\`）`,
    `- 观测日期：${bookmark.date}（${formatChineseDate(bookmark.date)}）`,
    `- 记录键：\`${bookmark.record_key}\``,
  ];
  if (bookmark.region) parts.push(`- NOAA 活动区：${bookmark.region}`);
  if (bookmark.instrument) parts.push(`- 观测仪器/波段：${bookmark.instrument}`);
  if (bookmark.coronal_hole) parts.push(`- 冕洞编号：${bookmark.coronal_hole}`);
  if (bookmark.event_id) parts.push(`- SWPC 事件编号：${bookmark.event_id}`);
  if (bookmark.tags?.length) parts.push(`- 标签：${bookmark.tags.join("、")}`);
  if (bookmark.note?.trim()) parts.push(`- 备注：${bookmark.note.trim()}`);
  if (bookmark.asset?.filename) {
    parts.push(
      `- 图像：${bookmark.asset.folder ?? "pngs"}/${bookmark.asset.sub ?? ""}/${bookmark.asset.filename}` +
        (bookmark.asset.fits_filename ? `（FITS: ${bookmark.asset.fits_filename}）` : "")
    );
  }
  const facts = Object.entries(bookmark.metadata ?? {})
    .filter(([, value]) => value != null && value !== "")
    .slice(0, 10)
    .map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
  if (facts.length) parts.push(`- 观测元数据：${facts.join("；")}`);
  if (bookmark.annotations?.length) {
    parts.push("- 我的批注：");
    for (const ann of bookmark.annotations) {
      const label = ann.category === "observation" ? "" : `【${ANNOTATION_CATEGORY_LABELS_ZH[ann.category]}】`;
      const tagStr = ann.tags.length > 0 ? ` [${ann.tags.join(", ")}]` : "";
      parts.push(`  * ${label}${ann.text}${tagStr}`);
    }
  }
  return parts.join("\n");
}

export function buildDatasetResearchPrompt(
  dataset: SolarResearchDatasetDetail,
  customQuestion?: string
): string {
  const dateRangeText =
    dataset.date_range.start && dataset.date_range.end
      ? dataset.date_range.start === dataset.date_range.end
        ? dataset.date_range.start
        : `${dataset.date_range.start} 至 ${dataset.date_range.end}`
      : "未限定";
  const regionsText =
    dataset.regions.length > 0 ? dataset.regions.map((r) => `NOAA ${r}`).join("、") : "未指定特定活动区";
  const typeCountsText = Object.entries(dataset.record_type_counts ?? {})
    .map(([k, v]) => `${RECORD_TYPE_LABELS_ZH[k as SolarRecordType] ?? k}: ${v}`)
    .join("；");

  const lines: string[] = [
    `请基于我在太阳活动监测中构建的自研科研数据集开展深入太阳物理分析：`,
    ``,
    `## 数据集概览`,
    `- **数据集名称**：${dataset.name}`,
    `- **数据集 ID**：\`${dataset.id}\`（Schema: \`${dataset.schema_version}\`）`,
    `- **本地物化目录**：\`${dataset.dataset_dir}\``,
    `- **科研目标**：${dataset.research_goal || "综合分析所收录观测样本的物理演化与空间天气关联"}`,
    ...(dataset.description ? [`- **数据集说明**：${dataset.description}`] : []),
    ...(dataset.tags.length > 0 ? [`- **主题标签**：${dataset.tags.join("、")}`] : []),
    `- **观测日期范围**：${dateRangeText}`,
    `- **涵盖 NOAA 活动区**：${regionsText}`,
    `- **样本与批注规模**：共 ${dataset.record_count} 条观测记录、${dataset.annotation_count} 条批注${typeCountsText ? `（${typeCountsText}）` : ""}`,
    ``,
    `## 已收录观测记录与科研批注`,
    ...(dataset.records.length > 0
      ? dataset.records.map((rec, idx) => formatBookmarkSummaryBlock(rec, idx))
      : ["（暂无已展开记录，请读取本地数据集文件获取完整列表）"]),
    ``,
    `## 分析要求与工具调用指引`,
    `1. 请优先检查本地数据集目录 \`${dataset.dataset_dir}\` 下的 \`${dataset.files.manifest}\`（dataset.json）、\`${dataset.files.records_csv}\`、\`${dataset.files.records_jsonl}\`、\`${dataset.files.annotations}\` 与 \`${dataset.files.readme}\`，或调用 \`jw_solar_list_user_datasets\`（\`dataset_id="${dataset.id}"\`）获取结构化全量数据。`,
    `2. 针对上述时间范围与 NOAA 活动区，按需调用 \`jw_solarmonitor_build_bundle\`、\`jw_solarmonitor_analyze_bundle\` 或 \`jw_solarmonitor_snapshot\` 补充拉取多波段极紫外/磁场图像、Hale/McIntosh 分类演化、SWPC 耀斑/CME 事件列表及 GOES/ACE 遥测数据以做交叉验证。`,
    `3. 结合研究目标，逐条回应我的备注与批注。用观测证据核对我的推测，区分已有证据和待验证的解释。`,
  ];

  if (customQuestion && customQuestion.trim()) {
    lines.push("", "## 本次重点研究问题", customQuestion.trim());
  }

  return lines.join("\n");
}

export function buildBookmarkResearchPrompt(bookmark: SolarObservationBookmark, live?: SolarTelemetryResponse["live"]): ResearchDraft {
  const range = telemetryRangeOf(bookmark);
  if (range) return solarDraft(bookmark, range, bookmark.annotations, live);
  return [
    `请针对以下这条太阳活动观测收藏记录开展专项太阳物理分析：`,
    ``,
    formatBookmarkSummaryBlock(bookmark),
    ``,
    `## 分析要求与工具指引`,
    `1. 可调用 \`jw_solar_list_bookmarks\` 检索关联收藏上下文，并调用 \`jw_solarmonitor_snapshot\`（日期 \`${bookmark.date}\`）或 \`jw_solarmonitor_build_bundle\` 获取该时段完整活动区参数、SWPC 爆发事件与 GOES/ACE 空间天气背景。`,
    `2. 结合我的研究备注与结构化批注，从光球磁场位形（Hale/McIntosh 分类）、色球/日冕多波段响应以及潜在耀斑/高速流效应进行定量与物理机制剖析，并提出可进一步验证的观测切入点。`,
  ].join("\n");
}
