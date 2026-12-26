"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import {
  Activity,
  ChevronRight,
  ExternalLink,
  X,
} from "@/components/kubai-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { GenuiFence } from "@/app/components/GenuiFence";
import { formatTelemetryRange } from "@/lib/solarCollections";
import {
  readSolarRows,
  solarQuestions,
  type SolarReference,
} from "@/lib/solarData";
import { safeExternalUrl } from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

type Rows = NonNullable<SolarReference["rows"]>;

// Only timestamps, numbers and display labels enter the sandbox. Notes and
// source links stay in React; the frame cannot submit a follow-up on its own.
function dataVisual(
  { columns, zone, startUTC, endUTC }: SolarReference["meta"],
  rows: Rows
) {
  const bands = columns.map((label) => {
    const parts = label.match(/^(.*) \(([^()]+)\)$/);
    return parts ? { label: parts[1], unit: parts[2] } : { label, unit: "" };
  });
  const data = JSON.stringify({
    bands,
    zone,
    start: Date.parse(startUTC),
    end: Date.parse(endUTC),
    rows,
  }).replaceAll("<", "\\u003c");
  return `<!-- title: 选区数据分析 -->
<style>
  html[data-theme=dark]{--bg:#171d26;--surface:#202934;--accent:#7dd3fc;--muted:#a6b4c6;--accent-soft:#183749}
  html[data-theme=light]{--accent:#0369a1;--accent-soft:#e0f2fe}
  #genui-root{padding:14px;font-size:12px;font-variant-numeric:tabular-nums}
  #bands,.line{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
  .line{justify-content:space-between;color:var(--muted)}
  button{background:var(--surface);color:var(--muted);border:1px solid var(--border);padding:5px 9px;border-radius:8px;font-size:12px}
  button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent);border-color:var(--accent)}
  #plot{position:relative;margin:10px 5px 0 62px;touch-action:pan-y;cursor:crosshair}
  #ticks span{position:absolute;left:0;right:0;border-top:1px dashed var(--border);pointer-events:none}
  #ticks b{position:absolute;right:calc(100% + 8px);white-space:nowrap;transform:translateY(-55%);font-size:11px;font-weight:400;color:var(--muted)}
  #ends{margin-left:62px;font-size:11px}
  #plot svg{height:144px;width:100%;overflow:visible}#axis{position:absolute;inset:0 auto 0 0;border-left:1px dashed var(--muted)}
  #dot{position:absolute;width:10px;height:10px;border:2px solid var(--bg);border-radius:100%;background:var(--accent);transform:translate(-50%,-50%)}
  #read{font-size:14px;color:var(--text);margin-top:12px}#read b{color:var(--accent)}
  #stats{margin-top:12px;display:grid;gap:6px}
  #stats button{text-align:left;display:grid;grid-template-columns:1fr auto;gap:4px 8px;line-height:1.5}
  #stats button:hover{border-color:var(--accent)}#stats b{color:var(--text);font-weight:500}
  #stats .jump{color:var(--accent);grid-column:2;grid-row:1/3;align-self:center}
  @media(max-width:460px){
    #genui-root{padding:10px}#bands button{padding:6px;flex:auto}#read{font-size:12px}
    #stats .jump{grid-row:1}#stats .info{grid-column:1/-1}#stats b{font-size:11px}
  }
</style>
<div id="bands"></div><div class="line" id="read"><span id="time"></span><b id="value"></b></div>
<div id="plot" role="slider" aria-label="采样时刻" aria-valuemin="0" tabindex="0">
  <div id="ticks"></div>
  <svg viewBox="0 0 600 144" preserveAspectRatio="none"><path id="curve" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round"/></svg>
  <div id="axis"></div><div id="dot"></div>
</div>
<div class="line" id="ends"><span id="left"></span><span id="right"></span></div>
<div id="stats"></div>
<script>
const {bands, zone, start, end, rows} = ${data};
const el = id => document.getElementById(id), plot = el('plot');
const fmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone:zone, month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  ...(rows.some(r => r[0] % 60000) ? {second:'2-digit'} : {})
});
const stamp = t => fmt.format(t);
const num = (v, digits = 5) => {
  const value = Number(v.toPrecision(digits));
  return value && (Math.abs(value) < 0.0001 || Math.abs(value) >= 100000) ? value.toExponential() : String(value);
};
el('left').textContent = stamp(start);
el('right').textContent = stamp(end);
plot.setAttribute('aria-valuemax', rows.length - 1);
const x = t => (t - start) / (end - start);
let position = 0, channel = 0;
const stats = bands.map(({label, unit}, c) => {
  let low = Infinity, high = -Infinity, peak = 0, n = 0, sum = 0;
  rows.forEach((r,i) => {
    const v = r[c+1];
    if (v === null) return;
    low = Math.min(low, v);
    if (v > high) { peak = i; high = v; }
    sum += v;
    n++;
  });
  const tab = document.createElement('button');
  tab.textContent = label;
  tab.disabled = !n;
  tab.onclick = () => select(c, position);
  el('bands').append(tab);
  const jump = document.createElement('button');
  const name = document.createElement('b'), info = document.createElement('span'), time = document.createElement('span');
  name.textContent = label + ' · ' + n + ' 个有效点';
  info.className = 'info';
  info.textContent = n ? '均值 ' + num(sum / n) + ' · 峰值 ' + num(high) + ' ' + unit : '无有效读数';
  time.className = 'jump';
  time.textContent = n ? stamp(rows[peak][0]) + ' ↗' : '';
  jump.disabled = !n;
  jump.title = '定位峰值';
  jump.onclick = () => select(c, peak);
  jump.append(name, info, time);
  el('stats').append(jump);
  const ticks = high === low ? [low] : [high, (high + low) / 2, low];
  return {tab, peak, n, ticks, y: v => high === low ? 0.5 : 0.07 + 0.86 * (high - v) / (high - low)};
});
function cursor(i) {
  position = Math.min(rows.length - 1, Math.max(0, i));
  const row = rows[position], v = row[channel+1];
  el('axis').style.left = el('dot').style.left = x(row[0]) * 100 + '%';
  el('dot').hidden = v === null;
  if (v !== null) el('dot').style.top = stats[channel].y(v) * 100 + '%';
  el('time').textContent = stamp(row[0]) + (zone === 'UTC' ? ' UTC' : ' 北京时间');
  el('value').textContent = v === null ? '缺测' : num(v) + ' ' + bands[channel].unit;
  plot.setAttribute('aria-valuenow', position);
  plot.setAttribute('aria-valuetext', el('time').textContent + ' ' + el('value').textContent);
}
function select(c, i) {
  channel = c;
  stats.forEach(({tab}, j) => tab.setAttribute('aria-pressed', j === c));
  const {ticks, y} = stats[c];
  el('ticks').replaceChildren(...ticks.map(v => {
    const line = document.createElement('span'), label = document.createElement('b');
    line.style.top = y(v) * 100 + '%';
    label.textContent = num(v, 3);
    line.append(label);
    return line;
  }));
  let path = '', move = true;
  for (const row of rows) {
    const v = row[c+1];
    if (v === null) { move = true; continue; }
    path += (move ? 'M' : 'L') + (600 * x(row[0])).toFixed(2) + ' ' + (144 * y(v)).toFixed(2) + (move ? 'l0 0' : '');
    move = false;
  }
  el('curve').setAttribute('d', path);
  cursor(i);
}
plot.onpointerdown = plot.onpointermove = e => {
  const box = plot.getBoundingClientRect(), t = start + (end - start) * (e.clientX - box.left) / box.width;
  let a = 0, b = rows.length - 1;
  while (a < b) {
    const m = (a + b) >> 1;
    if (rows[m][0] < t) a = m + 1; else b = m;
  }
  cursor(a && t - rows[a-1][0] <= rows[a][0] - t ? a - 1 : a);
};
plot.onkeydown = e => {
  const i = {ArrowLeft:position - 1, ArrowRight:position + 1, Home:0, End:rows.length - 1}[e.key];
  if (i !== undefined) { e.preventDefault(); cursor(i); }
};
const first = stats.findIndex(s => s.n);
if (first >= 0) select(first, stats[first].peak); else plot.hidden = true;
</script>`;
}

