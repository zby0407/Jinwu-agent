"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import {
  ArrowLeft,
  BookMarked,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Flask,
  FolderOpen,
  Layers,
  Loader2,
  Pencil,
  PencilLine,
  Plus,
  Search,
  Send,
  Sparkles,
  Star,
  Sun,
  Tag,
  Trash2,
  X,
} from "@/components/kubai-icons";
import {
  ANNOTATION_CATEGORY_LABELS_ZH,
  RECORD_TYPE_LABELS_ZH,
  datasetExportUrl,
  fetchSolarDatasetDetail,
  type SolarAnnotationCategory,
  type SolarObservationBookmark,
  type SolarRecordType,
  type SolarResearchDataset,
  type SolarResearchDatasetDetail,
} from "@/lib/solarCollections";
import { formatChineseDate } from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export type SolarCollectionsViewProps = {
  bookmarks: SolarObservationBookmark[];
  datasets: SolarResearchDataset[];
  initialSubTab?: "bookmarks" | "datasets";
  selectedDatasetId?: string | null;
  onSelectDatasetId?: (id: string | null) => void;
  onOpenAnnotation: (bookmark: SolarObservationBookmark) => void;
  onDeleteBookmark: (bookmarkId: string) => Promise<void>;
  onJumpToObservation: (bookmark: SolarObservationBookmark) => void;
  onOpenCreateDataset: (preselectedBookmarkIds?: string[]) => void;
  onOpenEditDataset: (dataset: SolarResearchDatasetDetail) => void;
  onDeleteDataset: (datasetId: string) => Promise<void>;
  onStartResearch: (dataset: SolarResearchDatasetDetail, customQuestion?: string) => void;
  onBackToGrid: () => void;
};

const RECORD_TYPE_OPTIONS: SolarRecordType[] = [
  "full_disk",
  "active_region",
  "coronal_hole",
  "swpc_event",
  "telemetry",
  "daily_snapshot",
];

const CATEGORY_BADGE_CLASS: Record<SolarAnnotationCategory, string> = {
  observation:
    "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-300",
  hypothesis:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:border-violet-400/30 dark:bg-violet-400/15 dark:text-violet-300",
  anomaly:
    "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300",
  measurement:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300",
  todo:
    "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:bg-rose-400/15 dark:text-rose-300",
};

const PRESET_RESEARCH_PROMPTS: string[] = [
  "综合分析该数据集的磁场复杂度演化与耀斑触发前兆特征",
  "对比样本中各活动区的多波段辐射响应与 SWPC 事件关联",
  "梳理全部人工批注与物理假设，给出下一步定量检验方案",
];

const EXPORT_FORMATS: {
  format: "csv" | "jsonl" | "json" | "readme";
  label: string;
}[] = [
  { format: "csv", label: "CSV" },
  { format: "jsonl", label: "JSONL" },
  { format: "json", label: "JSON" },
  { format: "readme", label: "README" },
];

