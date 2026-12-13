"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  Download,
  Eye,
  EyeOff,
  Layers,
  PencilLine,
  Star,
  ZoomIn,
} from "@/components/kubai-icons";
import { SolarMagnifierPlate } from "@/app/components/solar/SolarMagnifierPlate";
import {
  assetUrl,
  availableTabsForDate,
  emptyPanelsForDate,
  instrumentMeta,
  panelImageSrc,
  prefetchSolarImage,
  shiftYmd,
  thumbUrlForType,
  typeKey,
  type SolarMonitorManifest,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export function SolarFullDiskViewer({
  date,
  manifest,
  kind,
  type,
  zoomOn,
  isBookmarked = false,
  annotationCount = 0,
  getBookmark,
  onToggleZoom,
  onSelectType,
  onOpenRegion,
  onBackToGrid,
  onDateChange,
  onToggleBookmark,
  onOpenAnnotation,
}: {
  date: string;
  manifest: SolarMonitorManifest;
  kind: "fd" | "chimera";
  type: string;
  zoomOn: boolean;
  isBookmarked?: boolean;
  annotationCount?: number;
  getBookmark?: (effectiveType: string) => { bookmarked: boolean; annotationCount: number } | undefined;
  onToggleZoom: () => void;
  onSelectType: (nextType: string, tabId: "1" | "2" | "3" | "4") => void;
  onOpenRegion: (regionNumber: string, currentType: string) => void;
  onBackToGrid: () => void;
  onDateChange: (ymd: string) => void;
  onToggleBookmark?: (effectiveType: string) => void;
  onOpenAnnotation?: (effectiveType: string) => void;
}) {
  const [zoomAmount, setZoomAmount] = useState(3.5);
  const [showHotspots, setShowHotspots] = useState(true);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const effectiveType = type || (kind === "chimera" ? "saia_chimr" : "shmi_maglc");
  const resolvedBm = getBookmark?.(effectiveType);
  const activeBookmarked = resolvedBm?.bookmarked ?? isBookmarked;
  const activeAnnotationCount = resolvedBm?.annotationCount ?? annotationCount;
  const key = typeKey(effectiveType);
  const inst = key.slice(0, 4);
  const meta = instrumentMeta(effectiveType);

  const imageFile = kind === "chimera" ? manifest.ch[key] : manifest.fd[key];
  const maskFile = kind === "chimera" ? manifest.ch[`${inst}_masks`] : undefined;
  const fitsFile = kind === "fd" ? manifest.fits[key] : undefined;

  const imageSrc = imageFile ? assetUrl(date, "pngs", inst, imageFile) : null;
  const pngDownloadUrl = imageFile ? assetUrl(date, "pngs", inst, imageFile, true) : null;
  const maskDownloadUrl = maskFile ? assetUrl(date, "pngs", inst, maskFile, true) : null;
  const fitsDownloadUrl = fitsFile ? assetUrl(date, "fits", inst, fitsFile, true) : null;

  const hotspots = manifest.imagemaps[key] ?? [];
  const tabs = availableTabsForDate(date);
  const panels = manifest.fd_panels ?? emptyPanelsForDate(date);

  return (
    <section
      className="sm-chassis sm-stage"
      aria-label={kind === "chimera" ? "CHIMERA 日冕洞分割检视" : "全日面高分辨率检视"}
    >
      <div className="sm-stage-head">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button type="button" onClick={onBackToGrid} className="sm-key text-xs">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            返回总览
          </button>
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
              <span>{meta.labelZh}</span>
              <span className="font-mono text-xs font-medium text-muted-foreground">{meta.en}</span>
              {meta.temp && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground">
                  {meta.temp}
                </span>
              )}
            </h3>
            <p className="text-[11.5px] text-muted-foreground">
              {kind === "chimera"
                ? "CHIMERA 多波段极紫外日冕洞自动分割与磁通量分析"
                : `${meta.layer} · 点击日面活动区标记可直达单区多波段特写`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={zoomOn}
            onClick={onToggleZoom}
            disabled={!imageSrc}
            title="切换光学放大镜（快捷键 Z，悬停滚轮可调倍率）"
            className="sm-key text-xs"
          >
            <ZoomIn className="size-3.5" aria-hidden="true" />
            <span>{zoomOn ? `放大镜 ${zoomAmount.toFixed(1)}×` : "放大镜"}</span>
          </button>

          {zoomOn && imageSrc && (
            <label className="sm-well inline-flex h-[30px] items-center gap-2 px-2.5 text-[11px] text-muted-foreground">
              <span>倍率</span>
              <input
                type="range"
                min={1.5}
                max={10}
                step={0.5}
                value={zoomAmount}
                onChange={(e) => setZoomAmount(Number(e.target.value))}
                aria-label="放大镜倍率"
                className="w-20 accent-sky-600"
              />
            </label>
          )}

          {hotspots.length > 0 && (
            <button
              type="button"
              aria-pressed={showHotspots}
              onClick={() => setShowHotspots((v) => !v)}
              className="sm-key text-xs"
              title="显示或隐藏可点击的 NOAA 活动区热区标记"
            >
              {showHotspots ? (
                <Eye className="size-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="size-3.5" aria-hidden="true" />
              )}
              <span>活动区热区 ({hotspots.length})</span>
            </button>
          )}

          {pngDownloadUrl ? (
            <a href={pngDownloadUrl} download={imageFile} className="sm-key text-xs">
              <Download className="size-3.5" aria-hidden="true" />
              <span>PNG</span>
            </a>
          ) : (
            <button type="button" disabled className="sm-key text-xs">
              <Download className="size-3.5" aria-hidden="true" />
              <span>PNG</span>
            </button>
          )}

          {kind === "chimera" ? (
            maskDownloadUrl ? (
              <a href={maskDownloadUrl} download={maskFile} className="sm-key text-xs">
                <Download className="size-3.5" aria-hidden="true" />
                <span>MASK</span>
              </a>
            ) : (
              <button type="button" disabled title="当日无 CHIMERA 掩膜文件" className="sm-key text-xs">
                <Download className="size-3.5" aria-hidden="true" />
                <span>MASK</span>
              </button>
            )
          ) : fitsDownloadUrl ? (
            <a
              href={fitsDownloadUrl}
              download={fitsFile}
              title={`下载科学数据 FITS（${fitsFile}）`}
              className="sm-key sm-key-primary text-xs"
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>FITS 科学数据</span>
            </a>
          ) : (
            <button type="button" disabled title="当日无对应 FITS 文件" className="sm-key text-xs">
              <Download className="size-3.5" aria-hidden="true" />
              <span>FITS 无数据</span>
            </button>
          )}

          <button
            type="button"
            aria-pressed={switcherOpen}
            onClick={() => setSwitcherOpen((v) => !v)}
            className="sm-key text-xs"
          >
            <Layers className="size-3.5" aria-hidden="true" />
            <span>切换波段</span>
          </button>

          {onToggleBookmark && (
            <button
              type="button"
              onClick={() => onToggleBookmark(effectiveType)}
              aria-pressed={activeBookmarked}
              data-active={activeBookmarked ? "true" : undefined}
              className={cn(
                "sm-key text-xs",
                activeBookmarked && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              )}
              title={activeBookmarked ? `取消收藏 ${meta.labelZh}` : `收藏 ${meta.labelZh}`}
            >
              <Star
                className={cn("size-3.5", activeBookmarked && "fill-amber-400 text-amber-500")}
                aria-hidden="true"
              />
              <span>{activeBookmarked ? "已收藏" : "收藏"}</span>
            </button>
          )}

          {onOpenAnnotation && (
            <button
              type="button"
              onClick={() => onOpenAnnotation(effectiveType)}
              className="sm-key text-xs"
              title={`批注与标签 ${meta.labelZh}`}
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

      {switcherOpen && (
        <div className="sm-well mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
          {tabs.map((tab) => {
            const groupPanels = panels[tab.id] ?? [];
            return (
              <div key={tab.id} className="min-w-0">
                <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                  {tab.label}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {groupPanels.map((p, idx) => {
                    const thumbSrc = panelImageSrc(date, manifest, p, { small: true });
                    const m = instrumentMeta(p.type);
                    const isCurrent = kind === "fd" && p.type === effectiveType;
                    return (
                      <button
                        key={`${tab.id}-${p.type}-${idx}`}
                        type="button"
                        disabled={p.state !== "img"}
                        data-active={isCurrent ? "true" : undefined}
                        onClick={() => {
                          onSelectType(p.type, tab.id);
                          setSwitcherOpen(false);
                        }}
                        onMouseEnter={() => {
                          const fk = typeKey(p.type);
                          const f = manifest.fd[fk];
                          if (f) prefetchSolarImage(assetUrl(date, "pngs", fk.slice(0, 4), f));
                        }}
                        title={`${m.labelZh}（${p.caption}）`}
                        className="sm-thumb-btn w-full disabled:opacity-35"
                      >
                        <div className="aspect-square w-full overflow-hidden rounded bg-[#080c14]">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt={m.shortZh}
                              loading="lazy"
                              className="h-full w-full object-contain"
                            />
                          ) : null}
                        </div>
                        <span className="w-full truncate text-center text-[10px] text-foreground">
                          {m.shortZh}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {kind === "chimera" && !imageSrc && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/25 bg-sky-500/[0.06] px-3.5 py-2.5 text-xs text-foreground">
          <span>
            当前日期（{date}）尚未产出 CHIMERA 日冕洞分割图像，可切换至前一日或历史日期查看已归档分割结果。
          </span>
          <button
            type="button"
            onClick={() => onDateChange(shiftYmd(date, -1))}
            className="sm-key text-xs"
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
            查看前一日
          </button>
        </div>
      )}

      <SolarMagnifierPlate
        src={imageSrc}
        placeholderSrc={kind === "fd" ? thumbUrlForType(date, manifest, effectiveType) : null}
        alt={`${meta.labelZh} 全日面观测图像`}
        zoomOn={zoomOn}
        zoomAmount={zoomAmount}
        onZoomAmountChange={setZoomAmount}
        hotspots={hotspots}
        showHotspots={showHotspots}
        onClickHotspot={(regionNum) => onOpenRegion(regionNum, effectiveType)}
        emptyTitle={kind === "chimera" ? "当日暂无 CHIMERA 冕洞分割图像" : "当日暂无该波段全日面图像"}
        emptySub={
          kind === "chimera"
            ? "CHIMERA 分割通常随每日归档批次生成，可通过顶部日期步进查看前一日或历史事件日期（如 2025-05-15）。"
            : "请通过右上角「切换波段」查看当日其他可用观测通道。"
        }
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
        <span>
          {zoomOn
            ? "提示：移动鼠标进行局部光学放大，滚动鼠标滚轮可实时调节倍率（1.5×–10×），按 Z 退出放大镜。"
            : hotspots.length > 0
              ? "提示：直接点击太阳圆面上的 NOAA 编号圆圈即可进入该活动区的 604 px 多波段特写。"
              : "提示：点击「放大镜」或按快捷键 Z 可启用局部细节放大镜。"}
        </span>
        {fitsFile && <span className="font-mono text-[11px]">{fitsFile}</span>}
      </div>
    </section>
  );
}
