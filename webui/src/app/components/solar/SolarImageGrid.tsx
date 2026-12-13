"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Maximize, PencilLine, Star, Sun } from "@/components/kubai-icons";
import {
  SOHO_HOTSHOTS_URL,
  assetUrl,
  availableTabsForDate,
  emptyPanelsForDate,
  findRegionKey,
  formatCaptionTime,
  haleBadgeTone,
  instrumentMeta,
  panelImageSrc,
  prefetchSolarImage,
  typeKey,
  type SolarMonitorManifest,
  type SolarPanelItem,
  type SolarTimeZone,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

function SolarPlateTile({
  date,
  manifest,
  panel,
  zone,
  region,
  highPriority,
  bookmarked = false,
  annotationCount = 0,
  onOpen,
  onToggleBookmark,
  onOpenAnnotation,
}: {
  date: string;
  manifest: SolarMonitorManifest;
  panel: SolarPanelItem;
  zone: SolarTimeZone;
  region: string | null;
  highPriority: boolean;
  bookmarked?: boolean;
  annotationCount?: number;
  onOpen: () => void;
  onToggleBookmark?: () => void;
  onOpenAnnotation?: () => void;
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const meta = instrumentMeta(panel.type);
  const src = panelImageSrc(date, manifest, panel, { region });
  const timeText = formatCaptionTime(panel.caption, zone);
  const isBakeOrKeyhole = panel.state === "bake" || panel.state === "keyh";
  const clickable = panel.state === "img" && Boolean(src);

  useEffect(() => {
    const node = imgRef.current;
    if (src && node && node.complete && node.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, [src]);

  useEffect(
    () => () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    },
    []
  );

  const scheduleFullResPrefetch = () => {
    if (!clickable || region) return;
    const key = typeKey(panel.type);
    const fdFile = manifest.fd[key];
    if (!fdFile) return;
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      prefetchSolarImage(assetUrl(date, "pngs", key.slice(0, 4), fdFile));
    }, 150);
  };

  const cancelPrefetch = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const content = (
    <>
      <div className="sm-plate">
        {clickable && src && !imgFailed ? (
          <>
            {!imgLoaded && <div className="sm-plate-shimmer absolute inset-0" aria-hidden="true" />}
            <img
              ref={imgRef}
              src={src}
              alt={`${meta.labelZh} ${region ? `NOAA ${region}` : "全日面"}`}
              loading="eager"
              decoding="async"
              fetchPriority={highPriority ? "high" : "auto"}
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgFailed(true)}
              className={cn(
                "h-full w-full object-contain transition-[transform,opacity] duration-300 group-hover:scale-[1.025]",
                imgLoaded ? "opacity-100" : "opacity-0"
              )}
            />
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-slate-400">
            <Sun className="size-6 opacity-35" aria-hidden="true" />
            <span className="text-xs font-medium text-slate-300">
              {isBakeOrKeyhole ? meta.labelZh : "当日暂无观测图像"}
            </span>
            <span className="font-mono text-[10.5px] text-slate-500">
              {isBakeOrKeyhole ? "查看 SOHO 仪器状态说明" : meta.en}
            </span>
          </div>
        )}
        <span className="pointer-events-none absolute left-2 top-2 rounded-md border border-white/15 bg-black/65 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white backdrop-blur-sm">
          {meta.shortZh}
        </span>
        {meta.temp && (
          <span className="pointer-events-none absolute right-2 top-2 rounded-md border border-white/10 bg-black/55 px-1.5 py-0.5 font-mono text-[10px] text-slate-200 backdrop-blur-sm">
            {meta.temp}
          </span>
        )}
        {clickable && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2 right-2 flex size-6 items-center justify-center rounded-md border border-white/15 bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
          >
            <Maximize className="size-3.5" />
          </span>
        )}
      </div>
      <div className="sm-tile-foot">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs font-semibold text-foreground">{meta.labelZh}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="truncate">{meta.layer}</span>
          <span className="shrink-0 font-mono tabular-nums">
            {timeText ?? (isBakeOrKeyhole ? "维护期" : "无时刻")}
          </span>
        </div>
      </div>
    </>
  );

  if (isBakeOrKeyhole) {
    return (
      <a
        href={SOHO_HOTSHOTS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="sm-tile group"
      >
        {content}
      </a>
    );
  }

  const actionTarget = meta.shortZh !== meta.labelZh ? meta.shortZh : panel.type;

  return (
    <div className="sm-tile group">
      <button
        type="button"
        disabled={!clickable}
        onClick={onOpen}
        onMouseEnter={scheduleFullResPrefetch}
        onMouseLeave={cancelPrefetch}
        onFocus={scheduleFullResPrefetch}
        className="flex flex-1 flex-col text-left disabled:cursor-default disabled:opacity-85"
        title={clickable ? `点击检视 ${meta.labelZh} 高清视图` : panel.caption}
      >
        {content}
      </button>
      {clickable && (onToggleBookmark || onOpenAnnotation) && (
        <div className="flex items-center justify-end gap-1.5 border-t border-border/50 px-2.5 py-1.5">
          {onToggleBookmark && (
            <button
              type="button"
              onClick={onToggleBookmark}
              aria-pressed={bookmarked}
              aria-label={bookmarked ? `取消收藏 ${actionTarget}` : `收藏 ${actionTarget}`}
              data-active={bookmarked ? "true" : undefined}
              title={bookmarked ? `取消收藏 ${meta.labelZh}` : `收藏 ${meta.labelZh}`}
              className="sm-icon-action"
            >
              <Star
                className={cn("size-3", bookmarked && "fill-amber-400 text-amber-500")}
                aria-hidden="true"
              />
              <span>{bookmarked ? "已收藏" : "收藏"}</span>
            </button>
          )}
          {onOpenAnnotation && (
            <button
              type="button"
              onClick={onOpenAnnotation}
              aria-label={`批注 ${actionTarget}`}
              title={`批注与标签 ${meta.labelZh}`}
              className="sm-icon-action"
            >
              <PencilLine className="size-3" aria-hidden="true" />
              <span>批注</span>
              {annotationCount > 0 && (
                <span className="sm-dock-count px-1 text-[10px]">{annotationCount}</span>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function SolarImageGrid({
  date,
  manifest,
  activeTab,
  zone,
  region,
  getPanelBookmark,
  onTabChange,
  onOpenFullDisk,
  onOpenRegionDetail,
  onClearRegion,
  onTogglePanelBookmark,
  onOpenPanelAnnotation,
}: {
  date: string;
  manifest: SolarMonitorManifest;
  activeTab: "1" | "2" | "3" | "4";
  zone: SolarTimeZone;
  region: string | null;
  getPanelBookmark?: (panel: SolarPanelItem) => { bookmarked: boolean; annotationCount: number } | undefined;
  onTabChange: (tab: "1" | "2" | "3" | "4") => void;
  onOpenFullDisk: (type: string, tab: "1" | "2" | "3" | "4") => void;
  onOpenRegionDetail: (regionNumber: string, type: string) => void;
  onClearRegion: () => void;
  onTogglePanelBookmark?: (panel: SolarPanelItem) => void;
  onOpenPanelAnnotation?: (panel: SolarPanelItem) => void;
}) {
  const tabs = availableTabsForDate(date);
  const safeTab = tabs.some((t) => t.id === activeTab) ? activeTab : "1";

  const regionKey = region ? findRegionKey(manifest.regions, region) : null;
  const regionPanels = regionKey ? manifest.regions[regionKey]?.panels : null;
  const fallbackPanels = emptyPanelsForDate(date);
  const panelMap = region ? regionPanels ?? fallbackPanels : manifest.fd_panels ?? fallbackPanels;
  const panels = panelMap[safeTab] ?? fallbackPanels[safeTab] ?? [];

  const summaryRow = region
    ? manifest.ar_summary?.find((r) => r.number === region || r.number === regionKey)
    : null;
  const regionTitle = regionKey && manifest.ar_titles ? manifest.ar_titles[regionKey] : null;
  const firstAvailableType = panels.find((p) => p.state === "img")?.type ?? "shmi_maglc";

  return (
    <section className="sm-chassis sm-stage" aria-label="多波段太阳观测总览">
      {region && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/25 bg-sky-500/[0.06] px-3 py-2.5 dark:bg-sky-400/[0.08]">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span
              className="sm-hale-dot"
              data-tone={haleBadgeTone(summaryRow?.hale[0] || summaryRow?.hale[1])}
              aria-hidden="true"
            />
            <strong className="font-mono text-sm font-bold text-foreground">
              NOAA {region}
            </strong>
            {summaryRow && (
              <span className="font-mono text-xs text-muted-foreground">
                {summaryRow.pos[0]} {summaryRow.pos[1]} · Hale {summaryRow.hale[0] || summaryRow.hale[1] || "—"} · McIntosh {summaryRow.mcintosh[0] || summaryRow.mcintosh[1] || "—"}
              </span>
            )}
            {!summaryRow && regionTitle && (
              <span className="truncate font-mono text-xs text-muted-foreground">{regionTitle}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenRegionDetail(region, firstAvailableType)}
              className="sm-key sm-key-primary text-xs"
            >
              <Maximize className="size-3.5" aria-hidden="true" />
              高清特写与全波段切换
            </button>
            <button type="button" onClick={onClearRegion} className="sm-key text-xs">
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              返回全日面
            </button>
          </div>
        </div>
      )}

      <div className="sm-stage-head">
        <div role="tablist" aria-label="观测波段分组" className="sm-well sm-segmented flex-wrap">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={safeTab === tab.id}
              onClick={() => onTabChange(tab.id)}
              className="sm-segmented-btn"
            >
              <span>{tab.label}</span>
              <span className="hidden font-mono text-[10px] opacity-65 xl:inline">{tab.en}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            {region
              ? "点击任意活动区切图进入 604 px 放大检视"
              : "点击任意全日面图进入热区检视、放大镜与 FITS 下载"}
          </span>
        </div>
      </div>

      {!manifest.has_data && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span>SolarMonitor 在 {date} 尚未生成或未存档观测清单（可能为未来日期或维护日）。</span>
          <a
            href={`https://solarmonitor.org/index.html?date=${date}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 font-medium underline"
          >
            核对原站 <ExternalLink className="size-3" />
          </a>
        </div>
      )}

      <div className="sm-panel-grid">
        {panels.map((panel, index) => {
          const bmStatus = getPanelBookmark?.(panel);
          return (
            <SolarPlateTile
              key={`${date}-${region ?? "fd"}-${safeTab}-${panel.type}-${index}`}
              date={date}
              manifest={manifest}
              panel={panel}
              zone={zone}
              region={region}
              highPriority={index < 3}
              bookmarked={bmStatus?.bookmarked ?? false}
              annotationCount={bmStatus?.annotationCount ?? 0}
              onOpen={() => {
                if (region) {
                  onOpenRegionDetail(region, panel.type);
                } else {
                  onOpenFullDisk(panel.type, safeTab);
                }
              }}
              onToggleBookmark={onTogglePanelBookmark ? () => onTogglePanelBookmark(panel) : undefined}
              onOpenAnnotation={onOpenPanelAnnotation ? () => onOpenPanelAnnotation(panel) : undefined}
            />
          );
        })}
      </div>
    </section>
  );
}
