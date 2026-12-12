"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, ExternalLink, RotateCw, X } from "@/components/kubai-icons";
import { SolarAnnotationDrawer } from "@/app/components/solar/SolarAnnotationDrawer";
import { SolarCollectionsView } from "@/app/components/solar/SolarCollectionsView";
import { ActiveRegionTable, CoronalHoleTable } from "@/app/components/solar/SolarDataTables";
import { SolarDatasetDialog } from "@/app/components/solar/SolarDatasetDialog";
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
  buildActiveRegionBookmarkInput,
  buildCoronalHoleBookmarkInput,
  buildDailySnapshotBookmarkInput,
  buildDatasetResearchPrompt,
  buildFullDiskBookmarkInput,
  buildSwpcEventBookmarkInput,
  buildTelemetryBookmarkInput,
  deleteSolarBookmark,
  deleteSolarDataset,
  fetchSolarBookmarks,
  fetchSolarDatasets,
  makeRecordKey,
  updateSolarDataset,
  upsertSolarBookmark,
  type CreateBookmarkInput,
  type SolarObservationBookmark,
  type SolarResearchDatasetDetail,
} from "@/lib/solarCollections";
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

function isObservationBookmark(
  item: CreateBookmarkInput | SolarObservationBookmark
): item is SolarObservationBookmark {
  return "id" in item && "annotations" in item;
}

