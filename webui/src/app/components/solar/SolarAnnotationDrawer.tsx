"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BookMarked,
  Check,
  Database,
  Loader2,
  Pencil,
  PencilLine,
  Plus,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from "@/components/kubai-icons";
import {
  ANNOTATION_CATEGORY_LABELS_ZH,
  RECORD_TYPE_LABELS_ZH,
  SOLAR_PRESET_TAGS,
  addSolarAnnotation,
  buildBookmarkResearchPrompt,
  deleteSolarAnnotation,
  deleteSolarBookmark,
  makeRecordKey,
  updateSolarAnnotation,
  updateSolarBookmark,
  upsertSolarBookmark,
  type CreateBookmarkInput,
  type SolarAnnotation,
  type SolarAnnotationCategory,
  type SolarObservationBookmark,
  type SolarResearchDataset,
} from "@/lib/solarCollections";
import type { ResearchDraft } from "@/lib/solarData";
import { formatChineseDate, type SolarTelemetryResponse } from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export type SolarAnnotationDrawerProps = {
  open: boolean;
  target: CreateBookmarkInput | null;
  live?: SolarTelemetryResponse["live"];
  existingBookmark: SolarObservationBookmark | null;
  datasets: SolarResearchDataset[];
  onClose: () => void;
  onSaved: (bookmark: SolarObservationBookmark) => void;
  onDeleted: (bookmarkId: string) => void;
  onAddToDataset: (datasetId: string, bookmarkId: string) => Promise<void>;
  onCreateDatasetFromBookmark: (bookmarkId: string) => void;
  onAskJinwu?: (draft: ResearchDraft) => void;
};

