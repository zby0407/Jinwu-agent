import { getConfig } from "@/lib/config";

/**
 * Frontend client, types, date utilities, and Chinese solar-physics terminology
 * for the SolarMonitor.org observatory workspace (`/api/solarmonitor/*`).
 */

export type SolarTimeZone = "UTC" | "Asia/Shanghai";

export type SolarViewMode = "index" | "full_disk" | "region" | "forecast" | "chimera" | "collections";

export type TelemetryInstrument =
  | "goes-xray"
  | "goes-proton"
  | "goes-electron"
  | "ace-plasma"
  | "ace-mag"
  | "eve-3day"
  | "eve-6hr";

export type SolarPanelItem = {
  type: string;
  state: "img" | "nodata" | "bake" | "keyh" | string;
  caption: string;
  inst?: string;
  file?: string;
};

export type SolarEventLink = {
  label: string;
  url?: string | null;
  prefix?: string | null;
  suffix?: string | null;
  yesterday?: boolean;
};

export type SolarActiveRegionRow = {
  number: string;
  pos: [string, string];
  hale: [string, string];
  hale_letters?: string;
  mcintosh: [string, string];
  area: [string, string];
  nspots: [string, string];
  events: "-" | SolarEventLink[];
};

export type SolarForecastRow = {
  region: string;
  mcintosh?: string;
  c?: string[];
  m?: string[];
  x?: string[];
  raw?: string[];
};

export type SolarCoronalHoleRow = {
  number: string;
  cent: string;
  xcen: string;
  ycen: string;
  ext: string;
  width: string;
  area: string;
  mB: string;
  phi: string;
};

export type SolarRegionAssets = {
  ar?: Record<string, string>;
  ar_small?: Record<string, string>;
  ap?: Record<string, string>;
  ap_small?: Record<string, string>;
  panels?: Record<string, SolarPanelItem[]>;
};

export type SolarImageMapPoint = [number, number, string];

export type SolarMonitorManifest = {
  status: string;
  date: string;
  utc_today: string;
  has_data: boolean;
  warning: string | null;
  source_url: string;
  ar_summary: SolarActiveRegionRow[] | null;
  na_events: "none" | SolarEventLink[] | null;
  ch_summary: SolarCoronalHoleRow[] | null;
  forecast: "none" | SolarForecastRow[] | null;
  ar_titles: Record<string, string> | null;
  motd: string | null;
  issue_time: [string, string] | null;
  imagemaps: Record<string, SolarImageMapPoint[]>;
  thmb: string[];
  fd: Record<string, string>;
  fits: Record<string, string>;
  ch: Record<string, string>;
  pr: Record<string, string>;
  fd_panels: Record<string, SolarPanelItem[]> | null;
  regions: Record<string, SolarRegionAssets>;
  smart_count: number | null;
  charm_count: number | null;
};

export type RegionLookupMatch = {
  region: string;
  last_date: string;
};

export type RegionLookupResponse = {
  status: string;
  query: string;
  exact: RegionLookupMatch | null;
  matches: RegionLookupMatch[];
  total: number;
};

export type SwpcEventRow = {
  event_id: string;
  marker: string;
  begin: string;
  max: string;
  end: string;
  obs: string;
  quality: string;
  type: string;
  loc_frq: string;
  particulars: string;
  region: string | null;
};

export type SolarEventsResponse = {
  status: string;
  date: string;
  available: boolean;
  created: string | null;
  raw: string;
  events: SwpcEventRow[];
  source_url: string;
};

export type TelemetrySeries = {
  id: string;
  label: string;
  color: string;
  axis?: "primary" | "secondary";
  points: [number, number | null][];
};

export type SolarTelemetryResponse = {
  status: string;
  instrument: TelemetryInstrument;
  label: string;
  date: string;
  is_recent: boolean;
  live: {
    scale: "log" | "linear";
    unit: string;
    secondary_unit?: string;
    series: TelemetrySeries[];
    source_url: string;
  } | null;
  live_error: string | null;
  archive_plot_path: string;
  archive_source_url: string;
  external_live_url: string;
  caption: string | null;
};

/* ---------- instrument metadata (complete SolarMonitor.org catalog) ---------- */

