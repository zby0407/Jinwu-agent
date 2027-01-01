"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, Layers, PencilLine, Star, ZoomIn } from "@/components/kubai-icons";
import { SolarMagnifierPlate } from "@/app/components/solar/SolarMagnifierPlate";
import {
  REGION_TYPES,
  assetUrl,
  findRegionKey,
  haleBadgeTone,
  instrumentMeta,
  prefetchSolarImage,
  typeKey,
  type SolarMonitorManifest,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export function SolarRegionViewer({
  date,
  manifest,
  region,
  type,
  probMode,
  zoomOn,
  isBookmarked = false,
  annotationCount = 0,
  getBookmark,
  onToggleZoom,
  onChangeType,
  onToggleProbMode,
  onBackToRegionGrid,
  onBackToFullDisk,
  onToggleBookmark,
  onOpenAnnotation,
}: {
  date: string;
  manifest: SolarMonitorManifest;
  region: string;
  type: string;
  probMode: boolean;
  zoomOn: boolean;
  isBookmarked?: boolean;
  annotationCount?: number;
  getBookmark?: (effectiveType: string, probability: boolean) => { bookmarked: boolean; annotationCount: number } | undefined;
  onToggleZoom: () => void;
  onChangeType: (nextType: string) => void;
  onToggleProbMode: (prob: boolean) => void;
  onBackToRegionGrid: () => void;
  onBackToFullDisk: () => void;
  onToggleBookmark?: (effectiveType: string, probability: boolean) => void;
  onOpenAnnotation?: (effectiveType: string, probability: boolean) => void;
}) {
  const [zoomAmount, setZoomAmount] = useState(3.0);
  const [stripReady, setStripReady] = useState(false);

  const regionKey = findRegionKey(manifest.regions, region);
  const assets = regionKey ? manifest.regions[regionKey] : undefined;
  const titleKey = findRegionKey(manifest.ar_titles, region);
  const rawTitle = titleKey && manifest.ar_titles ? manifest.ar_titles[titleKey] : null;
  const summaryRow = manifest.ar_summary?.find(
    (r) => r.number === region || r.number === regionKey
  );
  const forecastRow = Array.isArray(manifest.forecast)
    ? manifest.forecast.find((f) => f.region === region || f.region === regionKey)
    : undefined;

  const hasProbCutout = Boolean(assets?.ap && Object.keys(assets.ap).length > 0);
  const activeProb = probMode && hasProbCutout;
  const cutoutMap = useMemo(() => (activeProb ? assets?.ap : assets?.ar) ?? {}, [activeProb, assets]);
  const thumbMap = (activeProb ? assets?.ap_small : assets?.ar_small) ?? {};

  const availableTypes = useMemo(() => {
    const ordered = REGION_TYPES.filter((t) => Boolean(cutoutMap[typeKey(t)]));
    const extras = Object.keys(cutoutMap).filter(
      (k) => !ordered.some((t) => typeKey(t) === k)
    );
    return [...ordered, ...extras];
  }, [cutoutMap]);

  const effectiveType = useMemo(() => {
    if (type && cutoutMap[typeKey(type)]) return type;
    if (cutoutMap.shmi_maglc) return "shmi_maglc";
    return availableTypes[0] ?? type ?? "shmi_maglc";
  }, [availableTypes, cutoutMap, type]);

  const key = typeKey(effectiveType);
  const file = cutoutMap[key];
  const inst = key.slice(0, 4);
  const src = file ? assetUrl(date, "pngs", inst, file) : null;
  const placeholderFile = thumbMap[key];
  const placeholderSrc =
    placeholderFile && placeholderFile !== file
      ? assetUrl(date, "pngs", inst, placeholderFile)
      : null;
  const downloadHref = file ? assetUrl(date, "pngs", inst, file, true) : null;
  const meta = instrumentMeta(effectiveType);
  const resolvedBm = getBookmark?.(effectiveType, activeProb);
  const activeBookmarked = resolvedBm?.bookmarked ?? isBookmarked;
  const activeAnnotationCount = resolvedBm?.annotationCount ?? annotationCount;

  // Give the primary 604px cutout exclusive network priority before loading the 15+ strip thumbnails.
  useEffect(() => {
    setStripReady(false);
    const timer = window.setTimeout(() => setStripReady(true), 1200);
    return () => window.clearTimeout(timer);
  }, [date, region, activeProb]);

  const handleMainReady = useCallback(() => {
    setStripReady(true);
  }, []);

  return (
    <section className="sm-chassis sm-stage" aria-label={`NOAA ${region} 活动区特写检视`}>
      <div className="sm-stage-head">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button type="button" onClick={onBackToRegionGrid} className="sm-key text-xs">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            活动区六宫格
          </button>
          <button type="button" onClick={onBackToFullDisk} className="sm-key text-xs">
            <Layers className="size-3.5" aria-hidden="true" />
            全日面
          </button>
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
              <span
                className="sm-hale-dot"
                data-tone={haleBadgeTone(summaryRow?.hale[0] || summaryRow?.hale[1])}
                aria-hidden="true"
              />
              <span className="font-mono">NOAA {regionKey ?? region}</span>
              <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                {meta.labelZh}
              </span>
            </h3>
            {rawTitle && (
              <p className="truncate font-mono text-[11px] text-muted-foreground">{rawTitle}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasProbCutout && (
            <div className="sm-well sm-segmented" role="group" aria-label="活动区切图类型">
              <button
                type="button"
                aria-selected={!activeProb}
                onClick={() => onToggleProbMode(false)}
                className="sm-segmented-btn px-2.5 text-[11.5px]"
              >
                多波段观测
              </button>
              <button
                type="button"
                aria-selected={activeProb}
                onClick={() => onToggleProbMode(true)}
                className="sm-segmented-btn px-2.5 text-[11.5px]"
              >
                概率磁图
              </button>
            </div>
          )}

          <button
            type="button"
            aria-pressed={zoomOn}
            onClick={onToggleZoom}
            disabled={!src}
            className="sm-key text-xs"
          >
            <ZoomIn className="size-3.5" aria-hidden="true" />
            <span>{zoomOn ? `放大镜 ${zoomAmount.toFixed(1)}×` : "放大镜"}</span>
          </button>

          {downloadHref && (
            <a href={downloadHref} download={file} className="sm-key sm-key-primary text-xs">
              <Download className="size-3.5" aria-hidden="true" />
              <span>下载 PNG</span>
            </a>
          )}

          {onToggleBookmark && (
            <button
              type="button"
              onClick={() => onToggleBookmark(effectiveType, activeProb)}
              aria-pressed={activeBookmarked}
              data-active={activeBookmarked ? "true" : undefined}
              className={cn(
                "sm-key text-xs",
                activeBookmarked && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              )}
              title={activeBookmarked ? `取消收藏活动区 NOAA ${region}` : `收藏活动区 NOAA ${region}`}
            >
              <Star
                className={cn("size-3.5", activeBookmarked && "fill-amber-400 text-amber-500")}
                aria-hidden="true"
              />
              <span>{activeBookmarked ? "已收藏" : "收藏活动区"}</span>
            </button>
          )}

          {onOpenAnnotation && (
            <button
              type="button"
              onClick={() => onOpenAnnotation(effectiveType, activeProb)}
              className="sm-key text-xs"
              title={`批注活动区 NOAA ${region}`}
            >
              <PencilLine className="size-3.5" aria-hidden="true" />
              <span>批注</span>
              {activeAnnotationCount > 0 && (
                <span className="sm-dock-count">{activeAnnotationCount}</span>
              )}
            </button>
          )}
        </div>
      </div>

      {summaryRow && (
        <dl className="sm-kpi-grid mb-4">
          <div className="sm-well sm-kpi-card">
            <dt className="text-[11px] text-muted-foreground">最新日面坐标</dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground">
              {summaryRow.pos[0]}{" "}
              <span className="text-xs font-normal text-muted-foreground">{summaryRow.pos[1]}</span>
            </dd>
          </div>
          <div className="sm-well sm-kpi-card">
            <dt className="text-[11px] text-muted-foreground">Hale / McIntosh（今/昨）</dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground">
              {summaryRow.hale[0] || "—"}
              <span className="text-xs font-normal text-muted-foreground">
                /{summaryRow.hale[1] || "—"}
              </span>
              {" · "}
              {summaryRow.mcintosh[0] || "—"}
              <span className="text-xs font-normal text-muted-foreground">
                /{summaryRow.mcintosh[1] || "—"}
              </span>
            </dd>
          </div>
          <div className="sm-well sm-kpi-card">
            <dt className="text-[11px] text-muted-foreground">面积 [μHem] / 黑子数</dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground">
              {summaryRow.area[0] || "—"}
              <span className="text-xs font-normal text-muted-foreground">
                /{summaryRow.area[1] || "—"}
              </span>
              {" · "}
              {summaryRow.nspots[0] || "—"}
              <span className="text-xs font-normal text-muted-foreground">
                /{summaryRow.nspots[1] || "—"}
              </span>
            </dd>
          </div>
          <div className="sm-well sm-kpi-card">
            <dt className="text-[11px] text-muted-foreground">24h 耀斑概率 (NOAA C/M/X)</dt>
            <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground">
              {forecastRow
                ? `${forecastRow.c?.[2] ?? forecastRow.c?.[1] ?? "—"}% / ${forecastRow.m?.[2] ?? forecastRow.m?.[1] ?? "—"}% / ${forecastRow.x?.[2] ?? forecastRow.x?.[1] ?? "—"}%`
                : "当日无预报"}
            </dd>
          </div>
        </dl>
      )}

      <SolarMagnifierPlate
        src={src}
        placeholderSrc={placeholderSrc}
        onImageReady={handleMainReady}
        alt={`NOAA ${region} ${meta.labelZh} 活动区特写`}
        zoomOn={zoomOn}
        zoomAmount={zoomAmount}
        onZoomAmountChange={setZoomAmount}
        emptyTitle={`当日未找到 NOAA ${region} 的 ${meta.shortZh} 活动区切图`}
        emptySub="可通过顶部日期步进跟踪该活动区在日面其他日期的演化过程，或在下方切换可用波段。"
      />

      {availableTypes.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              可用观测波段切图（{availableTypes.length} 个通道）
            </span>
            <span>点击缩略图切换同日不同大气高度观测</span>
          </div>
          <div className="sm-thumb-strip">
            {availableTypes.map((t) => {
              const tk = typeKey(t);
              const thumbFile = thumbMap[tk] ?? cutoutMap[tk];
              const fullFile = cutoutMap[tk];
              const tSrc = thumbFile ? assetUrl(date, "pngs", tk.slice(0, 4), thumbFile) : null;
              const m = instrumentMeta(t);
              const isCurrent = tk === key;
              return (
                <button
                  key={t}
                  type="button"
                  data-active={isCurrent ? "true" : undefined}
                  onClick={() => onChangeType(t)}
                  onMouseEnter={() => {
                    if (fullFile) {
                      prefetchSolarImage(assetUrl(date, "pngs", tk.slice(0, 4), fullFile));
                    }
                  }}
                  title={`${m.labelZh}（${m.layer}）`}
                  className="sm-thumb-btn"
                >
                  <div className="aspect-square w-full overflow-hidden rounded bg-[#080c14]">
                    {stripReady && tSrc ? (
                      <img
                        src={tSrc}
                        alt={m.shortZh}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="sm-plate-shimmer h-full w-full" aria-hidden="true" />
                    )}
                  </div>
                  <span className="w-full truncate text-center font-mono text-[10px] font-medium text-foreground">
                    {m.shortZh}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
