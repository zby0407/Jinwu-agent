"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Database,
  Flask,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Tag,
  X,
} from "@/components/kubai-icons";
import {
  RECORD_TYPE_LABELS_ZH,
  SOLAR_PRESET_TAGS,
  createSolarDataset,
  updateSolarDataset,
  type SolarObservationBookmark,
  type SolarResearchDatasetDetail,
} from "@/lib/solarCollections";
import { formatChineseDate } from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

export type SolarDatasetDialogProps = {
  open: boolean;
  bookmarks: SolarObservationBookmark[];
  initialSelectedIds?: string[];
  editingDataset?: SolarResearchDatasetDetail | null;
  onClose: () => void;
  onSaved: (dataset: SolarResearchDatasetDetail) => void;
};

const RESEARCH_TEMPLATES: {
  label: string;
  goal: string;
  description: string;
  tags: string[];
}[] = [
  {
    label: "耀斑前兆磁场演化对比",
    goal: "对比分析目标活动区在强耀斑爆发前后的光球磁场复杂度（βγδ 演化、磁通浮现与磁剪切增强）与极紫外增亮前兆特征。",
    description:
      "收录爆发前兆阶段与峰值阶段的多波段磁图、AIA 高温通道图像及 SWPC X 射线事件记录，用于强耀斑触发机制与前兆判据研究。",
    tags: ["强耀斑候选", "βγδ复杂磁场", "磁剪切演化"],
  },
  {
    label: "多波段活动区演化分析",
    goal: "追踪活动区从光球（HMI/MDI 连续谱与磁图）经色球（Hα/304 Å）至日冕（AIA 171/193/94 Å）的跨大气层耦合演化过程。",
    description:
      "整合同一活动区跨日期的多波段观测图像与定量批注，梳理黑子群面积、黑子数与日冕环系重构之间的时序演化。",
    tags: ["磁通浮现", "暗条活动", "事件对比样本"],
  },
  {
    label: "冕洞与高速太阳风关联分析",
    goal: "评估日冕洞面积、磁通密度及中心位置与随后到达地球轨道的 ACE 高速太阳风流及地磁扰动之间的定量对应关系。",
    description:
      "汇总 CHIMERA 日冕洞分割参数与 ACE 等离子体/行星际磁场遥测样本，支持重现性高速流与共转相互作用区分析。",
    tags: ["日冕洞高速流", "事件对比样本"],
  },
];