export type InstrumentMeta = {
  labelZh: string;
  shortZh: string;
  en: string;
  layer: string;
  temp?: string;
};

export const INSTRUMENT_META: Record<string, InstrumentMeta> = {
  shmi_maglc: { labelZh: "HMI 光球视向磁图", shortZh: "HMI 磁图", en: "SDO/HMI Magnetogram", layer: "光球磁场" },
  chmi_06173: { labelZh: "HMI 6173 Å 连续谱", shortZh: "HMI 6173 Å", en: "SDO/HMI Continuum", layer: "光球白光", temp: "6,000 K" },
  shmi_magss: { labelZh: "HMI 黑子轮廓磁图", shortZh: "黑子轮廓", en: "Sunspot Contours", layer: "光球磁场" },
  smdi_maglc: { labelZh: "MDI 视向磁图", shortZh: "MDI 磁图", en: "SOHO/MDI Magnetogram", layer: "光球磁场" },
  smdi_igram: { labelZh: "MDI 连续谱白光", shortZh: "MDI 白光", en: "SOHO/MDI Continuum", layer: "光球白光" },
  gong_maglc: { labelZh: "GONG+ 视向磁图", shortZh: "GONG 磁图", en: "GONG+ Magnetogram", layer: "地基光球磁场" },
  gong_igram: { labelZh: "GONG+ 白光连续谱", shortZh: "GONG 白光", en: "GONG+ Continuum", layer: "地基光球白光" },
  gong_bgrad: { labelZh: "GONG 磁场梯度图", shortZh: "磁场梯度", en: "Magnetic Gradient", layer: "磁场非势性" },
  gong_farsd: { labelZh: "GONG 日背日震图", shortZh: "GONG 太阳背面", en: "GONG Farside", layer: "太阳背面活动区" },
  slis_chrom: { labelZh: "SOLIS 色球磁图", shortZh: "SOLIS 磁图", en: "SOLIS Chromospheric Mag", layer: "色球磁场" },
  bbso_halph: { labelZh: "GHN Hα 色球像", shortZh: "GHN Hα", en: "Global H-alpha Network", layer: "色球暗条/耀斑", temp: "10,000 K" },
  swap_00174: { labelZh: "SWAP 174 Å 极紫外", shortZh: "SWAP 174 Å", en: "PROBA2/SWAP 174 Å", layer: "日冕", temp: "1.0 MK" },
  hxrt_flter: { labelZh: "Hinode XRT 软 X 射线", shortZh: "Hinode XRT", en: "Hinode XRT", layer: "高温活动区日冕", temp: "2–10 MK" },
  gsxi_flter: { labelZh: "GOES SXI 软 X 射线", shortZh: "SXI X 射线", en: "GOES SXI X-rays", layer: "高温日冕" },
  ysxt_flter: { labelZh: "Yohkoh SXT 软 X 射线", shortZh: "Yohkoh SXT", en: "Yohkoh SXT", layer: "高温日冕" },
  seit_00171: { labelZh: "EIT 171 Å 极紫外", shortZh: "EIT 171 Å", en: "SOHO/EIT 171 Å", layer: "宁静日冕", temp: "1.0 MK" },
  seit_00195: { labelZh: "EIT 195 Å 极紫外", shortZh: "EIT 195 Å", en: "SOHO/EIT 195 Å", layer: "日冕/冕洞", temp: "1.5 MK" },
  seit_00284: { labelZh: "EIT 284 Å 极紫外", shortZh: "EIT 284 Å", en: "SOHO/EIT 284 Å", layer: "活动区日冕", temp: "2.0 MK" },
  seit_00304: { labelZh: "EIT 304 Å 极紫外", shortZh: "EIT 304 Å", en: "SOHO/EIT 304 Å", layer: "色球/过渡区", temp: "50,000 K" },
  stra_00195: { labelZh: "STEREO-A 195 Å", shortZh: "STEREO-A", en: "STEREO A EUVI 195 Å", layer: "侧面日冕视角", temp: "1.5 MK" },
  strb_00195: { labelZh: "STEREO-B 195 Å", shortZh: "STEREO-B", en: "STEREO B EUVI 195 Å", layer: "侧面日冕视角", temp: "1.5 MK" },
  trce_m0171: { labelZh: "TRACE 171 Å 拼接图", shortZh: "TRACE 171 Å", en: "TRACE 171 Å Mosaic", layer: "日冕环", temp: "1.0 MK" },
  saia_00094: { labelZh: "AIA 94 Å（耀斑日冕）", shortZh: "AIA 94 Å", en: "SDO/AIA 94 Å", layer: "耀斑高温等离子体", temp: "6.3 MK" },
  saia_00131: { labelZh: "AIA 131 Å（极高温耀斑）", shortZh: "AIA 131 Å", en: "SDO/AIA 131 Å", layer: "耀斑核心区", temp: "0.4 / 10 MK" },
  saia_00171: { labelZh: "AIA 171 Å（日冕环）", shortZh: "AIA 171 Å", en: "SDO/AIA 171 Å", layer: "上过渡区/宁静日冕", temp: "0.6 MK" },
  saia_00193: { labelZh: "AIA 193 Å（日冕与冕洞）", shortZh: "AIA 193 Å", en: "SDO/AIA 193 Å", layer: "日冕/冕洞/耀斑", temp: "1.2 / 20 MK" },
  saia_00211: { labelZh: "AIA 211 Å（活动区日冕）", shortZh: "AIA 211 Å", en: "SDO/AIA 211 Å", layer: "高温活动区", temp: "2.0 MK" },
  saia_00304: { labelZh: "AIA 304 Å（色球日珥）", shortZh: "AIA 304 Å", en: "SDO/AIA 304 Å", layer: "色球/过渡区", temp: "50,000 K" },
  saia_00335: { labelZh: "AIA 335 Å（活动区日冕）", shortZh: "AIA 335 Å", en: "SDO/AIA 335 Å", layer: "活动区日冕", temp: "2.5 MK" },
  saia_01600: { labelZh: "AIA 1600 Å（过渡区）", shortZh: "AIA 1600 Å", en: "SDO/AIA 1600 Å", layer: "上光球/过渡区", temp: "100,000 K" },
  saia_01700: { labelZh: "AIA 1700 Å（光球温度极小层）", shortZh: "AIA 1700 Å", en: "SDO/AIA 1700 Å", layer: "光球表面", temp: "4,500 K" },
  saia_04500: { labelZh: "AIA 4500 Å 白光", shortZh: "AIA 4500 Å", en: "SDO/AIA 4500 Å", layer: "光球", temp: "5,000 K" },
  saia_chimr: { labelZh: "CHIMERA 日冕洞分割", shortZh: "CHIMERA 冕洞", en: "CHIMERA Segmentation", layer: "AIA 171/193/211 多波段分割" },
  bake_00171: { labelZh: "CCD 烘烤维护期", shortZh: "CCD 烘烤", en: "CCD BAKEOUT", layer: "仪器维护" },
  keyh_00171: { labelZh: "SOHO 通信盲区期", shortZh: "SOHO 盲区", en: "SOHO KEYHOLE", layer: "星地链路受限" },
  bake_00195: { labelZh: "CCD 烘烤维护期", shortZh: "CCD 烘烤", en: "CCD BAKEOUT", layer: "仪器维护" },
  keyh_00195: { labelZh: "SOHO 通信盲区期", shortZh: "SOHO 盲区", en: "SOHO KEYHOLE", layer: "星地链路受限" },
};

