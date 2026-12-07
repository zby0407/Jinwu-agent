"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, ExternalLink, RotateCw, X } from "@/components/kubai-icons";
import { ActiveRegionTable, CoronalHoleTable } from "@/app/components/solar/SolarDataTables";
import { SolarForecastView } from "@/app/components/solar/SolarForecastView";
import { SolarFullDiskViewer } from "@/app/components/solar/SolarFullDiskViewer";
import { SolarImageGrid } from "@/app/components/solar/SolarImageGrid";
import { SolarMonitorHeader } from "@/app/components/solar/SolarMonitorHeader";
import { SolarLeftDock, SolarRightDock } from "@/app/components/solar/SolarMonitorSidebars";
import { SolarRegionViewer } from "@/app/components/solar/SolarRegionViewer";
import {
  MotdModal,
  SolarHelpModal,
  SwpcEventsModal,
  TelemetryModal,
} from "@/app/components/solar/SolarTelemetryModal";
import type { LiveSolarTarget } from "@/lib/solarLive";
import {
  MIN_SM_DATE,
  fetchSolarMonitorManifest,
  findRegionKey,
  lookupSolarMonitorRegion,
  shiftYmd,
  utcTodayYmd,
  type RegionLookupMatch,
  type SolarTimeZone,
  type SolarViewMode,
  type TelemetryInstrument,
} from "@/lib/solarMonitor";

export type SolarTab = "live" | "cycle";

type ActiveModal =
  | { kind: "telemetry"; instrument: TelemetryInstrument }
  | { kind: "events" }
  | { kind: "motd" }
  | { kind: "help" }
  | null;