function Sparkline({ rows }: { rows?: Rows }) {
  const path = useMemo(() => {
    if (!rows || rows.length < 2) return "";
    const values = rows.map((row) => row[1]).filter((v) => v !== null);
    if (!values.length) return "";
    const low = Math.min(...values),
      span = Math.max(...values) - low;
    const start = rows[0][0],
      duration = rows[rows.length - 1][0] - start;
    let d = "",
      move = true;
    for (const [time, value] of rows) {
      if (value === null) {
        move = true;
        continue;
      }
      d += `${move ? "M" : "L"}${((52 * (time - start)) / duration).toFixed(
        1
      )} ${span ? (26 - (22 * (value - low)) / span).toFixed(1) : 15}`;
      move = false;
    }
    return d;
  }, [rows]);
  return (
    <span
      className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-300 sm:w-14"
      aria-hidden="true"
    >
      {path ? (
        <svg
          viewBox="-2 0 56 30"
          className="w-8 sm:w-12"
        >
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <Activity className="size-5" />
      )}
    </span>
  );
}

export function SolarDataReference({
  solar,
  threadId,
  onRemove,
  onQuestion,
}: {
  solar: SolarReference;
  threadId: string | null;
  onRemove?: () => void;
  onQuestion?: (question: string, solar: SolarReference) => void;
}) {
  const [open, setOpen] = useState(false);
  const { meta, file } = solar;
  // Share a loaded thumbnail with the next draft, without fetching every
  // attachment when the conversation opens.
  const { data, error, isLoading, mutate } = useSWR(
    file && threadId ? [threadId, file, meta] : null,
    readSolarRows,
    {
      revalidateOnMount: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
    }
  );
  const rows = solar.rows ?? (error ? undefined : data);
  const visual = useMemo(
    () => (open && rows ? dataVisual(meta, rows) : null),
    [meta, open, rows]
  );
  const interval = formatTelemetryRange(
    { start: Date.parse(meta.startUTC), end: Date.parse(meta.endUTC) },
    meta.zone
  );
  const source = safeExternalUrl(meta.source);
  return (
    <div
      role="group"
      aria-label="太阳观测引用"
      className={cn(
        "flex min-w-0 items-center gap-1 rounded-xl border border-sky-600/15 bg-background/65 p-1 text-foreground dark:border-sky-300/15",
        onRemove ? "mx-3 mt-2.5 sm:w-fit sm:max-w-[calc(100%-1.5rem)]" : "mb-2"
      )}
    >
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && file && threadId) void mutate();
        }}
      >
        <DialogTrigger asChild>
          <button
            type="button"
            aria-label={`查看观测数据：${meta.label}`}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 text-left transition-colors hover:bg-sky-500/5"
          >
            <Sparkline rows={rows} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 text-[13px] font-medium">
                {meta.label}
                <span className="text-[11px] font-normal text-sky-700 dark:text-sky-300">
                  {meta.columns.length
                    ? `${meta.columns.length} 通道 · CSV`
                    : "仅摘要"}
                </span>
              </span>
              <span className="block text-balance text-[11px] tabular-nums leading-5 text-muted-foreground [word-break:keep-all] sm:text-xs">
                {interval}
              </span>
            </span>
            {onRemove && (
              <span className="ml-3 hidden text-xs text-sky-700 dark:text-sky-300 sm:inline">
                {meta.columns.length ? "查看数据" : "查看摘要"}
              </span>
            )}
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        </DialogTrigger>
        <DialogContent className="min-w-0 grid-cols-1 gap-3 p-4 sm:max-w-2xl sm:p-5">
          <div className="pr-6">
            <DialogTitle className="text-base">{meta.label}</DialogTitle>
            <DialogDescription className="mt-1 text-xs tabular-nums">
              {interval}
            </DialogDescription>
          </div>
          {visual && (
            <div className="min-h-max overflow-hidden rounded-xl border border-border">
              <GenuiFence
                raw={visual}
                embedded
              />
            </div>
          )}
          {isLoading && (
            <p
              role="status"
              className="text-sm"
            >
              正在读取观测附件…
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="text-sm"
            >
              {error.message}，仅显示原摘要。
              <button
                type="button"
                className="underline"
                onClick={() => void mutate()}
              >
                重试
              </button>
            </p>
          )}
          {!visual && !isLoading && (
            <p className="whitespace-pre-wrap text-sm">
              {meta.summary || "暂无有效读数"}
            </p>
          )}
          {meta.notes.length > 0 && (
            <div className="wrap-anywhere whitespace-pre-wrap border-l-2 border-sky-500/50 pl-3 text-sm">
              {meta.notes.join("\n")}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {rows
                ? `${rows.length} 个采样时刻 · ${
                    file ? "会话附件" : "发送时附上 CSV"
                  }`
                : "观测摘要"}
            </span>
            {source && (
              <a
                href={source}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                原始数据源 <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
          {onQuestion && rows && (
            <div className="grid grid-cols-3 gap-2 border-t border-border pt-3 text-xs sm:flex sm:items-center">
              <span className="col-span-3 mr-auto text-muted-foreground">
                填入提问草稿
              </span>
              {Object.entries(solarQuestions).map(([label, text]) => (
                <button
                  type="button"
                  key={label}
                  className="rounded-full bg-sky-500/10 px-1 py-2 text-sky-800 hover:bg-sky-500/20 dark:text-sky-200 sm:px-4"
                  onClick={() => {
                    setOpen(false);
                    onQuestion(text, solar);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {onRemove && (
        <button
          type="button"
          className="mr-1 rounded-full p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="移除观测引用"
          onClick={onRemove}
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