export function SolarActivity({
  liveTarget,
  onAskJinwu,
}: {
  tab?: SolarTab;
  onTab?: (tab: SolarTab) => void;
  liveTarget?: LiveSolarTarget;
  onSelectLive?: (target: LiveSolarTarget) => void;
  onAskJinwu?: (prompt: string) => void;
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

  const [annotationTarget, setAnnotationTarget] = useState<CreateBookmarkInput | null>(null);
  const [datasetDialog, setDatasetDialog] = useState<{
    open: boolean;
    initialSelectedIds?: string[];
    editingDataset?: SolarResearchDatasetDetail | null;
  }>({ open: false });
  const [collectionsSubTab, setCollectionsSubTab] = useState<"bookmarks" | "datasets">("bookmarks");
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);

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

  const { data: bookmarksData, mutate: mutateBookmarks } = useSWR(
    "solarmonitor-collections:bookmarks",
    () => fetchSolarBookmarks(),
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
    }
  );
  const { data: datasetsData, mutate: mutateDatasets } = useSWR(
    "solarmonitor-collections:datasets",
    () => fetchSolarDatasets(),
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
    }
  );

  const bookmarks = useMemo(() => bookmarksData ?? [], [bookmarksData]);
  const datasets = useMemo(() => datasetsData ?? [], [datasetsData]);
  const bookmarksByKey = useMemo(() => {
    const map = new Map<string, SolarObservationBookmark>();
    for (const bm of bookmarks) {
      map.set(bm.record_key, bm);
    }
    return map;
  }, [bookmarks]);

  const handleToggleBookmark = useCallback(
    async (input: CreateBookmarkInput) => {
      const key = input.record_key || makeRecordKey(input);
      const existing = bookmarksByKey.get(key);
      try {
        if (existing) {
          await deleteSolarBookmark(existing.id);
          await mutateBookmarks(
            (prev) => (prev ?? []).filter((b) => b.id !== existing.id),
            { revalidate: true }
          );
          toast.success("已取消收藏");
        } else {
          const saved = await upsertSolarBookmark(input);
          await mutateBookmarks(
            (prev) => [saved, ...(prev ?? []).filter((b) => b.id !== saved.id)],
            { revalidate: true }
          );
          toast.success(`已收藏：${saved.title}`);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "收藏操作失败");
      }
    },
    [bookmarksByKey, mutateBookmarks]
  );

  const handleOpenAnnotation = useCallback(
    (inputOrBookmark: CreateBookmarkInput | SolarObservationBookmark) => {
      if (isObservationBookmark(inputOrBookmark)) {
        setAnnotationTarget({
          record_key: inputOrBookmark.record_key,
          record_type: inputOrBookmark.record_type,
          date: inputOrBookmark.date,
          title: inputOrBookmark.title,
          region: inputOrBookmark.region,
          instrument: inputOrBookmark.instrument,
          coronal_hole: inputOrBookmark.coronal_hole,
          event_id: inputOrBookmark.event_id,
          asset: inputOrBookmark.asset,
          metadata: inputOrBookmark.metadata,
          note: inputOrBookmark.note,
          tags: inputOrBookmark.tags,
        });
      } else {
        setAnnotationTarget(inputOrBookmark);
      }
    },
    []
  );

  const handleDeleteBookmarkById = useCallback(
    async (bookmarkId: string) => {
      try {
        await deleteSolarBookmark(bookmarkId);
        await mutateBookmarks(
          (prev) => (prev ?? []).filter((b) => b.id !== bookmarkId),
          { revalidate: true }
        );
        toast.success("已取消收藏");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "取消收藏失败");
      }
    },
    [mutateBookmarks]
  );

  const handleAddBookmarkToDataset = useCallback(
    async (datasetId: string, bookmarkId: string) => {
      const updated = await updateSolarDataset(datasetId, {
        add_bookmark_ids: [bookmarkId],
      });
      await mutateDatasets(
        (prev) =>
          prev ? prev.map((d) => (d.id === updated.id ? updated : d)) : [updated],
        { revalidate: true }
      );
      toast.success(`已加入数据集「${updated.name}」`);
    },
    [mutateDatasets]
  );

  const handleDeleteDataset = useCallback(
    async (datasetId: string) => {
      try {
        await deleteSolarDataset(datasetId);
        await mutateDatasets(
          (prev) => (prev ?? []).filter((d) => d.id !== datasetId),
          { revalidate: true }
        );
        if (selectedDatasetId === datasetId) {
          setSelectedDatasetId(null);
        }
        toast.success("已删除科研数据集");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "删除数据集失败");
      }
    },
    [mutateDatasets, selectedDatasetId]
  );

  const handleJumpToObservation = useCallback((bookmark: SolarObservationBookmark) => {
    setRequestedDate(bookmark.date);
    setZoomOn(false);
    setRegionProbMode(false);
    switch (bookmark.record_type) {
      case "full_disk":
        setSelectedRegion(null);
        setSelectedType(bookmark.instrument || "shmi_maglc");
        setMode("full_disk");
        break;
      case "active_region":
        setSelectedRegion(bookmark.region);
        if (bookmark.instrument) {
          setSelectedType(bookmark.instrument);
          setMode("region");
        } else {
          setMode("index");
        }
        break;
      case "coronal_hole":
        setSelectedRegion(null);
        setMode("chimera");
        break;
      case "swpc_event":
        setMode("index");
        setModal({ kind: "events" });
        break;
      case "telemetry":
        setModal({
          kind: "telemetry",
          instrument: (bookmark.instrument as TelemetryInstrument) || "goes-xray",
        });
        break;
      case "daily_snapshot":
        setSelectedRegion(null);
        setMode("index");
        break;
    }
  }, []);

  const handleStartResearch = useCallback(
    (dataset: SolarResearchDatasetDetail, customQuestion?: string) => {
      const prompt = buildDatasetResearchPrompt(dataset, customQuestion);
      if (onAskJinwu) {
        onAskJinwu(prompt);
        toast.success("已将数据集载入科研对话工作台");
      } else if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard
          .writeText(prompt)
          .then(() => {
            toast.success("已复制科研分析提示词到剪贴板");
          })
          .catch(() => {
            toast.error("无法写入剪贴板，请手动复制数据集路径");
          });
      }
    },
    [onAskJinwu]
  );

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

      if (ev.key === "Escape" && modal && !annotationTarget && !datasetDialog.open) {
        ev.preventDefault();
        setModal(null);
        return;
      }
      if (
        inInput ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey ||
        annotationTarget ||
        datasetDialog.open
      ) {
        return;
      }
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
  }, [activeDate, annotationTarget, datasetDialog.open, handleDateChange, modal, mode, today]);

  const showWarning = Boolean(manifest?.warning && !warningDismissed);
  const dailyKey = makeRecordKey({ record_type: "daily_snapshot", date: activeDate });
  const dailyBookmarked = bookmarksByKey.has(dailyKey);
  const fdKey = makeRecordKey({
    record_type: "full_disk",
    date: manifest?.date ?? activeDate,
    instrument: mode === "chimera" ? "saia_chimr" : selectedType || "shmi_maglc",
  });
  const fdBookmark = bookmarksByKey.get(fdKey);
  const regionKeyForBookmark = selectedRegion
    ? makeRecordKey({
        record_type: "active_region",
        date: manifest?.date ?? activeDate,
        region: selectedRegion,
        instrument: selectedType,
      })
    : null;
  const regionBookmark = regionKeyForBookmark ? bookmarksByKey.get(regionKeyForBookmark) : undefined;
  const activeAnnotationKey = annotationTarget
    ? annotationTarget.record_key || makeRecordKey(annotationTarget)
    : "";
  const activeAnnotationBookmark = activeAnnotationKey
    ? bookmarksByKey.get(activeAnnotationKey) ?? null
    : null;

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
          collectionCount={bookmarks.length + datasets.length}
          dailyBookmarked={dailyBookmarked}
          onModeChange={handleModeChange}
          onDateChange={handleDateChange}
          onToday={handleToday}
          onZoneChange={setZone}
          onSelectRegionLookup={handleSelectRegionLookup}
          onRefresh={() => void mutate()}
          onOpenHelp={() => setModal({ kind: "help" })}
          onToggleDailyBookmark={() =>
            void handleToggleBookmark(
              buildDailySnapshotBookmarkInput({ date: activeDate, manifest })
            )
          }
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
            bookmarkCount={bookmarks.length}
            datasetCount={datasets.length}
            onSelectRegion={handleSelectRegion}
            onClearRegion={() => {
              setSelectedRegion(null);
              setRegionProbMode(false);
              setMode("index");
            }}
            onOpenForecast={() => handleModeChange("forecast")}
            onOpenMotd={() => setModal({ kind: "motd" })}
            onOpenChimera={() => handleModeChange("chimera")}
            onOpenCollections={() => handleModeChange("collections")}
            onOpenCreateDataset={() =>
              setDatasetDialog({ open: true, initialSelectedIds: [] })
            }
          />

          <div className="min-w-0 space-y-3">
            {mode === "collections" ? (
              <SolarCollectionsView
                bookmarks={bookmarks}
                datasets={datasets}
                initialSubTab={collectionsSubTab}
                selectedDatasetId={selectedDatasetId}
                onSelectDatasetId={setSelectedDatasetId}
                onOpenAnnotation={(bm) => handleOpenAnnotation(bm)}
                onDeleteBookmark={handleDeleteBookmarkById}
                onJumpToObservation={handleJumpToObservation}
                onOpenCreateDataset={(preselectedBookmarkIds) =>
                  setDatasetDialog({
                    open: true,
                    initialSelectedIds: preselectedBookmarkIds,
                  })
                }
                onOpenEditDataset={(dataset) =>
                  setDatasetDialog({
                    open: true,
                    editingDataset: dataset,
                  })
                }
                onDeleteDataset={handleDeleteDataset}
                onStartResearch={handleStartResearch}
                onBackToGrid={() => handleModeChange("index")}
              />
            ) : !manifest && isLoading ? (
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
                    getPanelBookmark={(panel) => {
                      const key = selectedRegion
                        ? makeRecordKey({
                            record_type: "active_region",
                            date: manifest.date,
                            region: selectedRegion,
                            instrument: panel.type,
                          })
                        : makeRecordKey({
                            record_type: "full_disk",
                            date: manifest.date,
                            instrument: panel.type,
                          });
                      const bm = bookmarksByKey.get(key);
                      return bm
                        ? { bookmarked: true, annotationCount: bm.annotations.length }
                        : undefined;
                    }}
                    onTabChange={setActiveTab}
                    onOpenFullDisk={handleOpenFullDisk}
                    onOpenRegionDetail={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onClearRegion={() => {
                      setSelectedRegion(null);
                      setMode("index");
                    }}
                    onTogglePanelBookmark={(panel) => {
                      const input = selectedRegion
                        ? buildActiveRegionBookmarkInput({
                            date: manifest.date,
                            region: selectedRegion,
                            instrument: panel.type,
                            manifest,
                            panel,
                          })
                        : buildFullDiskBookmarkInput({
                            date: manifest.date,
                            instrument: panel.type,
                            manifest,
                            panel,
                          });
                      void handleToggleBookmark(input);
                    }}
                    onOpenPanelAnnotation={(panel) => {
                      const input = selectedRegion
                        ? buildActiveRegionBookmarkInput({
                            date: manifest.date,
                            region: selectedRegion,
                            instrument: panel.type,
                            manifest,
                            panel,
                          })
                        : buildFullDiskBookmarkInput({
                            date: manifest.date,
                            instrument: panel.type,
                            manifest,
                            panel,
                          });
                      handleOpenAnnotation(input);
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
                    isBookmarked={Boolean(fdBookmark)}
                    annotationCount={fdBookmark?.annotations.length ?? 0}
                    getBookmark={(effectiveType) => {
                      const bm = bookmarksByKey.get(
                        makeRecordKey({
                          record_type: "full_disk",
                          date: manifest.date,
                          instrument: effectiveType,
                        })
                      );
                      return bm
                        ? { bookmarked: true, annotationCount: bm.annotations.length }
                        : { bookmarked: false, annotationCount: 0 };
                    }}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onSelectType={(nextType, tabId) => {
                      setSelectedType(nextType);
                      setActiveTab(tabId);
                    }}
                    onOpenRegion={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onBackToGrid={() => handleModeChange("index")}
                    onDateChange={handleDateChange}
                    onToggleBookmark={(effectiveType) =>
                      void handleToggleBookmark(
                        buildFullDiskBookmarkInput({
                          date: manifest.date,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
                    onOpenAnnotation={(effectiveType) =>
                      handleOpenAnnotation(
                        buildFullDiskBookmarkInput({
                          date: manifest.date,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
                  />
                )}

                {mode === "chimera" && (
                  <SolarFullDiskViewer
                    date={manifest.date}
                    manifest={manifest}
                    kind="chimera"
                    type="saia_chimr"
                    zoomOn={zoomOn}
                    isBookmarked={Boolean(fdBookmark)}
                    annotationCount={fdBookmark?.annotations.length ?? 0}
                    getBookmark={(effectiveType) => {
                      const bm = bookmarksByKey.get(
                        makeRecordKey({
                          record_type: "full_disk",
                          date: manifest.date,
                          instrument: effectiveType,
                        })
                      );
                      return bm
                        ? { bookmarked: true, annotationCount: bm.annotations.length }
                        : { bookmarked: false, annotationCount: 0 };
                    }}
                    onToggleZoom={() => setZoomOn((v) => !v)}
                    onSelectType={(nextType, tabId) => {
                      setSelectedType(nextType);
                      setActiveTab(tabId);
                      setMode("full_disk");
                    }}
                    onOpenRegion={(reg, type) => handleOpenRegionDetail(reg, type, false)}
                    onBackToGrid={() => handleModeChange("index")}
                    onDateChange={handleDateChange}
                    onToggleBookmark={(effectiveType) =>
                      void handleToggleBookmark(
                        buildFullDiskBookmarkInput({
                          date: manifest.date,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
                    onOpenAnnotation={(effectiveType) =>
                      handleOpenAnnotation(
                        buildFullDiskBookmarkInput({
                          date: manifest.date,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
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
                    isBookmarked={Boolean(regionBookmark)}
                    annotationCount={regionBookmark?.annotations.length ?? 0}
                    getBookmark={(effectiveType) => {
                      const bm = bookmarksByKey.get(
                        makeRecordKey({
                          record_type: "active_region",
                          date: manifest.date,
                          region: selectedRegion,
                          instrument: effectiveType,
                        })
                      );
                      return bm
                        ? { bookmarked: true, annotationCount: bm.annotations.length }
                        : { bookmarked: false, annotationCount: 0 };
                    }}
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
                    onToggleBookmark={(effectiveType) =>
                      void handleToggleBookmark(
                        buildActiveRegionBookmarkInput({
                          date: manifest.date,
                          region: selectedRegion,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
                    onOpenAnnotation={(effectiveType) =>
                      handleOpenAnnotation(
                        buildActiveRegionBookmarkInput({
                          date: manifest.date,
                          region: selectedRegion,
                          instrument: effectiveType,
                          manifest,
                        })
                      )
                    }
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

        {manifest && mode !== "collections" && (
          mode === "chimera" ? (
            <CoronalHoleTable
              manifest={manifest}
              zone={zone}
              getRowBookmark={(chNum) => {
                const bm = bookmarksByKey.get(
                  makeRecordKey({
                    record_type: "coronal_hole",
                    date: manifest.date,
                    coronal_hole: chNum,
                  })
                );
                return bm
                  ? { bookmarked: true, annotationCount: bm.annotations.length }
                  : undefined;
              }}
              onToggleBookmark={(row) =>
                void handleToggleBookmark(
                  buildCoronalHoleBookmarkInput({
                    date: manifest.date,
                    row,
                    manifest,
                  })
                )
              }
              onOpenAnnotation={(row) =>
                handleOpenAnnotation(
                  buildCoronalHoleBookmarkInput({
                    date: manifest.date,
                    row,
                    manifest,
                  })
                )
              }
            />
          ) : (
            <ActiveRegionTable
              manifest={manifest}
              zone={zone}
              selectedRegion={selectedRegion}
              getRowBookmark={(reg) => {
                const bm = bookmarksByKey.get(
                  makeRecordKey({
                    record_type: "active_region",
                    date: manifest.date,
                    region: reg,
                    instrument: null,
                  })
                );
                return bm
                  ? { bookmarked: true, annotationCount: bm.annotations.length }
                  : undefined;
              }}
              onSelectRegion={handleSelectRegion}
              onToggleBookmark={(row) =>
                void handleToggleBookmark(
                  buildActiveRegionBookmarkInput({
                    date: manifest.date,
                    region: row.number,
                    row,
                    manifest,
                  })
                )
              }
              onOpenAnnotation={(row) =>
                handleOpenAnnotation(
                  buildActiveRegionBookmarkInput({
                    date: manifest.date,
                    region: row.number,
                    row,
                    manifest,
                  })
                )
              }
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
          isBookmarked={bookmarksByKey.has(
            makeRecordKey({
              record_type: "telemetry",
              date: activeDate,
              instrument: modal.instrument,
            })
          )}
          annotationCount={
            bookmarksByKey.get(
              makeRecordKey({
                record_type: "telemetry",
                date: activeDate,
                instrument: modal.instrument,
              })
            )?.annotations.length ?? 0
          }
          onChangeInstrument={(instrument) => setModal({ kind: "telemetry", instrument })}
          onDateChange={handleDateChange}
          onToggleBookmark={(instrument, label) =>
            void handleToggleBookmark(
              buildTelemetryBookmarkInput({
                date: activeDate,
                instrument,
                label,
              })
            )
          }
          onOpenAnnotation={(instrument, label) =>
            handleOpenAnnotation(
              buildTelemetryBookmarkInput({
                date: activeDate,
                instrument,
                label,
              })
            )
          }
          onClose={() => setModal(null)}
        />
      )}

      {modal?.kind === "events" && (
        <SwpcEventsModal
          date={activeDate}
          today={today}
          getEventBookmark={(ev) => {
            const bm = bookmarksByKey.get(
              makeRecordKey({
                record_type: "swpc_event",
                date: activeDate,
                event_id: ev.event_id,
              })
            );
            return bm
              ? { bookmarked: true, annotationCount: bm.annotations.length }
              : undefined;
          }}
          onDateChange={handleDateChange}
          onSelectRegion={handleSelectRegion}
          onToggleBookmark={(ev) =>
            void handleToggleBookmark(
              buildSwpcEventBookmarkInput({
                date: activeDate,
                event: ev,
              })
            )
          }
          onOpenAnnotation={(ev) =>
            handleOpenAnnotation(
              buildSwpcEventBookmarkInput({
                date: activeDate,
                event: ev,
              })
            )
          }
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

      <SolarAnnotationDrawer
        open={Boolean(annotationTarget)}
        target={annotationTarget}
        existingBookmark={activeAnnotationBookmark}
        datasets={datasets}
        onClose={() => setAnnotationTarget(null)}
        onSaved={(saved) => {
          void mutateBookmarks(
            (prev) => [saved, ...(prev ?? []).filter((b) => b.id !== saved.id)],
            { revalidate: true }
          );
        }}
        onDeleted={(bookmarkId) => {
          void mutateBookmarks(
            (prev) => (prev ?? []).filter((b) => b.id !== bookmarkId),
            { revalidate: true }
          );
        }}
        onAddToDataset={handleAddBookmarkToDataset}
        onCreateDatasetFromBookmark={(bookmarkId) => {
          setAnnotationTarget(null);
          setDatasetDialog({
            open: true,
            initialSelectedIds: [bookmarkId],
          });
        }}
        onAskJinwu={
          onAskJinwu
            ? (prompt) => {
                setAnnotationTarget(null);
                onAskJinwu(prompt);
                toast.success("已将观测记录载入科研对话工作台");
              }
            : undefined
        }
      />

      <SolarDatasetDialog
        open={datasetDialog.open}
        bookmarks={bookmarks}
        initialSelectedIds={datasetDialog.initialSelectedIds}
        editingDataset={datasetDialog.editingDataset}
        onClose={() => setDatasetDialog({ open: false })}
        onSaved={(saved) => {
          setDatasetDialog({ open: false });
          void mutateDatasets(
            (prev) => {
              const list = prev ?? [];
              const exists = list.some((d) => d.id === saved.id);
              return exists
                ? list.map((d) => (d.id === saved.id ? saved : d))
                : [saved, ...list];
            },
            { revalidate: true }
          );
          setCollectionsSubTab("datasets");
          setSelectedDatasetId(saved.id);
          setMode("collections");
        }}
      />
    </main>
  );
}