export function SolarActivity({
  liveTarget,
}: {
  tab?: SolarTab;
  onTab?: (tab: SolarTab) => void;
  liveTarget?: LiveSolarTarget;
  onSelectLive?: (target: LiveSolarTarget) => void;
}) {
  const [requestedDate, setRequestedDate] = useState<string | null>(null);
  const [mode, setMode] = useState<SolarViewMode>("index");
  const [activeTab, setActiveTab] = useState<"1" | "2" | "3" | "4">("1");
  const [selectedType, setSelectedType] = useState<string>("shmi_maglc");
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [regionProbMode, setRegionProbMode] = useState<boolean>(false);
  const [zone, setZone] = useState<SolarTimeZone>("Asia/Shanghai");
  const [zoomOn, setZoomOn] = useState<boolean>(false);
  const [modal, setModal] = useState<ActiveModal>(null);
  const [warningDismissed, setWarningDismissed] = useState<boolean>(false);

  const {
    data: manifest,
    error,
    isLoading,
    isValidating,
    mutate,
  } = useSWR(
    `solarmonitor-manifest:${requestedDate ?? "latest"}`,
    () => fetchSolarMonitorManifest(requestedDate),
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      refreshInterval: requestedDate ? 0 : 180_000,
    }
  );

  const today = manifest?.utc_today ?? utcTodayYmd();
  const activeDate = requestedDate ?? manifest?.date ?? today;

  // Deep-link sync when navigating from Workbench "今日太阳" card.
  const appliedTargetRef = useRef<string>("");
  useEffect(() => {
    if (!liveTarget) return;
    const sig = `${liveTarget.section ?? ""}:${liveTarget.region ?? ""}:${liveTarget.range ?? ""}`;
    if (!sig || sig === "::" || sig === appliedTargetRef.current) return;
    appliedTargetRef.current = sig;

    if (liveTarget.region != null) {
      const targetStr = String(liveTarget.region);
      void (async () => {
        const currentMatch = manifest?.regions ? findRegionKey(manifest.regions, targetStr) : null;
        if (currentMatch) {
          setSelectedRegion(currentMatch);
          setMode("index");
          return;
        }
        try {
          const res = await lookupSolarMonitorRegion(targetStr);
          const found = res.exact ?? res.matches[0];
          if (found) {
            setRequestedDate(found.last_date);
            setSelectedRegion(found.region);
            setMode("index");
          }
        } catch {
          // keep default view
        }
      })();
      return;
    }

    if (liveTarget.section === "flares") {
      setModal({ kind: "telemetry", instrument: "goes-xray" });
    } else if (liveTarget.section === "protons") {
      setModal({ kind: "telemetry", instrument: "goes-proton" });
    } else if (liveTarget.section === "coronal-holes") {
      setSelectedRegion(null);
      setMode("chimera");
    }
  }, [liveTarget, manifest?.regions]);

  const handleDateChange = useCallback((nextYmd: string) => {
    setRequestedDate(nextYmd);
    setZoomOn(false);
  }, []);

  const handleToday = useCallback(() => {
    setRequestedDate(null);
    setZoomOn(false);
  }, []);

  const handleModeChange = useCallback((nextMode: SolarViewMode) => {
    setMode(nextMode);
    setZoomOn(false);
    if (nextMode !== "index" && nextMode !== "region") {
      setSelectedRegion(null);
      setRegionProbMode(false);
    }
    if (nextMode === "full_disk" && !selectedType) {
      setSelectedType("shmi_maglc");
    }
  }, [selectedType]);

  const handleSelectRegion = useCallback((regionNum: string) => {
    setSelectedRegion(regionNum);
    setRegionProbMode(false);
    setMode("index");
    setZoomOn(false);
  }, []);

  const handleSelectRegionLookup = useCallback((match: RegionLookupMatch) => {
    setRequestedDate(match.last_date);
    setSelectedRegion(match.region);
    setRegionProbMode(false);
    setMode("index");
    setZoomOn(false);
  }, []);

  const handleOpenFullDisk = useCallback((type: string, tabId: "1" | "2" | "3" | "4") => {
    setSelectedType(type);
    setActiveTab(tabId);
    setSelectedRegion(null);
    setMode("full_disk");
    setZoomOn(false);
  }, []);

  const handleOpenRegionDetail = useCallback(
    (regionNum: string, type: string, prob = false) => {
      setSelectedRegion(regionNum);
      setSelectedType(type);
      setRegionProbMode(prob);
      setMode("region");
      setZoomOn(false);
    },
    []
  );

  // SolarMonitor keyboard shortcuts: ',' (-1d), '.' (+1d), 'z' (magnifier), 'Escape' (close modal)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (ev.key === "Escape" && modal) {
        ev.preventDefault();
        setModal(null);
        return;
      }
      if (inInput || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === ",") {
        const prev = shiftYmd(activeDate, -1);
        if (prev >= MIN_SM_DATE) {
          ev.preventDefault();
          handleDateChange(prev);
        }
      } else if (ev.key === ".") {
        const next = shiftYmd(activeDate, 1);
        if (next <= shiftYmd(today, 7)) {
          ev.preventDefault();
          handleDateChange(next);
        }
      } else if ((ev.key === "z" || ev.key === "Z") && !modal && mode !== "index") {
        ev.preventDefault();
        setZoomOn((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDate, handleDateChange, modal, mode, today]);

  const showWarning = Boolean(manifest?.warning && !warningDismissed);

  return (
    <main className="research-page h-full overflow-y-auto" aria-label="太阳活动监测">
      <div className="sm-shell">
        <SolarMonitorHeader
          date={activeDate}
          today={today}
          mode={mode}
          zone={zone}
          region={selectedRegion}
          isValidating={isValidating}
          onModeChange={handleModeChange}
          onDateChange={handleDateChange}
          onToday={handleToday}
          onZoneChange={setZone}
          onSelectRegionLookup={handleSelectRegionLookup}
          onRefresh={() => void mutate()}
          onOpenHelp={() => setModal({ kind: "help" })}
        />

        {showWarning && manifest?.warning && (
          <div role="alert" className="sm-warning-banner">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300" />
              <p className="whitespace-pre-wrap">{manifest.warning}</p>
            </div>
            <button
              type="button"
              onClick={() => setWarningDismissed(true)}
              aria-label="关闭站点公告"
              className="sm-key px-1.5"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        <div className="sm-workspace">
          <SolarLeftDock
            manifest={manifest}
            mode={mode}
            selectedRegion={selectedRegion}
            onSelectRegion={handleSelectRegion}
            onClearRegion={() => {
              setSelectedRegion(null);
              setRegionProbMode(false);
              setMode("index");
            }}
            onOpenForecast={() => handleModeChange("forecast")}
            onOpenMotd={() => setModal({ kind: "motd" })}
            onOpenChimera={() => handleModeChange("chimera")}
          />

          <div className="min-w-0 space-y-3">
            {!manifest && isLoading ? (
              <section className="sm-chassis sm-stage flex min-h-[420px] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                <RotateCw className="size-5 animate-spin text-sky-600 dark:text-sky-400" />
                <span>正在同步 SolarMonitor.org（{activeDate}）太阳观测清单…</span>
              </section>
            ) : !manifest && error ? (
              <section className="sm-chassis sm-stage flex min-h-[320px] flex-col items-center justify-center gap-3 p-6 text-center">
                <AlertTriangle className="size-6 text-red-500" />
                <p className="text-sm font-semibold text-foreground">
                  暂无法读取 SolarMonitor 数据
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  {error instanceof Error ? error.message : "网络连接或上游服务暂时不可用"}
                </p>
                <button
                  type="button"
                  onClick={() => void mutate()}
                  className="sm-key sm-key-primary text-xs"
                >
                  重新读取
                </button>
              </section>
            ) : manifest ? (
              <>
                {mode === "index" && (
                  <SolarImageGrid
                    date={manifest.date}
                    manifest={manifest}
                    activeTab={activeTab}
                    zone={zone}
                    region={selectedRegion}
                    onTabChange={setActiveTab}
                    onOpenFullDisk={handleOpenFullDisk}
                    onOpenRegionDetail={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onClearRegion={() => {
                      setSelectedRegion(null);
                      setMode("index");
                    }}
                  />
                )}

                {mode === "full_disk" && (
                  <SolarFullDiskViewer
                    date={manifest.date}
                    manifest={manifest}
                    kind="fd"
                    type={selectedType}
                    zoomOn={zoomOn}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onSelectType={(nextType, tabId) => {
                      setSelectedType(nextType);
                      setActiveTab(tabId);
                    }}
                    onOpenRegion={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onBackToGrid={() => handleModeChange("index")}
                    onDateChange={handleDateChange}
                  />
                )}

                {mode === "chimera" && (
                  <SolarFullDiskViewer
                    date={manifest.date}
                    manifest={manifest}
                    kind="chimera"
                    type="saia_chimr"
                    zoomOn={zoomOn}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onSelectType={(nextType, tabId) => {
                      setSelectedType(nextType);
                      setActiveTab(tabId);
                      setMode("full_disk");
                    }}
                    onOpenRegion={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onBackToGrid={() => handleModeChange("index")}
                    onDateChange={handleDateChange}
                  />
                )}

                {mode === "region" && selectedRegion && (
                  <SolarRegionViewer
                    date={manifest.date}
                    manifest={manifest}
                    region={selectedRegion}
                    type={selectedType}
                    probMode={regionProbMode}
                    zoomOn={zoomOn}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onChangeType={setSelectedType}
                    onToggleProbMode={setRegionProbMode}
                    onBackToRegionGrid={() => {
                      setMode("index");
                      setZoomOn(false);
                    }}
                    onBackToFullDisk={() => {
                      setSelectedRegion(null);
                      setRegionProbMode(false);
                      setMode("index");
                      setZoomOn(false);
                    }}
                  />
                )}

                {mode === "forecast" && (
                  <SolarForecastView
                    date={manifest.date}
                    manifest={manifest}
                    zoomOn={zoomOn}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onSelectRegionProb={(reg, type) => handleOpenRegionDetail(reg, type, true)}
                    onSelectRegion={handleSelectRegion}
                    onBackToGrid={() => handleModeChange("index")}
                  />
                )}
              </>
            ) : null}
          </div>

          <SolarRightDock
            date={activeDate}
            onOpenTelemetry={(instrument) => setModal({ kind: "telemetry", instrument })}
            onOpenSwpcEvents={() => setModal({ kind: "events" })}
          />
        </div>

        {manifest && (
          mode === "chimera" ? (
            <CoronalHoleTable manifest={manifest} zone={zone} />
          ) : (
            <ActiveRegionTable
              manifest={manifest}
              zone={zone}
              selectedRegion={selectedRegion}
              onSelectRegion={handleSelectRegion}
            />
          )
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-[11.5px] text-muted-foreground">
          <span>
            数据与图像完整同步自{" "}
            <a
              href={`https://solarmonitor.org/index.html?date=${activeDate}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-sky-700 hover:underline dark:text-sky-300"
            >
              SolarMonitor.org <ExternalLink className="size-3" />
            </a>
            （诺森比亚大学 · 都柏林圣三一学院 · 都柏林高等研究院）及 NOAA SWPC / NASA SDO
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setModal({ kind: "help" })}
              className="hover:text-foreground hover:underline"
            >
              术语与快捷键说明
            </button>
            <a
              href="https://solarmonitor.org/generated/rss.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground hover:underline"
            >
              RSS 订阅
            </a>
          </div>
        </footer>
      </div>

      {modal?.kind === "telemetry" && (
        <TelemetryModal
          instrument={modal.instrument}
          date={activeDate}
          today={today}
          zone={zone}
          onChangeInstrument={(instrument) => setModal({ kind: "telemetry", instrument })}
          onDateChange={handleDateChange}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.kind === "events" && (
        <SwpcEventsModal
          date={activeDate}
          today={today}
          onDateChange={handleDateChange}
          onSelectRegion={handleSelectRegion}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.kind === "motd" && (
        <MotdModal
          date={activeDate}
          today={today}
          motd={manifest?.motd ?? null}
          onDateChange={handleDateChange}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.kind === "help" && <SolarHelpModal onClose={() => setModal(null)} />}
    </main>
  );
}