export const REGION_TYPES: string[] = [
  "shmi_maglc",
  "chmi_06173",
  "shmi_magss",
  "saia_00094",
  "saia_00131",
  "saia_00171",
  "saia_00193",
  "saia_00211",
  "saia_00304",
  "saia_00335",
  "saia_01600",
  "saia_01700",
  "swap_00174",
  "hxrt_flter",
  "bbso_halph",
  "gong_maglc",
  "gong_bgrad",
  "smdi_maglc",
  "smdi_igram",
  "seit_00304",
  "seit_00195",
  "seit_00284",
  "ysxt_flter",
];

const FALLBACK_TAB_TYPES: Record<number, string[]> = {
  1: ["shmi_maglc", "chmi_06173", "bbso_halph", "swap_00174", "saia_00193", "hxrt_flter"],
  2: ["shmi_maglc", "slis_chrom", "gong_farsd", "strb_00195", "saia_00193", "stra_00195"],
  3: ["shmi_maglc", "saia_00094", "saia_00131", "saia_00171", "saia_00193", "saia_00211"],
  4: ["shmi_maglc", "saia_00304", "saia_00335", "saia_01600", "saia_01700", "chmi_06173"],
};

export const PANEL_TABS: { id: "1" | "2" | "3" | "4"; label: string; short: string; en: string }[] = [
  { id: "1", label: "主要观测波段", short: "主要波段", en: "Main" },
  { id: "2", label: "背面与立体视角", short: "太阳背面", en: "Far-side" },
  { id: "3", label: "SDO 短波极紫外", short: "SDO 短波", en: "SDO short-wave" },
  { id: "4", label: "SDO 长波与光球", short: "SDO 长波", en: "SDO long-wave" },
];

