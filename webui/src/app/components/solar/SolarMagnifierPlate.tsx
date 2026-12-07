"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCw, Sun } from "@/components/kubai-icons";
import type { SolarImageMapPoint } from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

const FULL_DISK_REF = 681;

export function SolarMagnifierPlate({
  src,
  placeholderSrc,
  alt,
  zoomOn,
  zoomAmount,
  onZoomAmountChange,
  onImageReady,
  hotspots,
  showHotspots,
  onClickHotspot,
  emptyTitle = "当日暂无该波段观测图像",
  emptySub,
}: {
  src: string | null;
  placeholderSrc?: string | null;
  alt: string;
  zoomOn: boolean;
  zoomAmount: number;
  onZoomAmountChange?: (next: number) => void;
  onImageReady?: () => void;
  hotspots?: SolarImageMapPoint[];
  showHotspots?: boolean;
  onClickHotspot?: (region: string) => void;
  emptyTitle?: string;
  emptySub?: string;
}) {
  const plateRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState(0);
  const [cursor, setCursor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const effectiveSrc = src
    ? retrySeed > 0
      ? `${src}${src.includes("?") ? "&" : "?"}retry=${retrySeed}`
      : src
    : null;
  const hasImage = Boolean(effectiveSrc) && failedSrc !== effectiveSrc;
  const isLoadingImage = Boolean(effectiveSrc) && hasImage && loadedSrc !== effectiveSrc;
  const lensSize = 232;

  // Handle cached browser images that are already complete on mount/src change.
  useEffect(() => {
    const node = imgRef.current;
    if (effectiveSrc && node && node.complete && node.naturalWidth > 0) {
      setLoadedSrc(effectiveSrc);
      onImageReady?.();
    }
  }, [effectiveSrc, onImageReady]);

  const handleMouseMove = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!zoomOn || !plateRef.current) return;
    const rect = plateRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
    setCursor({ x, y, width: rect.width, height: rect.height });
  };

  const handleWheel = (ev: React.WheelEvent<HTMLDivElement>) => {
    if (!zoomOn || !onZoomAmountChange) return;
    ev.preventDefault();
    const delta = ev.deltaY < 0 ? 0.5 : -0.5;
    const next = Math.max(1.5, Math.min(10, Number((zoomAmount + delta).toFixed(1))));
    onZoomAmountChange(next);
  };

  const lensGeometry = (() => {
    if (!zoomOn || !cursor || !hasImage) return null;
    const ox = 0.12 + 0.76 * (cursor.x / cursor.width);
    const oy = 0.12 + 0.76 * (cursor.y / cursor.height);
    const left = cursor.x - lensSize * ox;
    const top = cursor.y - lensSize * oy;
    const imgW = cursor.width * zoomAmount;
    const imgH = cursor.height * zoomAmount;
    const imgLeft = lensSize * ox - 2 - cursor.x * zoomAmount;
    const imgTop = lensSize * oy - 2 - cursor.y * zoomAmount;
    return { left, top, imgW, imgH, imgLeft, imgTop };
  })();

  return (
    <div className="sm-plate-bezel mx-auto w-full max-w-[681px]">
      <div
        ref={plateRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setCursor(null)}
        onWheel={handleWheel}
        className={cn(
          "sm-plate rounded-[9px] select-none",
          zoomOn && hasImage && "cursor-crosshair"
        )}
      >
        {hasImage && effectiveSrc ? (
          <>
            {isLoadingImage && placeholderSrc && (
              <img
                src={placeholderSrc}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full scale-[1.01] object-contain opacity-85 blur-[1.5px]"
              />
            )}
            <img
              ref={imgRef}
              src={effectiveSrc}
              alt={alt}
              draggable={false}
              decoding="async"
              fetchPriority="high"
              onLoad={() => {
                setLoadedSrc(effectiveSrc);
                onImageReady?.();
              }}
              onError={() => {
                setFailedSrc(effectiveSrc);
                onImageReady?.();
              }}
              className={cn(
                "relative z-[1] h-full w-full object-contain transition-opacity duration-200",
                isLoadingImage ? "opacity-0" : "opacity-100"
              )}
            />
            {isLoadingImage &&
              (placeholderSrc ? (
                <div className="pointer-events-none absolute bottom-3 left-3 z-[3] inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/75 px-2.5 py-1 text-[11px] font-medium text-slate-100 backdrop-blur-sm">
                  <RotateCw className="size-3 animate-spin text-sky-400" aria-hidden="true" />
                  <span>高清原图加载中…</span>
                </div>
              ) : (
                <div className="sm-plate-shimmer pointer-events-none absolute inset-0 z-[2] flex flex-col items-center justify-center gap-2 text-slate-300">
                  <RotateCw className="size-6 animate-spin text-sky-400" aria-hidden="true" />
                  <span className="text-xs font-medium">正在加载高清太阳观测图像…</span>
                </div>
              ))}
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-slate-400">
            <Sun className="size-9 opacity-35" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-200">
              {src && failedSrc === effectiveSrc ? "图像加载失败（上游响应超时）" : emptyTitle}
            </p>
            {src && failedSrc === effectiveSrc ? (
              <button
                type="button"
                onClick={() => {
                  setFailedSrc(null);
                  setRetrySeed((n) => n + 1);
                }}
                className="sm-key mt-1 text-xs"
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                重新加载图像
              </button>
            ) : (
              emptySub && <p className="text-xs text-slate-400">{emptySub}</p>
            )}
          </div>
        )}

        {hasImage && !zoomOn && showHotspots && hotspots && hotspots.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-[4]">
            {hotspots.map(([cx, cy, regionRaw], idx) => {
              const regionNum = String(regionRaw).replace(/\D+/g, "");
              if (!regionNum) return null;
              const leftPct = (cx / FULL_DISK_REF) * 100;
              const topPct = (cy / FULL_DISK_REF) * 100;
              const sizePct = (64 / FULL_DISK_REF) * 100;
              return (
                <button
                  key={`${regionNum}-${idx}`}
                  type="button"
                  onClick={() => onClickHotspot?.(regionNum)}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    width: `${sizePct}%`,
                    height: `${sizePct}%`,
                  }}
                  aria-label={`查看 NOAA 活动区 ${regionNum}`}
                  title={`点击查看 NOAA ${regionNum} 特写`}
                  className="sm-hotspot pointer-events-auto"
                >
                  <span className="sm-hotspot-tag">{regionNum}</span>
                </button>
              );
            })}
          </div>
        )}

        {lensGeometry && effectiveSrc && !isLoadingImage && (
          <div
            className="sm-magnifier-lens"
            style={{
              width: `${lensSize}px`,
              height: `${lensSize}px`,
              left: `${lensGeometry.left}px`,
              top: `${lensGeometry.top}px`,
            }}
          >
            <img
              src={effectiveSrc}
              alt=""
              draggable={false}
              style={{
                position: "absolute",
                width: `${lensGeometry.imgW}px`,
                height: `${lensGeometry.imgH}px`,
                left: `${lensGeometry.imgLeft}px`,
                top: `${lensGeometry.imgTop}px`,
                maxWidth: "none",
              }}
            />
            <span
              aria-hidden="true"
              className="absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
            >
              {zoomAmount.toFixed(1)}×
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