function parseTagInput(raw: string): string[] {
  return raw
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function uniqueTags(tags: string[]): string[] {
  return Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
}

export function SolarDatasetDialog({
  open,
  bookmarks,
  initialSelectedIds,
  editingDataset,
  onClose,
  onSaved,
}: SolarDatasetDialogProps) {
  const [name, setName] = useState("");
  const [researchGoal, setResearchGoal] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingDataset) {
      setName(editingDataset.name);
      setResearchGoal(editingDataset.research_goal ?? "");
      setDescription(editingDataset.description ?? "");
      setTags(editingDataset.tags ?? []);
      setSelectedIds(editingDataset.bookmark_ids ?? []);
    } else {
      setName("");
      setResearchGoal("");
      setDescription("");
      setTags([]);
      setSelectedIds(initialSelectedIds ? [...initialSelectedIds] : []);
    }
    setCustomTagInput("");
    setSearchQuery("");
    setErrorMsg(null);
  }, [open, editingDataset, initialSelectedIds]);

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

  const selectableBookmarks = useMemo(() => {
    const map = new Map<string, SolarObservationBookmark>();
    for (const b of bookmarks) {
      map.set(b.id, b);
    }
    if (editingDataset) {
      for (const rec of editingDataset.records ?? []) {
        if (!map.has(rec.id)) map.set(rec.id, rec);
      }
    }
    return Array.from(map.values());
  }, [bookmarks, editingDataset]);

  const filteredBookmarks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return selectableBookmarks;
    return selectableBookmarks.filter((b) => {
      const hay = [
        b.title,
        b.date,
        b.region ?? "",
        b.instrument ?? "",
        b.coronal_hole ?? "",
        b.event_id ?? "",
        b.note,
        b.tags.join(" "),
        RECORD_TYPE_LABELS_ZH[b.record_type] ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [selectableBookmarks, searchQuery]);

  if (!open) return null;

  const selectedSet = new Set(selectedIds);

  const toggleBookmarkId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredBookmarks) {
        next.add(item.id);
      }
      return Array.from(next);
    });
  };

  const handleClearSelection = () => {
    setSelectedIds([]);
  };

  const handleApplyTemplate = (tpl: (typeof RESEARCH_TEMPLATES)[number]) => {
    setResearchGoal(tpl.goal);
    if (!description.trim()) setDescription(tpl.description);
    setTags((prev) => uniqueTags([...prev, ...tpl.tags]));
    if (!name.trim()) setName(tpl.label);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg("请填写数据集名称");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const saved = editingDataset
        ? await updateSolarDataset(editingDataset.id, {
            name: trimmedName,
            research_goal: researchGoal.trim(),
            description: description.trim(),
            tags,
            bookmark_ids: selectedIds,
          })
        : await createSolarDataset({
            name: trimmedName,
            research_goal: researchGoal.trim(),
            description: description.trim(),
            tags,
            bookmark_ids: selectedIds,
          });
      onSaved(saved);
      toast.success(
        editingDataset ? `已更新数据集「${saved.name}」` : `已创建数据集「${saved.name}」`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存科研数据集失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="sm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={editingDataset ? "编辑科研数据集" : "创建科研数据集"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sm-chassis sm-modal max-w-[780px]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h2 className="text-sm font-bold text-foreground">
              {editingDataset ? "编辑科研数据集" : "创建科研数据集"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className="sm-key px-2"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Form body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            {/* Dataset name */}
            <div className="space-y-1.5">
              <label htmlFor="sm-dataset-name" className="block font-semibold text-foreground">
                数据集名称 <span className="text-rose-500">*</span>
              </label>
              <input
                id="sm-dataset-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="例如：AR 13664 X级耀斑前兆多波段演化数据集"
                className="sm-input w-full px-3 text-xs"
                required
              />
            </div>

            {/* Research goal + templates */}
            <div className="sm-well space-y-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="sm-dataset-goal"
                  className="flex items-center gap-1.5 font-semibold text-foreground"
                >
                  <Flask className="size-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  科研目标（供金乌 Agent 深度分析对齐）
                </label>
                <span className="text-[11px] text-muted-foreground">快速填入科研模板：</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {RESEARCH_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => handleApplyTemplate(tpl)}
                    className="sm-key min-h-6.5 px-2.5 text-[11px]"
                  >
                    <Sparkles className="size-3 text-amber-500" aria-hidden="true" />
                    {tpl.label}
                  </button>
                ))}
              </div>

              <textarea
                id="sm-dataset-goal"
                value={researchGoal}
                onChange={(e) => setResearchGoal(e.target.value)}
                rows={2}
                placeholder="描述你希望通过这组样本回答的核心太阳物理问题或验证的假设…"
                className="sm-input h-auto w-full resize-y px-3 py-2 text-xs leading-relaxed"
              />
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <label htmlFor="sm-dataset-desc" className="block font-semibold text-foreground">
                数据集说明
              </label>
              <textarea
                id="sm-dataset-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                placeholder="记录样本筛选标准、时间窗口、波段覆盖说明等…"
                className="sm-input h-auto w-full resize-y px-3 py-2 text-xs leading-relaxed"
              />
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Tag className="size-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  主题标签
                </span>
                <span className="text-[11px] text-muted-foreground">{tags.length} 个已选</span>
              </div>

              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:border-sky-400/30 dark:bg-sky-400/15 dark:text-sky-200"
                    >
                      #{t}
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
                  placeholder="输入自定义标签（逗号或空格分隔）"
                  aria-label="新增数据集标签"
                  className="sm-input min-w-0 flex-1 px-2.5 text-xs"
                />
                <button type="button" onClick={handleAddCustomTags} className="sm-key px-2.5 text-xs">
                  <Plus className="size-3.5" aria-hidden="true" />
                  添加
                </button>
              </div>
            </div>

            {/* Bookmark selection */}
            <div className="sm-well space-y-2.5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-foreground">
                  选择纳入的收藏观测记录（已选 {selectedIds.length} / {selectableBookmarks.length}）
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    disabled={filteredBookmarks.length === 0}
                    className="sm-key min-h-6 px-2 text-[11px]"
                  >
                    全选筛选结果
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={selectedIds.length === 0}
                    className="sm-key min-h-6 px-2 text-[11px]"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="按标题、日期、NOAA 活动区号、波段或标签筛选收藏记录…"
                  aria-label="筛选收藏记录"
                  className="sm-input w-full pl-8 pr-3 text-xs"
                />
              </div>

              {filteredBookmarks.length > 0 ? (
                <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {filteredBookmarks.map((b) => {
                    const checked = selectedSet.has(b.id);
                    return (
                      <li key={b.id}>
                        <label
                          className={cn(
                            "flex cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 transition-colors",
                            checked
                              ? "border-sky-500/45 bg-sky-500/8 dark:border-sky-400/40 dark:bg-sky-400/10"
                              : "border-border/70 bg-background/70 hover:border-border"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBookmarkId(b.id)}
                            className="mt-0.5 size-3.5 accent-sky-600"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                                {RECORD_TYPE_LABELS_ZH[b.record_type] ?? b.record_type}
                              </span>
                              <span className="font-mono text-[10.5px] text-muted-foreground">
                                {formatChineseDate(b.date)}
                              </span>
                              {b.region && (
                                <span className="font-mono text-[10.5px] font-semibold text-sky-700 dark:text-sky-300">
                                  NOAA {b.region}
                                </span>
                              )}
                              {b.annotations.length > 0 && (
                                <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                  {b.annotations.length} 条批注
                                </span>
                              )}
                            </div>
                            <div className="truncate font-medium text-foreground">{b.title}</div>
                            {b.note && (
                              <p className="line-clamp-1 text-[11px] text-muted-foreground">
                                {b.note}
                              </p>
                            )}
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-5 text-center text-xs text-muted-foreground">
                  {selectableBookmarks.length === 0
                    ? "暂无已收藏观测记录。可先创建空数据集并在观测页面逐条加入，或先收藏观测记录。"
                    : "未找到匹配的收藏记录。"}
                </p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-border/70 px-4 py-3">
            <button type="button" onClick={onClose} className="sm-key text-xs">
              取消
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="sm-key sm-key-primary text-xs"
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check className="size-3.5" aria-hidden="true" />
              )}
              {editingDataset ? "保存数据集变更" : "创建并物化数据集"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