export function SolarCollectionsView({
  bookmarks,
  datasets,
  initialSubTab = "bookmarks",
  selectedDatasetId: controlledDatasetId,
  onSelectDatasetId,
  onOpenAnnotation,
  onDeleteBookmark,
  onJumpToObservation,
  onOpenCreateDataset,
  onOpenEditDataset,
  onDeleteDataset,
  onStartResearch,
  onBackToGrid,
}: SolarCollectionsViewProps) {
  const [subTab, setSubTab] = useState<"bookmarks" | "datasets">(
    controlledDatasetId ? "datasets" : initialSubTab
  );
  const [uncontrolledDatasetId, setUncontrolledDatasetId] = useState<string | null>(null);

  const activeDatasetId =
    controlledDatasetId !== undefined ? controlledDatasetId : uncontrolledDatasetId;

  const setActiveDatasetId = (id: string | null) => {
    if (onSelectDatasetId) {
      onSelectDatasetId(id);
    } else {
      setUncontrolledDatasetId(id);
    }
  };

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (controlledDatasetId) {
      setSubTab("datasets");
    }
  }, [controlledDatasetId]);

  /* Bookmark filtering & batch selection state */
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<SolarRecordType | "all">("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(null);

  /* Dataset detail state */
  const [deletingDatasetId, setDeletingDatasetId] = useState<string | null>(null);
  const [customQuestion, setCustomQuestion] = useState("");
  const [copiedPath, setCopiedPath] = useState(false);

  useEffect(() => {
    const validIds = new Set(bookmarks.map((b) => b.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [bookmarks]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of bookmarks) {
      for (const t of b.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      for (const ann of b.annotations) {
        for (const t of ann.tags) {
          counts.set(t, (counts.get(t) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [bookmarks]);

  const filteredBookmarks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookmarks.filter((b) => {
      if (typeFilter !== "all" && b.record_type !== typeFilter) return false;
      if (tagFilter !== "all") {
        const hasTag =
          b.tags.includes(tagFilter) ||
          b.annotations.some((ann) => ann.tags.includes(tagFilter));
        if (!hasTag) return false;
      }
      if (!q) return true;
      const haystack = [
        b.title,
        b.date,
        b.region ?? "",
        b.instrument ?? "",
        b.coronal_hole ?? "",
        b.event_id ?? "",
        b.note,
        b.tags.join(" "),
        b.annotations.map((a) => `${a.text} ${a.tags.join(" ")}`).join(" "),
        RECORD_TYPE_LABELS_ZH[b.record_type] ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [bookmarks, searchQuery, typeFilter, tagFilter]);

  const selectedDatasetMeta = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? null,
    [datasets, activeDatasetId]
  );

  const {
    data: datasetDetail,
    error: datasetDetailError,
    isLoading: datasetDetailLoading,
    mutate: mutateDatasetDetail,
  } = useSWR(
    activeDatasetId
      ? `solar-dataset-detail:${activeDatasetId}:${selectedDatasetMeta?.updated_at ?? ""}`
      : null,
    () => fetchSolarDatasetDetail(activeDatasetId!),
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
    }
  );

  useEffect(() => {
    setCopiedPath(false);
    setCustomQuestion("");
  }, [activeDatasetId]);

  const selectedSet = new Set(selectedIds);

  const toggleSelectBookmark = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filteredBookmarks.map((b) => b.id);
    if (filteredIds.length === 0) return;
    const allSelected = filteredIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleDeleteBookmarkClick = async (bookmarkId: string) => {
    setDeletingBookmarkId(bookmarkId);
    try {
      await onDeleteBookmark(bookmarkId);
    } finally {
      setDeletingBookmarkId(null);
    }
  };

  const handleDeleteDatasetClick = async (datasetId: string) => {
    setDeletingDatasetId(datasetId);
    try {
      await onDeleteDataset(datasetId);
      if (activeDatasetId === datasetId) {
        setActiveDatasetId(null);
      }
    } finally {
      setDeletingDatasetId(null);
    }
  };

  const handleCopyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setCopiedPath(true);
      toast.success("已复制本地数据集路径");
      window.setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      toast.error("复制路径失败，请手动复制");
    }
  };

  const allFilteredSelected =
    filteredBookmarks.length > 0 &&
    filteredBookmarks.every((b) => selectedSet.has(b.id));

  return (
    <section className="sm-chassis sm-stage" aria-label="科研收藏与自建数据集工作区">
      {/* Stage header */}
      <div className="sm-stage-head">
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={onBackToGrid} className="sm-key">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            返回观测总览
          </button>
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <BookMarked className="size-4 text-amber-500" aria-hidden="true" />
              科研收藏与数据集
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {bookmarks.length} 条观测收藏 · {datasets.length} 个结构化科研数据集
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="sm-well sm-segmented" role="tablist" aria-label="收藏与数据集子视图">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === "bookmarks"}
              onClick={() => setSubTab("bookmarks")}
              className="sm-segmented-btn"
            >
              <Star className="size-3.5" aria-hidden="true" />
              我的收藏
              <span className="sm-dock-count">{bookmarks.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === "datasets"}
              onClick={() => setSubTab("datasets")}
              className="sm-segmented-btn"
            >
              <Database className="size-3.5" aria-hidden="true" />
              科研数据集
              <span className="sm-dock-count">{datasets.length}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenCreateDataset(selectedIds.length > 0 ? selectedIds : undefined)}
            className="sm-key sm-key-primary"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            新建数据集
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Bookmarks */}
      {subTab === "bookmarks" && (
        <div className="space-y-3">
          {/* Search & filter controls */}
          <div className="sm-well space-y-2.5 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索标题、日期、NOAA 活动区号、波段、备注或批注…"
                  aria-label="搜索收藏观测记录"
                  className="sm-input w-full pl-8 pr-7 text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="清除搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as SolarRecordType | "all")}
                aria-label="按记录类型筛选"
                className="sm-input px-2.5 text-xs"
              >
                <option value="all">全部类型（{bookmarks.length}）</option>
                {RECORD_TYPE_OPTIONS.map((rt) => (
                  <option key={rt} value={rt}>
                    {RECORD_TYPE_LABELS_ZH[rt]}
                  </option>
                ))}
              </select>

              {allTags.length > 0 && (
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  aria-label="按标签筛选"
                  className="sm-input px-2.5 text-xs"
                >
                  <option value="all">全部标签</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Batch selection bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    disabled={filteredBookmarks.length === 0}
                    onChange={toggleSelectAllFiltered}
                    className="size-3.5 accent-sky-600"
                  />
                  全选当前筛选（{filteredBookmarks.length}）
                </label>
                {selectedIds.length > 0 && (
                  <>
                    <span className="font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                      已选 {selectedIds.length} 条
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      清空选择
                    </button>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => onOpenCreateDataset(selectedIds)}
                className="sm-key sm-key-primary text-xs"
              >
                <Database className="size-3.5" aria-hidden="true" />
                从所选构建科研数据集{selectedIds.length > 0 ? `（${selectedIds.length}）` : ""}
              </button>
            </div>
          </div>

          {/* Bookmarks list */}
          {filteredBookmarks.length > 0 ? (
            <div className="grid gap-2.5">
              {filteredBookmarks.map((b) => {
                const checked = selectedSet.has(b.id);
                return (
                  <article
                    key={b.id}
                    className={cn(
                      "rounded-xl border p-3.5 transition-colors",
                      checked
                        ? "border-sky-500/45 bg-sky-500/6 dark:border-sky-400/40 dark:bg-sky-400/8"
                        : "border-border/75 bg-background/60"
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectBookmark(b.id)}
                          aria-label={`选择 ${b.title}`}
                          className="mt-1 size-3.5 shrink-0 accent-sky-600"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:text-sky-300">
                              {RECORD_TYPE_LABELS_ZH[b.record_type] ?? b.record_type}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {formatChineseDate(b.date)}
                            </span>
                            {b.region && (
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-foreground">
                                NOAA {b.region}
                              </span>
                            )}
                            {b.instrument && (
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                                {b.instrument}
                              </span>
                            )}
                            {b.coronal_hole && (
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                                CH {b.coronal_hole}
                              </span>
                            )}
                            {b.event_id && (
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                                SWPC #{b.event_id}
                              </span>
                            )}
                            {b.annotations.length > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                                <PencilLine className="size-2.5" aria-hidden="true" />
                                {b.annotations.length} 条批注
                              </span>
                            )}
                          </div>

                          <h3 className={cn(
                            "text-xs font-bold text-foreground",
                            b.record_type === "telemetry" && "text-balance break-keep"
                          )}>
                            {b.title}
                          </h3>

                          {b.note && (
                            <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                              {b.note}
                            </p>
                          )}

                          {b.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {b.tags.map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => setTagFilter(t)}
                                  className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
                                >
                                  <Tag className="size-2.5" aria-hidden="true" />
                                  {t}
                                </button>
                              ))}
                            </div>
                          )}

                          {b.annotations.length > 0 && (
                            <div className="space-y-1 border-l-2 border-amber-500/35 pl-2.5 pt-0.5">
                              {b.annotations.slice(0, 2).map((ann) => (
                                <p
                                  key={ann.id}
                                  className="line-clamp-1 text-[11px] text-muted-foreground"
                                >
                                  <span className="font-semibold text-foreground">
                                    【{ANNOTATION_CATEGORY_LABELS_ZH[ann.category] ?? ann.category}】
                                  </span>
                                  {ann.text}
                                </p>
                              ))}
                              {b.annotations.length > 2 && (
                                <p className="text-[10.5px] text-muted-foreground">
                                  还有 {b.annotations.length - 2} 条批注…
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Per-card action buttons */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onJumpToObservation(b)}
                          className="sm-key text-xs"
                        >
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                          定位原观测
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenAnnotation(b)}
                          className="sm-key text-xs"
                        >
                          <PencilLine className="size-3.5" aria-hidden="true" />
                          批注与标签
                        </button>
                        <button
                          type="button"
                          disabled={deletingBookmarkId === b.id}
                          onClick={() => void handleDeleteBookmarkClick(b.id)}
                          className="sm-key text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                        >
                          {deletingBookmarkId === b.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          )}
                          取消收藏
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="sm-well flex flex-col items-center justify-center gap-2.5 py-12 text-center text-xs text-muted-foreground">
              <Sun className="size-7 text-amber-500/50" aria-hidden="true" />
              <p className="font-medium text-foreground">
                {bookmarks.length === 0
                  ? "还没有收藏任何太阳观测记录"
                  : "没有符合当前筛选条件的收藏记录"}
              </p>
              <p className="max-w-md">
                {bookmarks.length === 0
                  ? "可在多波段总览、全日面检视、活动区表格、日冕洞、SWPC 事件或遥测曲线中点击星标收藏并添加批注。"
                  : "尝试清除搜索词或切换类型、标签筛选条件。"}
              </p>
              {bookmarks.length === 0 ? (
                <button type="button" onClick={onBackToGrid} className="sm-key mt-1">
                  <ArrowLeft className="size-3.5" aria-hidden="true" />
                  返回观测总览挑选样本
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setTypeFilter("all");
                    setTagFilter("all");
                  }}
                  className="sm-key mt-1"
                >
                  重置筛选条件
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: Datasets */}
      {subTab === "datasets" && !activeDatasetId && (
        <div className="space-y-3">
          {datasets.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {datasets.map((ds) => {
                const dateText =
                  ds.date_range.start && ds.date_range.end
                    ? ds.date_range.start === ds.date_range.end
                      ? ds.date_range.start
                      : `${ds.date_range.start} – ${ds.date_range.end}`
                    : "暂无日期";
                return (
                  <article
                    key={ds.id}
                    className="sm-well flex flex-col justify-between gap-3 p-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="truncate text-sm font-bold text-foreground">
                            {ds.name}
                          </h3>
                          <p className="font-mono text-[10.5px] text-muted-foreground">
                            {ds.id}
                          </p>
                        </div>
                        <span className="sm-dock-count shrink-0">
                          {ds.record_count} 记录 · {ds.annotation_count} 批注
                        </span>
                      </div>

                      {ds.research_goal && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-foreground">
                          <span className="font-semibold text-sky-700 dark:text-sky-300">
                            科研目标：
                          </span>
                          {ds.research_goal}
                        </p>
                      )}

                      {ds.description && (
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                          {ds.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono">
                          日期：{dateText}
                        </span>
                        {ds.regions.length > 0 && (
                          <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono">
                            活动区：{ds.regions.slice(0, 4).join(", ")}
                            {ds.regions.length > 4 ? ` 等${ds.regions.length}区` : ""}
                          </span>
                        )}
                      </div>

                      {ds.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {ds.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded border border-border/70 bg-background/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                      <button
                        type="button"
                        onClick={() => setActiveDatasetId(ds.id)}
                        className="sm-key sm-key-primary text-xs"
                      >
                        <Layers className="size-3.5" aria-hidden="true" />
                        查看详情与科研分析
                      </button>
                      <button
                        type="button"
                        disabled={deletingDatasetId === ds.id}
                        onClick={() => void handleDeleteDatasetClick(ds.id)}
                        className="sm-key text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                      >
                        {deletingDatasetId === ds.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        )}
                        删除数据集
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="sm-well flex flex-col items-center justify-center gap-2.5 py-12 text-center text-xs text-muted-foreground">
              <Database className="size-7 text-emerald-500/60" aria-hidden="true" />
              <p className="font-medium text-foreground">尚未创建任何科研数据集</p>
              <p className="max-w-md">
                你可以先收藏多条太阳活动观测记录并撰写批注，再将它们整合物化为结构化科研数据集（自动生成 CSV / JSONL / JSON / README），直接交由金乌 Agent 展开深度分析。
              </p>
              <button
                type="button"
                onClick={() => onOpenCreateDataset()}
                className="sm-key sm-key-primary mt-1"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                创建首个科研数据集
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2 Detail View */}
      {subTab === "datasets" && activeDatasetId && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setActiveDatasetId(null)}
              className="sm-key text-xs"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              返回数据集列表
            </button>

            {datasetDetail && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenEditDataset(datasetDetail)}
                  className="sm-key text-xs"
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  编辑数据集
                </button>
                <button
                  type="button"
                  disabled={deletingDatasetId === datasetDetail.id}
                  onClick={() => void handleDeleteDatasetClick(datasetDetail.id)}
                  className="sm-key text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                >
                  {deletingDatasetId === datasetDetail.id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  )}
                  删除数据集
                </button>
              </div>
            )}
          </div>

          {datasetDetailLoading && !datasetDetail ? (
            <div className="sm-well flex items-center justify-center gap-2 py-14 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              正在加载科研数据集详情…
            </div>
          ) : datasetDetailError && !datasetDetail ? (
            <div className="sm-well space-y-2 p-6 text-center text-xs">
              <p className="font-semibold text-rose-600 dark:text-rose-400">
                加载数据集失败：{datasetDetailError instanceof Error ? datasetDetailError.message : "未知错误"}
              </p>
              <button
                type="button"
                onClick={() => void mutateDatasetDetail()}
                className="sm-key"
              >
                重试
              </button>
            </div>
          ) : datasetDetail ? (
            <>
              {/* Overview & metadata */}
              <div className="sm-well space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-foreground">
                        {datasetDetail.name}
                      </h3>
                      <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                        {datasetDetail.schema_version}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      ID: {datasetDetail.id} · 更新于{" "}
                      {datasetDetail.updated_at.slice(0, 19).replace("T", " ")}
                    </p>
                  </div>

                  {/* Export buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {EXPORT_FORMATS.map(({ format, label }) => (
                      <a
                        key={format}
                        href={datasetExportUrl(datasetDetail.id, format)}
                        download
                        className="sm-key text-xs"
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        {label}
                      </a>
                    ))}
                  </div>
                </div>

                {datasetDetail.research_goal && (
                  <div className="rounded-lg border border-sky-500/25 bg-sky-500/8 px-3 py-2 text-xs leading-relaxed text-foreground">
                    <span className="font-bold text-sky-700 dark:text-sky-300">
                      科研目标：
                    </span>
                    {datasetDetail.research_goal}
                  </div>
                )}

                {datasetDetail.description && (
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                    {datasetDetail.description}
                  </p>
                )}

                {datasetDetail.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {datasetDetail.tags.map((t) => (
                      <span
                        key={t}
                        className="rounded-md border border-border/75 bg-background/70 px-2 py-0.5 text-[11px] font-medium text-foreground"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}

                {/* KPI strip */}
                <div className="sm-kpi-grid">
                  <div className="sm-chassis sm-kpi-card">
                    <div className="text-[11px] text-muted-foreground">观测记录数</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-foreground">
                      {datasetDetail.record_count}
                    </div>
                  </div>
                  <div className="sm-chassis sm-kpi-card">
                    <div className="text-[11px] text-muted-foreground">结构化批注</div>
                    <div className="mt-0.5 font-mono text-base font-bold text-foreground">
                      {datasetDetail.annotation_count}
                    </div>
                  </div>
                  <div className="sm-chassis sm-kpi-card">
                    <div className="text-[11px] text-muted-foreground">观测时间跨度</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {datasetDetail.date_range.start && datasetDetail.date_range.end
                        ? datasetDetail.date_range.start === datasetDetail.date_range.end
                          ? datasetDetail.date_range.start
                          : `${datasetDetail.date_range.start} ~ ${datasetDetail.date_range.end}`
                        : "—"}
                    </div>
                  </div>
                  <div className="sm-chassis sm-kpi-card">
                    <div className="text-[11px] text-muted-foreground">覆盖 NOAA 活动区</div>
                    <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">
                      {datasetDetail.regions.length > 0
                        ? datasetDetail.regions.join(", ")
                        : "全日面 / 综合"}
                    </div>
                  </div>
                </div>

                {/* Local materialized directory path */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/70 px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <FolderOpen
                      className="size-3.5 shrink-0 text-amber-500"
                      aria-hidden="true"
                    />
                    <span className="shrink-0 text-muted-foreground">本地物化目录：</span>
                    <code className="truncate font-mono text-[11px] text-foreground">
                      {datasetDetail.dataset_dir}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyPath(datasetDetail.dataset_dir)}
                    className="sm-key min-h-6 px-2 text-[11px]"
                  >
                    {copiedPath ? (
                      <Check className="size-3 text-emerald-600" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    {copiedPath ? "已复制" : "复制路径"}
                  </button>
                </div>
              </div>

              {/* Jinwu Research Prompt & CTA */}
              <div className="sm-chassis space-y-3 border-sky-500/25 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Flask className="size-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    金乌科研对话联动分析
                  </h4>
                  <span className="text-[11px] text-muted-foreground">
                    自动注入数据集目录、样本清单与结构化批注上下文
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {PRESET_RESEARCH_PROMPTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCustomQuestion(preset)}
                      className="sm-key min-h-6.5 px-2.5 text-[11px]"
                    >
                      <Sparkles className="size-3 text-amber-500" aria-hidden="true" />
                      {preset}
                    </button>
                  ))}
                </div>

                <textarea
                  value={customQuestion}
                  onChange={(e) => setCustomQuestion(e.target.value)}
                  rows={2}
                  placeholder="输入补充研究问题或分析要求（可选，留空将按数据集科研目标与全部批注展开全面分析）…"
                  aria-label="补充研究问题"
                  className="sm-input h-auto w-full resize-y px-3 py-2 text-xs leading-relaxed"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <FileText className="size-3.5" aria-hidden="true" />
                    物化文件：{datasetDetail.files.manifest} · {datasetDetail.files.records_csv} ·{" "}
                    {datasetDetail.files.records_jsonl} · {datasetDetail.files.annotations} ·{" "}
                    {datasetDetail.files.readme}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onStartResearch(datasetDetail, customQuestion.trim() || undefined)
                    }
                    className="sm-key sm-key-primary px-3.5 text-xs"
                  >
                    <Send className="size-3.5" aria-hidden="true" />
                    发起金乌科研分析
                  </button>
                </div>
              </div>

              {/* Dataset records & annotations */}
              <div className="space-y-2.5">
                <h4 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  <BookMarked className="size-3.5 text-amber-500" aria-hidden="true" />
                  数据集收录观测记录与批注明细（{datasetDetail.records.length}）
                </h4>

                {datasetDetail.records.length > 0 ? (
                  <div className="grid gap-2.5">
                    {datasetDetail.records.map((rec, index) => {
                      const metaEntries = Object.entries(rec.metadata ?? {}).filter(
                        ([, v]) => v !== null && v !== undefined && v !== ""
                      );
                      return (
                        <article
                          key={`${rec.id}-${index}`}
                          className="rounded-xl border border-border/75 bg-background/60 p-3.5 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10.5px] font-bold text-muted-foreground">
                                  #{index + 1}
                                </span>
                                <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:text-sky-300">
                                  {RECORD_TYPE_LABELS_ZH[rec.record_type] ?? rec.record_type}
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {formatChineseDate(rec.date)}
                                </span>
                                {rec.region && (
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-foreground">
                                    NOAA {rec.region}
                                  </span>
                                )}
                                {rec.instrument && (
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                                    {rec.instrument}
                                  </span>
                                )}
                              </div>

                              <h5 className="font-bold text-foreground">{rec.title}</h5>

                              {rec.note && (
                                <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">
                                  {rec.note}
                                </p>
                              )}

                              {rec.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {rec.tags.map((t) => (
                                    <span
                                      key={t}
                                      className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
                                    >
                                      #{t}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {metaEntries.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {metaEntries.slice(0, 8).map(([k, v]) => (
                                    <span
                                      key={k}
                                      className="rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                                    >
                                      {k}:{" "}
                                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {rec.annotations.length > 0 && (
                                <ul className="space-y-1.5 border-l-2 border-amber-500/40 pl-3 pt-1">
                                  {rec.annotations.map((ann) => (
                                    <li key={ann.id} className="space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                          className={cn(
                                            "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                                            CATEGORY_BADGE_CLASS[ann.category] ??
                                              CATEGORY_BADGE_CLASS.observation
                                          )}
                                        >
                                          {ANNOTATION_CATEGORY_LABELS_ZH[ann.category] ??
                                            ann.category}
                                        </span>
                                        {ann.tags.map((t) => (
                                          <span
                                            key={t}
                                            className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground"
                                          >
                                            #{t}
                                          </span>
                                        ))}
                                      </div>
                                      <p className="whitespace-pre-wrap text-foreground">
                                        {ann.text}
                                      </p>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => onJumpToObservation(rec)}
                              className="sm-key shrink-0 text-xs"
                            >
                              <ExternalLink className="size-3.5" aria-hidden="true" />
                              定位原观测
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="sm-well py-8 text-center text-xs text-muted-foreground">
                    该数据集当前未包含观测记录，可点击右上角「编辑数据集」添加收藏样本。
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
