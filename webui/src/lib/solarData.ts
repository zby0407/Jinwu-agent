import { formatMessageWithFiles, splitMessageFiles } from "./chatFeedback";
import type {
  CreateBookmarkInput,
  SolarAnnotation,
  TelemetryRange,
} from "./solarCollections";
import type { SolarTelemetryResponse, SolarTimeZone } from "./solarMonitor";

type Live = NonNullable<SolarTelemetryResponse["live"]>;
type Row = [number, ...(number | null)[]];
type SolarMetadata = {
  instrument: string;
  label: string;
  startUTC: string;
  endUTC: string;
  zone: SolarTimeZone;
  source: string;
  summary: string;
  notes: string[];
  columns: string[];
};

// Rows stay in memory until send. Later turns reuse the workspace snapshot,
// never a fresh fetch of the moving SWPC feed.
export type SolarReference = {
  meta: SolarMetadata;
  rows?: Row[];
  file?: string;
};
export type ResearchDraft = string | { text: string; solar: SolarReference };

export const solarQuestions = {
  分析数据: "请分析这段观测的变化，用 GenUI 展示曲线，标出峰值并说明数据局限。",
  提出假设: "请根据这段观测和已有分析提出可证伪的科学假设，说明预测和反例。",
  设计实验:
    "请设计验证实验，列出对照、指标和判据。以这段观测和上文假设为依据，只给方案。",
};

export function summarizeTelemetry(live: Live, range: TelemetryRange) {
  return live.series
    .map((series) => {
      const unit =
        series.axis === "secondary" ? live.secondary_unit : live.unit;
      const label = series.label.replace(` (${unit})`, "");
      let count = 0;
      let peak = -Infinity;
      let peakTime = 0;
      let min = Infinity;
      for (const [time, value] of series.points) {
        if (
          time < range.start ||
          time > range.end ||
          value === null ||
          !Number.isFinite(value)
        )
          continue;
        count++;
        min = Math.min(min, value);
        if (value > peak) {
          peak = value;
          peakTime = time;
        }
      }
      if (!count) return `${label}：无有效读数`;
      return `${label}：${count} 个有效点，最小值 ${Number(
        min.toPrecision(5)
      )}，最大值 ${Number(peak.toPrecision(5))} ${unit ?? ""}（${new Date(
        peakTime
      ).toISOString()}）`;
    })
    .join("\n");
}

export function solarDraft(
  input: CreateBookmarkInput,
  range: TelemetryRange,
  annotations: SolarAnnotation[] = [],
  live?: Live | null,
  zone?: SolarTimeZone
): ResearchDraft {
  const saved = input.metadata;
  const byTime = new Map<number, Row>();
  const columns =
    live?.series.map((series, index) => {
      for (const [time, value] of series.points) {
        if (time < range.start || time > range.end) continue;
        const row: Row = byTime.get(time) ?? [
          time,
          ...Array(live.series.length).fill(null),
        ];
        row[index + 1] = Number.isFinite(value) ? value : null;
        byTime.set(time, row);
      }
      const unit =
        series.axis === "secondary" ? live.secondary_unit : live.unit;
      return unit && !series.label.endsWith(` (${unit})`)
        ? `${series.label} (${unit})`
        : series.label;
    }) ?? [];
  const meta: SolarMetadata = {
    instrument: input.instrument ?? "",
    label: String(saved?.label ?? input.title),
    startUTC: new Date(range.start).toISOString(),
    endUTC: new Date(range.end).toISOString(),
    zone: zone ?? (saved?.time_zone === "UTC" ? "UTC" : "Asia/Shanghai"),
    source: live?.source_url ?? String(saved?.source_url ?? ""),
    summary: live
      ? summarizeTelemetry(live, range)
      : String(saved?.summary ?? ""),
    notes: [input.note ?? "", ...annotations.map((a) => a.text)].filter(
      Boolean
    ),
    columns: byTime.size ? columns : [],
  };
  const rows = byTime.size
    ? [...byTime.values()].sort((a, b) => a[0] - b[0])
    : undefined;
  return {
    text: rows
      ? solarQuestions.分析数据
      : "请根据收藏的观测摘要分析峰值和数据局限。没有原始采样点，请勿推断完整曲线。",
    solar: { meta, rows },
  };
}

