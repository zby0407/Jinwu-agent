"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import useSWR from "swr";
import { SolarSourceLink } from "@/app/components/SolarSourceLink";
import {
  fetchSolarLive,
  flareColor,
  flareTone,
  liveImageUrl,
  magneticLabel,
  solarLiveKey,
  solarLiveOptions,
  type LiveImageKey,
  type LivePoint,
} from "@/lib/solarLive";
import { observationTime } from "@/lib/todaySun";
import { cn } from "@/lib/utils";

const diskChannels = [
  { key: "hmi", short: "HMI" },
  { key: "aia193", short: "193 Å" },
  { key: "aia131", short: "131 Å" },
] as const;

function XraySparkline({
  points,
  accent,
}: {
  points: LivePoint[];
  accent: string;
}) {
  const geometry = useMemo(() => {
    const valid = points.filter((p): p is [number, number] => p[1] != null && p[1] > 0);
    if (valid.length < 2) return null;
    const width = 260;
    const height = 40;
    const minLog = -8; // A1
    const maxLog = -3.5; // ~X3
    const t0 = valid[0][0];
    const span = Math.max(1, valid[valid.length - 1][0] - t0);
    const step = Math.max(1, Math.floor(valid.length / 96));
    const sampled = valid.filter((_, idx) => idx % step === 0 || idx === valid.length - 1);
    const coords = sampled.map(([t, flux]) => {
      const x = ((t - t0) / span) * width;
      const logV = Math.max(minLog, Math.min(maxLog, Math.log10(flux)));
      const y = height - 4 - ((logV - minLog) / (maxLog - minLog)) * (height - 8);
      return [Number(x.toFixed(1)), Number(y.toFixed(1))] as const;
    });
    const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
    const area = `${line} L${coords[coords.length - 1][0]},${height} L${coords[0][0]},${height} Z`;
    const refY = (exp: number) =>
      Number((height - 4 - ((exp - minLog) / (maxLog - minLog)) * (height - 8)).toFixed(1));
    return {
      width,
      height,
      line,
      area,
      last: coords[coords.length - 1],
      cY: refY(-6),
      mY: refY(-5),
    };
  }, [points]);

  if (!geometry) return null;

  return (
    <svg
      viewBox={`0 0 ${geometry.width} ${geometry.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="workbench-sparkline-svg"
    >
      <defs>
        <linearGradient id="wb-xray-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.22" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <line
        x1="0"
        x2={geometry.width}
        y1={geometry.mY}
        y2={geometry.mY}
        stroke="rgba(220,38,38,0.2)"
        strokeDasharray="2 3"
        strokeWidth="1"
      />
      <line
        x1="0"
        x2={geometry.width}
        y1={geometry.cY}
        y2={geometry.cY}
        stroke="rgba(234,88,12,0.22)"
        strokeDasharray="2 3"
        strokeWidth="1"
      />
      <path d={geometry.area} fill="url(#wb-xray-fill)" />
      <path d={geometry.line} fill="none" stroke={accent} strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={geometry.last[0]} cy={geometry.last[1]} r="2.4" fill={accent} />
    </svg>
  );
}

export function WorkbenchSolarBrief({ backendReady, onView }: {
  backendReady: boolean;
  onView: (view: string) => void;
}) {
  const { data, isLoading } = useSWR(backendReady ? solarLiveKey : null, fetchSolarLive, solarLiveOptions);
  const [selectedChannel, setSelectedChannel] = useState<LiveImageKey | null>(null);
  const regions = data?.regions.status === "ok" ? data.regions : null;
  const visible = regions?.rows.filter(region => region.disk.visible) ?? [];
  const examples = visible.slice(0, 3).map(region => `AR ${region.number}`).join("、");
  const xray = data?.xray.status === "ok" ? data.xray : null;
  const protons = data?.protons.status === "ok" ? data.protons : null;
  const availableChannels = diskChannels.filter(item => data?.images[item.key]?.status === "ok");
  const defaultChannel = availableChannels[0]?.key;
  const channel =
    selectedChannel && data?.images[selectedChannel]?.status === "ok"
      ? selectedChannel
      : defaultChannel;
  const image = channel ? data?.images[channel] : undefined;
  const imageMeta = image?.status === "ok" ? image : null;
  const imageTime = imageMeta?.observed_at ? `${observationTime(imageMeta.observed_at, "UTC")} UTC` : "观测时间待公布";
  const protonFlux = protons?.latest_gte10;
  const xrayClass = xray?.current.class;
  const accentColor = (xrayClass && flareColor[xrayClass[0]]) || "var(--brand)";
  const metrics = [
    { label: "可见活动区", value: regions ? String(visible.length) : "—" },
    { label: "当前 X 射线级别", value: xrayClass ?? "—", tone: flareTone(xrayClass) },
    { label: "≥10 MeV 质子通量", value: protonFlux == null ? "—" : Number(protonFlux.toPrecision(3)).toString(), unit: protonFlux == null ? undefined : "pfu" },
  ];
  const peak = xray?.max_24h.class;

  return (
    <section className="workbench-zone workbench-zone-solar" aria-labelledby="workbench-solar-title">
      <div className="workbench-panel-header">
        <div className="workbench-panel-title-group">
          <h3 id="workbench-solar-title">今日太阳</h3>
          <span className="workbench-live-tag">
            <span className="workbench-live-dot" aria-hidden="true" />
            {xray ? "NOAA · SDO 实时" : backendReady ? "监测同步中" : "离线"}
          </span>
        </div>
        <Link href="/?view=solar" className="workbench-action" onNavigate={event => {
          event.preventDefault();
          onView("solar");
        }}>
          查看完整监测 <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      <div className="workbench-solar-layout">
        <figure className="workbench-solar-figure min-w-0">
          <div className="workbench-solar-plate">
            {channel && imageMeta ? (
              <>
                <Image src={liveImageUrl(channel, imageMeta)} alt={`${imageMeta.label}太阳全日面观测`} fill unoptimized className="object-contain px-1.5 pb-6 pt-7" />
                {availableChannels.length > 1 && (
                  <div className="workbench-solar-channels" role="group" aria-label="切换全日面波段">
                    {availableChannels.map(item => (
                      <button
                        key={item.key}
                        type="button"
                        data-active={channel === item.key}
                        onClick={() => setSelectedChannel(item.key)}
                      >
                        {item.short}
                      </button>
                    ))}
                  </div>
                )}
                <span aria-hidden="true" className="workbench-solar-stamp">
                  <span>{imageMeta.label}</span>
                  <span>{imageTime}</span>
                </span>
              </>
            ) : <span role="status" className="px-3 text-center text-xs text-slate-400">{isLoading ? "正在加载全日面图像…" : "暂无全日面图像"}</span>}
          </div>
          {imageMeta && (
            <figcaption className="workbench-source">
              图像 <SolarSourceLink href={imageMeta.source_url}>{imageMeta.credit}</SolarSourceLink>
              <span className="sr-only"> · {imageMeta.label} · {imageTime}</span>
            </figcaption>
          )}
        </figure>

        <div className="workbench-solar-telemetry min-w-0">
          <dl className="workbench-solar-metrics">
            {metrics.map(({ label, value, unit, tone }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className={cn("font-mono", tone ?? "text-foreground")}>{value}{unit && <span>{unit}</span>}</dd>
              </div>
            ))}
          </dl>

          {xray && xray.points.length > 1 && (
            <div className="workbench-sparkline">
              <div className="workbench-sparkline-head">
                <span>GOES X 射线通量（24h）</span>
                {peak && <strong className={cn("font-mono", flareTone(peak))}>峰值 {peak}</strong>}
              </div>
              <XraySparkline points={xray.points} accent={accentColor} />
            </div>
          )}

          {visible.length > 0 && (
            <div className="workbench-region-strip" aria-label="日面可见活动区">
              {visible.slice(0, 4).map(region => {
                const mag = magneticLabel(region.mag_class);
                return (
                  <span key={region.number} className="workbench-region-chip">
                    <strong className="font-mono">AR {region.number}</strong>
                    {region.location && <span>{region.location}</span>}
                    {mag && <em className="font-mono not-italic">{mag}</em>}
                  </span>
                );
              })}
              {visible.length > 4 && (
                <span className="workbench-region-chip workbench-region-more">+{visible.length - 4}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="workbench-solar-footer">
        <ul className="workbench-solar-notes">
          <li>{peak ? `GOES 过去 24 小时 X 射线峰值为 ${peak} 级。` : "过去 24 小时 X 射线峰值暂无数据。"}</li>
          <li>{regions
            ? `NOAA ${regions.report_date} UTC 报告中，${visible.length} 个活动区位于可见日面${examples ? `（如 ${examples}）` : ""}。`
            : "NOAA 活动区报告暂无数据。"}</li>
          <li><strong>观测建议</strong>用 HMI 连续谱核对黑子位置，再对照 AIA 193 Å 查看周围日冕结构。</li>
        </ul>
        {(xray || regions || protons) && (
          <div className="workbench-source workbench-source-bar">
            <span>数据来源</span>
            {xray && <SolarSourceLink href={xray.source_url}>NOAA SWPC · GOES X 射线</SolarSourceLink>}
            {regions && <SolarSourceLink href={regions.source_url}>NOAA SWPC · 活动区报告</SolarSourceLink>}
            {protons && <SolarSourceLink href={protons.source_url}>NOAA SWPC · GOES 质子</SolarSourceLink>}
          </div>
        )}
      </div>
    </section>
  );
}

