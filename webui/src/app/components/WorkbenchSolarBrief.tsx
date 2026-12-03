"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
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
    const height = 48;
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

  const labelTop = (y: number) => `${((y / geometry.height) * 100).toFixed(1)}%`;

  return (
    <div className="workbench-sparkline-frame">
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
      <span aria-hidden="true" className="workbench-sparkline-ref is-m font-mono" style={{ top: labelTop(geometry.mY) }}>M1</span>
      <span aria-hidden="true" className="workbench-sparkline-ref is-c font-mono" style={{ top: labelTop(geometry.cY) }}>C1</span>
    </div>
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
  const peak = xray?.max_24h.class;
  const latestXrayTime = useMemo(() => {
    const valid = xray?.points.filter((p): p is [number, number] => p[1] != null && p[1] > 0);
    if (!valid || valid.length === 0) return null;
    const date = new Date(valid[valid.length - 1][0]);
    if (Number.isNaN(date.getTime())) return null;
    return `${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(date)} UTC`;
  }, [xray]);

  const metrics = [
    { label: "当前 X 射线", value: xrayClass ?? "—", tone: flareTone(xrayClass) },
    { label: "24h 峰值", value: peak ?? "—", tone: flareTone(peak) },
    { label: "可见活动区", value: regions ? String(visible.length) : "—", unit: regions ? "个" : undefined },
    { label: "≥10 MeV 质子", value: protonFlux == null ? "—" : Number(protonFlux.toPrecision(3)).toString(), unit: protonFlux == null ? undefined : "pfu" },
  ];

  return (
    <section className="workbench-observatory" aria-labelledby="workbench-solar-title">
      <div className="workbench-obs-stage">
        <div className="workbench-obs-head">
          <h3 id="workbench-solar-title" className="workbench-obs-title">
            <span className="workbench-live-dot" aria-hidden="true" data-live={xray ? "on" : backendReady ? "sync" : "off"} />
            今日太阳
          </h3>
          {availableChannels.length > 1 && (
            <div className="workbench-obs-channels" role="group" aria-label="切换全日面波段">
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
        </div>

        <div className="workbench-obs-plate">
          {channel && imageMeta ? (
            <Image src={liveImageUrl(channel, imageMeta)} alt={`${imageMeta.label}太阳全日面观测`} fill unoptimized className="object-contain" />
          ) : (
            <span role="status" className="workbench-obs-plate-status">
              {isLoading ? "正在加载全日面图像…" : "暂无全日面图像"}
            </span>
          )}
        </div>

        <div className="workbench-obs-stagefoot font-mono">
          <span>{imageMeta ? imageMeta.label : "SDO · 全日面"}</span>
          <span>{imageMeta ? imageTime : ""}</span>
        </div>
      </div>

      <div className="workbench-obs-info">
        <div className="workbench-obs-info-head">
          <span className="font-mono">{xray ? "GOES · SDO 遥测简报" : backendReady ? "遥测同步中" : "遥测离线"}</span>
          <Link href="/?view=solar" className="workbench-action" onNavigate={event => {
            event.preventDefault();
            onView("solar");
          }}>
            查看完整监测 <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        <dl className="workbench-obs-metrics">
          {metrics.map(({ label, value, unit, tone }) => (
            <div key={label} className="workbench-obs-metric">
              <dt>{label}</dt>
              <dd className={cn("font-mono", tone ?? "text-foreground")}>
                {value}
                {unit && <span className="workbench-obs-unit">{unit}</span>}
              </dd>
            </div>
          ))}
        </dl>

        {xray && xray.points.length > 1 && (
          <div className="workbench-obs-chart">
            <div className="workbench-obs-chart-head">
              <span>GOES X 射线通量（24h）</span>
              {latestXrayTime && <span className="font-mono">{latestXrayTime}</span>}
            </div>
            <XraySparkline points={xray.points} accent={accentColor} />
          </div>
        )}

        {visible.length > 0 && (
          <div className="workbench-obs-regions" aria-label="日面可见活动区">
            {visible.slice(0, 4).map(region => {
              const mag = magneticLabel(region.mag_class);
              return (
                <span key={region.number} className="workbench-region-chip">
                  <strong className="font-mono">AR {region.number}</strong>
                  {region.location && <span className="font-mono">{region.location}</span>}
                  {mag && <em className="font-mono not-italic">{mag}</em>}
                </span>
              );
            })}
            {visible.length > 4 && (
              <span className="workbench-region-chip workbench-region-more font-mono">+{visible.length - 4}</span>
            )}
          </div>
        )}

        <div className="workbench-obs-foot">
          {(xray || regions || protons) ? (
            <>
              <span>数据来源 NASA/SDO · NOAA SWPC</span>
              <span className="workbench-obs-foot-links">
                {xray && <SolarSourceLink href={xray.source_url}>GOES X 射线</SolarSourceLink>}
                {regions && <SolarSourceLink href={regions.source_url}>活动区报告</SolarSourceLink>}
                {protons && <SolarSourceLink href={protons.source_url}>GOES 质子</SolarSourceLink>}
              </span>
            </>
          ) : (
            <span>数据来源 NASA/SDO · NOAA SWPC</span>
          )}
        </div>
      </div>
    </section>
  );
}