export const SWPC_EVENT_TYPE_ZH: Record<string, string> = {
  XRA: "X 射线耀斑",
  FLA: "Hα 光学耀斑",
  RSP: "射电扫频爆发",
  RBR: "单频射电爆发",
  RNS: "射电噪声风暴",
  DSF: "暗条消失",
  CME: "日冕物质抛射",
  LPS: "环状日珥系统",
  BSL: "亮涌喷流",
  EPL: "爆发日珥",
  C245: "245 MHz 射电爆发",
};

export function instrumentMeta(type: string | null | undefined): InstrumentMeta {
  if (!type) return { labelZh: "太阳观测图", shortZh: "观测图", en: "Solar Image", layer: "" };
  const key = typeKey(type);
  return (
    INSTRUMENT_META[type] ??
    INSTRUMENT_META[key] ?? {
      labelZh: type,
      shortZh: type,
      en: type,
      layer: "太阳观测",
    }
  );
}

/** Match sm.js: substr(type, 0, 4) + "_" + substr(type, 5, 5) */
export function typeKey(type: string | null | undefined): string {
  const s = String(type || "");
  return `${s.slice(0, 4)}_${s.slice(5, 10)}`;
}

export function availableTabsForDate(date: string): typeof PANEL_TABS {
  if (date > "20100804") return PANEL_TABS;
  if (date < "20090520") return PANEL_TABS.slice(0, 1);
  return PANEL_TABS.slice(0, 2);
}

export function emptyPanelsForDate(date: string): Record<string, SolarPanelItem[]> {
  const preSdo = date < "20090520";
  const out: Record<string, SolarPanelItem[]> = {};
  for (const num of [1, 2, 3, 4] as const) {
    out[String(num)] = FALLBACK_TAB_TYPES[num].map((t) => {
      const type = preSdo && t === "shmi_maglc" ? "smdi_maglc" : preSdo && t === "chmi_06173" ? "smdi_igram" : t;
      return { type, state: "nodata", caption: "当日暂无该波段观测数据" };
    });
  }
  return out;
}

export function findRegionKey<T>(map: Record<string, T> | null | undefined, region: string | null | undefined): string | null {
  if (!map || !region) return null;
  if (Object.prototype.hasOwnProperty.call(map, region)) return region;
  const digits = region.replace(/\D+/g, "");
  const num = Number(digits);
  if (!num) return null;
  for (const key of Object.keys(map)) {
    if (/^\d+$/.test(key) && Number(key) === num) return key;
  }
  if (digits.length === 4) {
    const prefixed = `1${digits}`;
    if (Object.prototype.hasOwnProperty.call(map, prefixed)) return prefixed;
  }
  return null;
}

export function formatRegionNumber(raw: string): string {
  const digits = raw.replace(/\D+/g, "");
  return digits.length < 5 ? digits.padStart(5, "0") : digits;
}

/* ---------- date & timezone utilities ---------- */

export const MIN_SM_DATE = "19960101";
const DAY_MS = 86_400_000;

export function ymdToDate(ymd: string): Date {
  return new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
}

export function dateToYmd(d: Date): string {
  return (
    String(d.getUTCFullYear()).padStart(4, "0") +
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    String(d.getUTCDate()).padStart(2, "0")
  );
}