// Keep the ordinary quote boundary (also used by the runtime for network
// consent) and the standard attachment list, so task handoffs retain the CSV.
const marker = "\n\n引用内容：\n> 太阳观测研究数据：";

export function formatSolarMessage(
  text: string,
  solar: SolarReference,
  files: readonly { path: string }[]
) {
  const attached = solar.file
    ? [...files, { path: `/inputs/${solar.file}` }]
    : files;
  // A literal @ in an annotation must not expand a workspace file mention.
  const metadata = JSON.stringify(solar.meta).replaceAll("@", "\\u0040");
  return formatMessageWithFiles(text + marker + metadata, attached);
}

export function splitSolarMessage(text: string) {
  const at = text.lastIndexOf(marker);
  if (at < 0) return null;
  const { body, names } = splitMessageFiles(text);
  try {
    const meta = JSON.parse(body.slice(at + marker.length));
    if (
      !meta ||
      ![
        meta.instrument,
        meta.label,
        meta.startUTC,
        meta.endUTC,
        meta.summary,
        meta.source,
      ].every((v) => typeof v === "string") ||
      !(Date.parse(meta.startUTC) < Date.parse(meta.endUTC)) ||
      !["Asia/Shanghai", "UTC"].includes(meta.zone) ||
      ![meta.notes, meta.columns].every(
        (a) => Array.isArray(a) && a.every((v) => typeof v === "string")
      )
    )
      return null;
    const prefix = `solar-${meta.instrument}-${Date.parse(
      meta.startUTC
    )}-${Date.parse(meta.endUTC)}`;
    const last = names.at(-1);
    const file =
      meta.columns.length &&
      last?.startsWith(prefix) &&
      /^(?: \(\d+\))?\.csv$/.test(last.slice(prefix.length))
        ? names.pop()
        : undefined;
    const solar: SolarReference = { meta, file };
    return {
      text: body.slice(0, at),
      files: names.map((name) => ({ name, path: `/inputs/${name}`, size: 0 })),
      solar,
    };
  } catch {
    return null;
  }
}

function csvHeader(meta: SolarMetadata) {
  return [
    "time_utc",
    ...meta.columns.map((s) => `"${s.replaceAll('"', '""')}"`),
  ].join(",");
}

export function solarFile({ meta, rows }: SolarReference) {
  if (!rows) return undefined;
  const lines = rows.map(
    ([ms, ...values]) => `${new Date(ms).toISOString()},${values.join(",")}`
  );
  return new File(
    [[csvHeader(meta), ...lines, ""].join("\n")],
    `solar-${meta.instrument}-${Date.parse(meta.startUTC)}-${Date.parse(
      meta.endUTC
    )}.csv`,
    { type: "text/csv" }
  );
}

export async function readSolarRows([threadId, file, meta]: [
  string,
  string,
  SolarMetadata
]): Promise<Row[]> {
  const params = new URLSearchParams({ threadId, path: `/inputs/${file}` });
  const response = await fetch(`/api/workspace/file?${params}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("无法读取观测附件");
  const [header, ...lines] = (await response.text()).trimEnd().split(/\r?\n/);
  if (header !== csvHeader(meta) || !lines.length)
    throw new Error("观测附件格式不符");
  const start = Date.parse(meta.startUTC),
    end = Date.parse(meta.endUTC);
  let previous = -Infinity;
  return lines.map((line) => {
    const [iso, ...cells] = line.split(",");
    const t = Date.parse(iso);
    const values = cells.map((value) => (value.trim() ? Number(value) : null));
    if (
      !(t >= start && t <= end && t > previous) ||
      values.length !== meta.columns.length ||
      values.some((v) => v !== null && !Number.isFinite(v))
    )
      throw new Error("观测附件与引用不符");
    previous = t;
    return [t, ...values];
  });
}