const ANNOTATION_CATEGORIES: SolarAnnotationCategory[] = [
  "observation",
  "hypothesis",
  "anomaly",
  "measurement",
  "todo",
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

function parseTagInput(raw: string): string[] {
  return raw
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function uniqueTags(tags: string[]): string[] {
  return Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
}

export function SolarAnnotationDrawer({
  open,
  target,
  live,
  existingBookmark,
  datasets,
  onClose,
  onSaved,
  onDeleted,
  onAddToDataset,
  onCreateDatasetFromBookmark,
  onAskJinwu,
}: SolarAnnotationDrawerProps) {
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState("");

  const [newAnnCategory, setNewAnnCategory] = useState<SolarAnnotationCategory>("observation");
  const [newAnnText, setNewAnnText] = useState("");
  const [newAnnTagsInput, setNewAnnTagsInput] = useState("");

  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingAnnCategory, setEditingAnnCategory] =
    useState<SolarAnnotationCategory>("observation");
  const [editingAnnText, setEditingAnnText] = useState("");
  const [editingAnnTagsInput, setEditingAnnTagsInput] = useState("");

  const [selectedDatasetId, setSelectedDatasetId] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effective = existingBookmark ?? target;
  const targetKey = effective
    ? existingBookmark?.record_key ??
      target?.record_key ??
      makeRecordKey({
        record_type: effective.record_type,
        date: effective.date,
        region: effective.region,
        instrument: effective.instrument,
        coronal_hole: effective.coronal_hole,
        event_id: effective.event_id,
      })
    : "";

  useEffect(() => {
    if (!open) return;
    setNote(existingBookmark?.note ?? target?.note ?? "");
    setTags(existingBookmark?.tags ?? target?.tags ?? []);
    setCustomTagInput("");
    setNewAnnCategory("observation");
    setNewAnnText("");
    setNewAnnTagsInput("");
    setEditingAnnId(null);
    setErrorMsg(null);
  }, [
    open,
    existingBookmark?.id,
    existingBookmark?.updated_at,
    existingBookmark?.note,
    existingBookmark?.tags,
    targetKey,
    target,
  ]);

  useEffect(() => {
    if (datasets.length === 0) {
      setSelectedDatasetId("");
      return;
    }
    if (!selectedDatasetId || !datasets.some((d) => d.id === selectedDatasetId)) {
      const unjoined = existingBookmark
        ? datasets.find((d) => !d.bookmark_ids.includes(existingBookmark.id))
        : datasets[0];
      setSelectedDatasetId((unjoined ?? datasets[0]).id);
    }
  }, [datasets, existingBookmark, selectedDatasetId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const containingDatasetIds = useMemo(() => {
    if (!existingBookmark) return new Set<string>();
    return new Set(
      datasets
        .filter((d) => d.bookmark_ids.includes(existingBookmark.id))
        .map((d) => d.id)
    );
  }, [datasets, existingBookmark]);

  if (!open || !effective) return null;

  const ensureBookmarked = async (): Promise<SolarObservationBookmark> => {
    if (existingBookmark) return existingBookmark;
    if (!target) {
      throw new Error("缺少观测记录目标信息");
    }
    const created = await upsertSolarBookmark({
      ...target,
      note,
      tags,
    });
    onSaved(created);
    return created;
  };

  const handleToggleTag = (tag: string) => {
    setTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleAddCustomTags = () => {
    const parsed = parseTagInput(customTagInput);
    if (parsed.length === 0) return;
    setTags((prev) => uniqueTags([...prev, ...parsed]));
    setCustomTagInput("");
  };

  const handleSaveBookmark = async () => {
    setBusyAction("save-bookmark");
    setErrorMsg(null);
    try {
      let saved: SolarObservationBookmark;
      if (existingBookmark) {
        saved = await updateSolarBookmark(existingBookmark.id, { note, tags });
      } else if (target) {
        saved = await upsertSolarBookmark({ ...target, note, tags });
      } else {
        throw new Error("缺少观测记录目标信息");
      }
      onSaved(saved);
      toast.success(existingBookmark ? "已更新收藏备注与标签" : "已收藏该观测记录");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存收藏失败";
      setErrorMsg(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteBookmark = async () => {
    if (!existingBookmark) return;
    setBusyAction("delete-bookmark");
    setErrorMsg(null);
    try {
      await deleteSolarBookmark(existingBookmark.id);
      onDeleted(existingBookmark.id);
      toast.success("已取消收藏");
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "取消收藏失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddAnnotation = async () => {
    const text = newAnnText.trim();
    if (!text) return;
    setBusyAction("add-annotation");
    setErrorMsg(null);
    try {
      const bookmark = await ensureBookmarked();
      const updated = await addSolarAnnotation(bookmark.id, {
        text,
        category: newAnnCategory,
        tags: uniqueTags(parseTagInput(newAnnTagsInput)),
      });
      onSaved(updated);
      setNewAnnText("");
      setNewAnnTagsInput("");
      toast.success("已添加结构化批注");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "添加批注失败");
    } finally {
      setBusyAction(null);
    }
  };

  const startEditingAnnotation = (ann: SolarAnnotation) => {
    setEditingAnnId(ann.id);
    setEditingAnnCategory(ann.category);
    setEditingAnnText(ann.text);
    setEditingAnnTagsInput(ann.tags.join(", "));
  };

  const handleSaveEditedAnnotation = async (annotationId: string) => {
    if (!existingBookmark) return;
    const text = editingAnnText.trim();
    if (!text) return;
    setBusyAction(`edit-ann:${annotationId}`);
    setErrorMsg(null);
    try {
      const updated = await updateSolarAnnotation(existingBookmark.id, annotationId, {
        text,
        category: editingAnnCategory,
        tags: uniqueTags(parseTagInput(editingAnnTagsInput)),
      });
      onSaved(updated);
      setEditingAnnId(null);
      toast.success("已更新批注");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "更新批注失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAnnotation = async (annotationId: string) => {
    if (!existingBookmark) return;
    setBusyAction(`del-ann:${annotationId}`);
    setErrorMsg(null);
    try {
      const updated = await deleteSolarAnnotation(existingBookmark.id, annotationId);
      onSaved(updated);
      if (editingAnnId === annotationId) setEditingAnnId(null);
      toast.success("已删除批注");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除批注失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleJoinDataset = async () => {
    if (!selectedDatasetId) return;
    setBusyAction("join-dataset");
    setErrorMsg(null);
    try {
      const bookmark = await ensureBookmarked();
      await onAddToDataset(selectedDatasetId, bookmark.id);
      toast.success("已加入所选科研数据集");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加入数据集失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateDataset = async () => {
    setBusyAction("create-dataset");
    setErrorMsg(null);
    try {
      const bookmark = await ensureBookmarked();
      onCreateDatasetFromBookmark(bookmark.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "准备创建数据集失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleAskJinwu = () => {
    if (!onAskJinwu) return;
    const synthetic: SolarObservationBookmark = existingBookmark ?? {
      id: "draft",
      record_key: targetKey,
      record_type: effective.record_type,
      date: effective.date,
      title: effective.title,
      region: effective.region ?? null,
      instrument: effective.instrument ?? null,
      coronal_hole: effective.coronal_hole ?? null,
      event_id: effective.event_id ?? null,
      asset: effective.asset ?? null,
      metadata: effective.metadata ?? {},
      note,
      tags,
      annotations: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    onAskJinwu(buildBookmarkResearchPrompt(synthetic, live));
  };

  const annotations = existingBookmark?.annotations ?? [];
  const isAlreadyInSelectedDataset =
    Boolean(selectedDatasetId) && containingDatasetIds.has(selectedDatasetId);

  return (
    <div
      className="sm-drawer-backdrop fixed inset-0 z-60 flex justify-end bg-slate-950/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="观测记录收藏与批注"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-drawer flex h-full w-full max-w-[540px] flex-col overflow-hidden rounded-none border-y-0 border-r-0 sm:rounded-l-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3.5">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                <BookMarked className="size-3" aria-hidden="true" />
                {RECORD_TYPE_LABELS_ZH[effective.record_type]}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {formatChineseDate(effective.date)}
              </span>
              {effective.region && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                  NOAA {effective.region}
                </span>
              )}
              {effective.instrument && (
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {effective.instrument}
                </span>
              )}
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                  existingBookmark
                    ? "bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300"
                    : "bg-muted text-muted-foreground"
                )}
              >
                <Star className="size-3" aria-hidden="true" />
                {existingBookmark ? "已收藏" : "未收藏"}
              </span>
            </div>
            <h2 className="text-sm font-bold leading-snug text-foreground">
              {effective.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="sm-key shrink-0 px-2"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Quick actions strip */}
        {(onAskJinwu || existingBookmark) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2">
            {onAskJinwu ? (
              <button
                type="button"
                onClick={handleAskJinwu}
                className="sm-key sm-key-primary text-xs"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                使用金乌分析此记录
              </button>
            ) : (
              <span />
            )}
            {existingBookmark && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDeleteBookmark()}
                className="sm-key text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
              >
                {busyAction === "delete-bookmark" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" aria-hidden="true" />
                )}
                取消收藏
              </button>
            )}
          </div>
        )}

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          {/* Section 1: Overall Note & Tags */}
          <section className="sm-well space-y-3 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Tag className="size-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                研究备注与标签
              </h3>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {tags.length} 个标签
              </span>
            </div>

            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="记录该观测样本的关键现象、磁结构特征或分析线索…"
              aria-label="研究备注"
              className="sm-input h-auto w-full resize-y px-2.5 py-2 text-xs leading-relaxed"
            />

            {/* Active tags */}
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-200"
                  >
                    <span>#{t}</span>
                    <button
                      type="button"
                      onClick={() => handleToggleTag(t)}
                      aria-label={`移除标签 ${t}`}
                      className="rounded p-0.5 hover:bg-sky-500/20"
                    >
                      <X className="size-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Preset tag pills */}
            <div className="space-y-1.5">
              <p className="text-[11px] text-muted-foreground">常用太阳物理标签（点击切换）：</p>
              <div className="flex flex-wrap gap-1">
                {SOLAR_PRESET_TAGS.map((preset) => {
                  const active = tags.includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleToggleTag(preset)}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                        active
                          ? "border-sky-600/45 bg-sky-600/15 font-semibold text-sky-800 dark:border-sky-400/45 dark:bg-sky-400/20 dark:text-sky-200"
                          : "border-border/70 bg-background/70 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {active ? "✓ " : "+ "}
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom tag input */}
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomTags();
                  }
                }}
                placeholder="自定义标签（逗号或空格分隔）"
                aria-label="自定义标签"
                className="sm-input min-w-0 flex-1 px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCustomTags}
                className="sm-key px-2.5 text-xs"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                添加
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleSaveBookmark()}
                className="sm-key sm-key-primary text-xs"
              >
                {busyAction === "save-bookmark" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" aria-hidden="true" />
                )}
                {existingBookmark ? "保存备注与标签" : "收藏并保存备注"}
              </button>
            </div>
          </section>

          {/* Section 2: Structured Annotations */}
          <section className="sm-chassis space-y-3 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <PencilLine className="size-3.5 text-amber-500" aria-hidden="true" />
                结构化科研批注
              </h3>
              <span className="sm-dock-count">{annotations.length} 条</span>
            </div>

            {/* Add new annotation form */}
            <div className="sm-well space-y-2.5 p-3">
              <div className="flex flex-wrap gap-1" role="group" aria-label="批注类型">
                {ANNOTATION_CATEGORIES.map((cat) => {
                  const active = newAnnCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setNewAnnCategory(cat)}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                        active
                          ? CATEGORY_BADGE_CLASS[cat]
                          : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {ANNOTATION_CATEGORY_LABELS_ZH[cat]}
                    </button>
                  );
                })}
              </div>

              <textarea
                value={newAnnText}
                onChange={(e) => setNewAnnText(e.target.value)}
                rows={2}
                placeholder={`填写${ANNOTATION_CATEGORY_LABELS_ZH[newAnnCategory]}内容（若尚未收藏将自动收藏此记录）…`}
                aria-label="新增批注内容"
                className="sm-input h-auto w-full resize-y px-2.5 py-1.5 text-xs"
              />

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={newAnnTagsInput}
                  onChange={(e) => setNewAnnTagsInput(e.target.value)}
                  placeholder="批注标签（可选，逗号分隔）"
                  aria-label="新增批注标签"
                  className="sm-input min-w-0 flex-1 px-2.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!newAnnText.trim() || busyAction !== null}
                  onClick={() => void handleAddAnnotation()}
                  className="sm-key sm-key-primary text-xs"
                >
                  {busyAction === "add-annotation" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plus className="size-3.5" aria-hidden="true" />
                  )}
                  添加批注
                </button>
              </div>
            </div>

            {/* Existing annotations list */}
            {annotations.length > 0 ? (
              <ul className="space-y-2">
                {annotations.map((ann) => {
                  const isEditing = editingAnnId === ann.id;
                  return (
                    <li
                      key={ann.id}
                      className="rounded-lg border border-border/75 bg-background/60 p-2.5 text-xs"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-1">
                            {ANNOTATION_CATEGORIES.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                aria-pressed={editingAnnCategory === cat}
                                onClick={() => setEditingAnnCategory(cat)}
                                className={cn(
                                  "rounded-md border px-2 py-0.5 text-[10.5px] font-medium",
                                  editingAnnCategory === cat
                                    ? CATEGORY_BADGE_CLASS[cat]
                                    : "border-border/60 text-muted-foreground"
                                )}
                              >
                                {ANNOTATION_CATEGORY_LABELS_ZH[cat]}
                              </button>
                            ))}
                          </div>
                          <textarea
                            value={editingAnnText}
                            onChange={(e) => setEditingAnnText(e.target.value)}
                            rows={2}
                            aria-label="编辑批注内容"
                            className="sm-input h-auto w-full resize-y px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            value={editingAnnTagsInput}
                            onChange={(e) => setEditingAnnTagsInput(e.target.value)}
                            placeholder="标签（逗号分隔）"
                            aria-label="编辑批注标签"
                            className="sm-input w-full px-2.5 text-xs"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingAnnId(null)}
                              className="sm-key text-xs"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={!editingAnnText.trim() || busyAction !== null}
                              onClick={() => void handleSaveEditedAnnotation(ann.id)}
                              className="sm-key sm-key-primary text-xs"
                            >
                              {busyAction === `edit-ann:${ann.id}` ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Check className="size-3" />
                              )}
                              保存
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  "rounded border px-1.5 py-0.5 text-[10.5px] font-semibold",
                                  CATEGORY_BADGE_CLASS[ann.category] ?? CATEGORY_BADGE_CLASS.observation
                                )}
                              >
                                {ANNOTATION_CATEGORY_LABELS_ZH[ann.category] ?? ann.category}
                              </span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {ann.updated_at.slice(0, 16).replace("T", " ")}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label="编辑批注"
                                onClick={() => startEditingAnnotation(ann)}
                                className="sm-key min-h-6 px-1.5 text-[11px]"
                              >
                                <Pencil className="size-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="删除批注"
                                disabled={busyAction !== null}
                                onClick={() => void handleDeleteAnnotation(ann.id)}
                                className="sm-key min-h-6 px-1.5 text-[11px] text-rose-600 dark:text-rose-400"
                              >
                                {busyAction === `del-ann:${ann.id}` ? (
                                  <Loader2 className="size-3 animate-spin" />
                                ) : (
                                  <Trash2 className="size-3" />
                                )}
                              </button>
                            </div>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed text-foreground">
                            {ann.text}
                          </p>
                          {ann.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {ann.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-2 text-center text-xs text-muted-foreground">
                暂无结构化批注，可在上方添加观测现象、物理假设或定量测量记录。
              </p>
            )}
          </section>

          {/* Section 3: Add to / Create Research Dataset */}
          <section className="sm-well space-y-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Database className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                纳入科研数据集
              </h3>
              {containingDatasetIds.size > 0 && (
                <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  已属 {containingDatasetIds.size} 个数据集
                </span>
              )}
            </div>

            {datasets.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={selectedDatasetId}
                  onChange={(e) => setSelectedDatasetId(e.target.value)}
                  aria-label="选择目标科研数据集"
                  className="sm-input min-w-0 flex-1 px-2.5 text-xs"
                >
                  {datasets.map((ds) => {
                    const joined = containingDatasetIds.has(ds.id);
                    return (
                      <option key={ds.id} value={ds.id}>
                        {ds.name}（{ds.record_count} 条{joined ? " · 已加入" : ""}）
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  disabled={!selectedDatasetId || isAlreadyInSelectedDataset || busyAction !== null}
                  onClick={() => void handleJoinDataset()}
                  className="sm-key text-xs"
                >
                  {busyAction === "join-dataset" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : isAlreadyInSelectedDataset ? (
                    <Check className="size-3.5 text-emerald-600" />
                  ) : (
                    <Plus className="size-3.5" />
                  )}
                  {isAlreadyInSelectedDataset ? "已在其中" : "加入数据集"}
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] text-muted-foreground">
                当前尚无科研数据集，可基于此观测记录立即创建。
              </p>
            )}

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleCreateDataset()}
              className="sm-key w-full justify-center text-xs"
            >
              {busyAction === "create-dataset" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Plus className="size-3.5" aria-hidden="true" />
              )}
              基于此记录新建科研数据集
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