export function utcTodayYmd(): string {
  return dateToYmd(new Date());
}

export function shiftYmd(ymd: string, days: number): string {
  return dateToYmd(new Date(ymdToDate(ymd).getTime() + days * DAY_MS));
}

export function ymdToIso(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

export function formatChineseDate(ymd: string): string {
  if (!/^\d{8}$/.test(ymd)) return ymd;
  const d = ymdToDate(ymd);
  const weekDays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 · ${weekDays[d.getUTCDay()]}`;
}

export function parseFlexibleDate(input: string): string | null {
  const trimmed = input.trim();
  const compact = trimmed.match(/(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})$/);
  if (!compact) return null;
  const y = Number(compact[1]);
  const m = Number(compact[2]);
  const day = Number(compact[3]);
  if (y < 1996 || m < 1 || m > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, day));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return `${compact[1]}${compact[2]}${compact[3]}`;
}

/**
 * Parse a SolarMonitor panel caption like "HMI Mag 20261207 06:58" into
 * a formatted timestamp in either UTC or 北京时间 (UTC+8).
 */
export function formatCaptionTime(caption: string, zone: SolarTimeZone): string | null {
  const m = caption.match(/(\d{4})(\d{2})(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return formatTimestampMs(ms, zone);
}

export function formatTimestampMs(ms: number, zone: SolarTimeZone, withDate = true): string {
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const suffix = zone === "UTC" ? "UTC" : "北京";
  return `${fmt.format(ms)} ${suffix}`;
}

/** Parse SolarMonitor issue_time like "7-Dec-2026 08:30 UT" into localized string. */
export function formatIssueTime(raw: string | null | undefined, zone: SolarTimeZone): string {
  if (!raw) return "—";
  const m = raw.match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{2}):(\d{2})/);
  if (!m) return raw;
  const months: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };
  const mo = months[m[2].toLowerCase()];
  if (mo === undefined) return raw;
  const ms = Date.UTC(Number(m[3]), mo, Number(m[1]), Number(m[4]), Number(m[5]));
  const fmt = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${fmt.format(ms)} ${zone === "UTC" ? "UTC" : "北京时间"}`;
}

/* ---------- external SolarMonitor / LMSAL / HEK links ---------- */

export function buildHekUrl(date: string): string {
  const prev = shiftYmd(date, -1);
  const iso = (d: string) => `${ymdToIso(d)}T00:00:00`;
  return (
    "https://www.lmsal.com/isolsearch?hek_query=https://www.lmsal.com/hek/her?cosec=2&&cmd=search&type=column" +
    "&event_type=ar,ce,cd,ch,cj,cw,ef,fi,fe,fa,fl,lp,os,sg,sp,ss,pg,ot,nr&event_region=all" +
    "&event_coordsys=helioprojective&x1=-5000&x2=5000&y1=-5000&y2=5000&result_limit=40" +
    `&event_starttime=${iso(prev)}&event_endtime=${iso(date)}`
  );
}

export const SOLARSOFT_LAST_EVENTS_URL = "https://www.lmsal.com/solarsoft/last_events/";
export const SOHO_HOTSHOTS_URL = "https://soho.nascom.nasa.gov/hotshots/2004_01_04/";

/* ---------- classification & color helpers ---------- */

export function haleBadgeTone(hale: string | null | undefined): "delta" | "gamma" | "beta" | "alpha" | "none" {
  const value = (hale || "").toLowerCase();
  if (!value || value === "-") return "none";
  if (value.includes("δ") || value.includes("d")) return "delta";
  if (value.includes("γ") || value.includes("g")) return "gamma";
  if (value.includes("β") || value.includes("b")) return "beta";
  return "alpha";
}

export function flareGradeFromLabel(label: string | null | undefined): "X" | "M" | "C" | "B" | "A" | null {
  const m = (label || "").trim().match(/^([XMCBA])/i);
  return m ? (m[1].toUpperCase() as "X" | "M" | "C" | "B" | "A") : null;
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  const trimmed = (url || "").trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : null;
}

/* ---------- backend API calls ---------- */

function backend() {
  const cfg = getConfig();
  if (!cfg) throw new Error("尚未配置后端连接地址。");
  const apiKey = cfg.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  return {
    base: cfg.deploymentUrl.replace(/\/$/, ""),
    headers: apiKey ? { "X-Api-Key": apiKey } : undefined,
  };
}

export function assetUrl(
  date: string,
  folder: "pngs" | "fits",
  sub: string,
  filename: string,
  download = false
): string {
  const { base } = backend();
  const path = `${base}/api/solarmonitor/asset/${encodeURIComponent(date)}/${folder}/${encodeURIComponent(sub)}/${encodeURIComponent(filename)}`;
  return download ? `${path}?download=1` : path;
}

export function panelImageSrc(
  date: string,
  manifest: SolarMonitorManifest,
  panel: SolarPanelItem,
  opts?: { small?: boolean; region?: string | null }
): string | null {
  if (panel.state !== "img") return null;
  if (opts?.region) {
    if (!panel.inst || !panel.file) return null;
    return assetUrl(date, "pngs", panel.inst, panel.file);
  }
  const thumbName = `${panel.type}${opts?.small ? "_thumb_small60.jpg" : "_thumb.png"}`;
  if (manifest.thmb.includes(thumbName)) {
    return assetUrl(date, "pngs", "thmb", thumbName);
  }
  if (panel.inst && panel.file) {
    return assetUrl(date, "pngs", panel.inst, panel.file);
  }
  return null;
}

export function plotImageSrc(instrument: TelemetryInstrument, date: string): string {
  const { base } = backend();
  return `${base}/api/solarmonitor/plot/${encodeURIComponent(instrument)}/${encodeURIComponent(date)}`;
}

const prefetchedUrls = new Set<string>();

/** Deduplicated background browser preload for high-res solar plates. */
export function prefetchSolarImage(url: string | null | undefined): void {
  if (!url || typeof window === "undefined" || prefetchedUrls.has(url)) return;
  if (prefetchedUrls.size > 200) prefetchedUrls.clear();
  prefetchedUrls.add(url);
  const img = new window.Image();
  img.decoding = "async";
  img.src = url;
}

/** Return the already-cached 220px thumbnail URL for instant progressive preview. */
export function thumbUrlForType(
  date: string,
  manifest: SolarMonitorManifest,
  type: string | null | undefined
): string | null {
  if (!type) return null;
  const thumbName = `${type}_thumb.png`;
  if (manifest.thmb.includes(thumbName)) {
    return assetUrl(date, "pngs", "thmb", thumbName);
  }
  const key = typeKey(type);
  const altThumb = `${key}_thumb.png`;
  if (manifest.thmb.includes(altThumb)) {
    return assetUrl(date, "pngs", "thmb", altThumb);
  }
  return null;
}

export async function fetchSolarMonitorManifest(date?: string | null): Promise<SolarMonitorManifest> {
  const { base, headers } = backend();
  const qs = date ? `?date=${encodeURIComponent(date)}` : "";
  const response = await fetch(`${base}/api/solarmonitor/manifest${qs}`, {
    headers,
    cache: "no-store",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as SolarMonitorManifest;
}

export async function lookupSolarMonitorRegion(query: string): Promise<RegionLookupResponse> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/regions/lookup?q=${encodeURIComponent(query)}`,
    { headers, cache: "no-store" }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as RegionLookupResponse;
}

export async function fetchSolarMonitorEvents(date: string): Promise<SolarEventsResponse> {
  const { base, headers } = backend();
  const response = await fetch(
    `${base}/api/solarmonitor/events/${encodeURIComponent(date)}`,
    { headers, cache: "no-store" }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as SolarEventsResponse;
}

export async function fetchSolarMonitorTelemetry(
  instrument: TelemetryInstrument,
  date: string,
  window?: "7d"
): Promise<SolarTelemetryResponse> {
  const { base, headers } = backend();
  const params = new URLSearchParams({ date });
  if (window) params.set("window", window);
  const response = await fetch(
    `${base}/api/solarmonitor/telemetry/${encodeURIComponent(instrument)}?${params}`,
    { headers, cache: "no-store" }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as SolarTelemetryResponse;
}
