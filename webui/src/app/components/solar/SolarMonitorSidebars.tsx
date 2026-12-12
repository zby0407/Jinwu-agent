"use client";

import {
  Activity,
  ArrowLeft,
  BookMarked,
  CircleDot,
  Compass,
  ExternalLink,
  FileText,
  Globe,
  MessageSquareText,
  Plus,
  Radiation,
  Satellite,
  Sparkles,
  Sun,
  Zap,
} from "@/components/kubai-icons";
import {
  SOLARSOFT_LAST_EVENTS_URL,
  assetUrl,
  buildHekUrl,
  haleBadgeTone,
  prefetchSolarImage,
  type SolarMonitorManifest,
  type SolarViewMode,
  type TelemetryInstrument,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export function SolarLeftDock({
  manifest,
  mode,
  selectedRegion,
  bookmarkCount = 0,
  datasetCount = 0,
  onSelectRegion,
  onClearRegion,
  onOpenForecast,
  onOpenMotd,
  onOpenChimera,
  onOpenCollections,
  onOpenCreateDataset,
}: {
  manifest: SolarMonitorManifest | undefined;
  mode: SolarViewMode;
  selectedRegion: string | null;
  bookmarkCount?: number;
  datasetCount?: number;
  onSelectRegion: (regionNumber: string) => void;
  onClearRegion: () => void;
  onOpenForecast: () => void;
  onOpenMotd: () => void;
  onOpenChimera: () => void;
  onOpenCollections?: () => void;
  onOpenCreateDataset?: () => void;
}) {
  const regions = manifest?.ar_summary ?? [];
  const hasMotd = Boolean(manifest?.motd && manifest.motd.trim().length > 0);
  const chCount = manifest?.ch_summary?.length ?? null;
  const smartCount = manifest?.smart_count ?? null;
  const charmCount = manifest?.charm_count ?? null;

  return (
    <aside className="sm-left-dock" aria-label="太阳活动区与预报导航">
      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Sun className="size-3.5 text-amber-500" aria-hidden="true" />
            NOAA 活动区
          </h3>
          <span className="sm-dock-count">{manifest?.ar_summary ? `${regions.length} 区` : "无数据"}</span>
        </div>

        {selectedRegion && (
          <button
            type="button"
            onClick={onClearRegion}
            className="sm-key mb-1.5 w-full justify-start px-2.5 text-[11.5px]"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            返回全日面总览
          </button>
        )}

        {regions.length > 0 ? (
          <ul className="space-y-0.5">
            {regions.map((row) => {
              const tone = haleBadgeTone(row.hale[0] || row.hale[1]);
              const active = selectedRegion === row.number;
              const haleText = row.hale[0] || row.hale[1] || "—";
              return (
                <li key={row.number}>
                  <button
                    type="button"
                    data-active={active ? "true" : undefined}
                    onClick={() => onSelectRegion(row.number)}
                    className="sm-dock-item"
                    title={`查看 NOAA ${row.number} 多波段观测（${row.pos[0]} · ${haleText} · ${row.mcintosh[0] || "—"}）`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="sm-hale-dot" data-tone={tone} aria-hidden="true" />
                      <span className="font-mono font-semibold text-foreground">{row.number}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                      <span>{haleText}</span>
                      <span>{row.pos[0]}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {manifest ? "当日暂无编号活动区数据" : "正在读取活动区列表…"}
          </p>
        )}
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Zap className="size-3.5 text-orange-500" aria-hidden="true" />
            耀斑预报
          </h3>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            data-active={mode === "forecast" ? "true" : undefined}
            onClick={onOpenForecast}
            onMouseEnter={() => {
              if (!manifest) return;
              const prFile = manifest.pr.shmi_maglc ?? manifest.pr.gong_maglc;
              const prSub = manifest.pr.shmi_maglc ? "shmi" : "gong";
              if (prFile) prefetchSolarImage(assetUrl(manifest.date, "pngs", prSub, prFile));
            }}
            className="sm-dock-item"
          >
            <span>耀斑概率预报系统</span>
            <span className="font-mono text-[10px] text-muted-foreground">FPS</span>
          </button>
          <button type="button" onClick={onOpenMotd} className="sm-dock-item">
            <span className="flex items-center gap-1.5">
              <MessageSquareText className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>MM 每日简报</span>
            </span>
            <span
              className={cn(
                "font-mono text-[10px]",
                hasMotd ? "font-semibold text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
              )}
            >
              {hasMotd ? "有简报" : "MotD"}
            </span>
          </button>
        </div>
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <CircleDot className="size-3.5 text-sky-500" aria-hidden="true" />
            日冕洞与自动识别
          </h3>
        </div>
        <div className="space-y-1">
          <button
            type="button"
            data-active={mode === "chimera" ? "true" : undefined}
            onClick={onOpenChimera}
            onMouseEnter={() => {
              if (!manifest) return;
              const chFile = manifest.ch.saia_chimr;
              if (chFile) prefetchSolarImage(assetUrl(manifest.date, "pngs", "saia", chFile));
            }}
            className="sm-dock-item"
          >
            <span>CHIMERA 冕洞分割</span>
            {chCount !== null && <span className="sm-dock-count">{chCount}</span>}
          </button>

          {(smartCount !== null || charmCount !== null) && (
            <div className="mt-1 space-y-1 border-t border-border/60 pt-1.5 text-[11px] text-muted-foreground">
              {smartCount !== null && (
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="flex items-center gap-1">
                    <Sparkles className="size-3 text-amber-500" aria-hidden="true" />
                    SMART 磁特征
                  </span>
                  <span className="font-mono font-semibold text-foreground">{smartCount} 处</span>
                </div>
              )}
              {charmCount !== null && (
                <div className="flex items-center justify-between px-2 py-0.5">
                  <span className="flex items-center gap-1">
                    <CircleDot className="size-3 text-sky-500" aria-hidden="true" />
                    CHARM 冕洞
                  </span>
                  <span className="font-mono font-semibold text-foreground">{charmCount} 处</span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <BookMarked className="size-3.5 text-amber-500" aria-hidden="true" />
            科研收藏与数据集
          </h3>
        </div>
        <p className="mb-2 px-1 font-mono text-[11px] text-muted-foreground">
          {bookmarkCount} 条收藏 · {datasetCount} 个数据集
        </p>
        <div className="space-y-1">
          {onOpenCollections && (
            <button
              type="button"
              data-active={mode === "collections" ? "true" : undefined}
              onClick={onOpenCollections}
              className="sm-dock-item"
            >
              <span>查看收藏与数据集</span>
              {bookmarkCount + datasetCount > 0 && (
                <span className="sm-dock-count">{bookmarkCount + datasetCount}</span>
              )}
            </button>
          )}
          {bookmarkCount > 0 && onOpenCreateDataset && (
            <button
              type="button"
              onClick={onOpenCreateDataset}
              className="sm-key sm-key-primary w-full justify-center text-[11.5px]"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              新建数据集
            </button>
          )}
        </div>
      </section>
    </aside>
  );
}

export function SolarRightDock({
  date,
  onOpenTelemetry,
  onOpenSwpcEvents,
}: {
  date: string;
  onOpenTelemetry: (instrument: TelemetryInstrument) => void;
  onOpenSwpcEvents: () => void;
}) {
  return (
    <aside className="sm-right-dock" aria-label="空间天气光变曲线与事件目录">
      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Activity className="size-3.5 text-red-500" aria-hidden="true" />
            GOES 卫星监测
          </h3>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onOpenTelemetry("goes-xray")}
            className="sm-dock-item"
          >
            <span>软 X 射线通量</span>
            <span className="font-mono text-[10px] text-muted-foreground">X-rays</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTelemetry("goes-proton")}
            className="sm-dock-item"
          >
            <span>高能质子通量</span>
            <span className="font-mono text-[10px] text-muted-foreground">Protons</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTelemetry("goes-electron")}
            className="sm-dock-item"
          >
            <span>高能电子通量</span>
            <span className="font-mono text-[10px] text-muted-foreground">Electrons</span>
          </button>
        </div>
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Compass className="size-3.5 text-sky-500" aria-hidden="true" />
            ACE 太阳风
          </h3>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onOpenTelemetry("ace-plasma")}
            className="sm-dock-item"
          >
            <span>太阳风等离子体</span>
            <span className="font-mono text-[10px] text-muted-foreground">Plasma</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTelemetry("ace-mag")}
            className="sm-dock-item"
          >
            <span>行星际磁场</span>
            <span className="font-mono text-[10px] text-muted-foreground">B Field</span>
          </button>
        </div>
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Satellite className="size-3.5 text-violet-500" aria-hidden="true" />
            SDO/EVE 辐照度
          </h3>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onOpenTelemetry("eve-3day")}
            className="sm-dock-item"
          >
            <span>3 日极紫外光变</span>
            <span className="font-mono text-[10px] text-muted-foreground">3 Day</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenTelemetry("eve-6hr")}
            className="sm-dock-item"
          >
            <span>6 小时实时光变</span>
            <span className="font-mono text-[10px] text-muted-foreground">6 Hour</span>
          </button>
        </div>
      </section>

      <section className="sm-chassis sm-dock-card">
        <div className="sm-dock-head">
          <h3 className="sm-dock-title">
            <Radiation className="size-3.5 text-amber-500" aria-hidden="true" />
            太阳爆发事件
          </h3>
        </div>
        <div className="space-y-0.5">
          <button type="button" onClick={onOpenSwpcEvents} className="sm-dock-item">
            <span className="flex items-center gap-1.5">
              <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>SWPC 当日事件表</span>
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">表</span>
          </button>
          <a
            href={SOLARSOFT_LAST_EVENTS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-dock-item"
          >
            <span className="flex items-center gap-1.5">
              <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>SolarSoft 事件</span>
            </span>
            <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
          </a>
          <a
            href={buildHekUrl(date)}
            target="_blank"
            rel="noopener noreferrer"
            className="sm-dock-item"
          >
            <span className="flex items-center gap-1.5">
              <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>HEK 事件检索</span>
            </span>
            <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
          </a>
        </div>
      </section>
    </aside>
  );
}
