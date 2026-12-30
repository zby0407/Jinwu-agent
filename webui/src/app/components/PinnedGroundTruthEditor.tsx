"use client";

import { useEffect, useState } from "react";
import {
  BookMarked,
  BookOpen,
  Database,
  FileCode,
  FileText,
  FolderOpen,
  LoaderCircle as Loader2,
  Pin,
  Search,
  Sparkles,
} from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  formatBytes,
  PINNED_KIND_LABELS,
  searchProjectKbCandidates,
  type KbPaperCandidate,
  type KbWikiCandidate,
  type PinnedGroundTruthItem,
  type PinnedGroundTruthKind,
  type PinnedGroundTruthMode,
  type PinnedOnDemandMeta,
  type ProjectSharedFile,
} from "@/lib/projectHome";

export interface PinnedItemDraft {
  id?: string;
  kind: PinnedGroundTruthKind;
  mode: PinnedGroundTruthMode;
  ref_code: string;
  title: string;
  summary: string;
  content: string;
  source_path: string;
  source_id: string;
  on_demand_meta: PinnedOnDemandMeta;
}

const KIND_OPTIONS: Array<{
  value: PinnedGroundTruthKind;
  label: string;
  hint: string;
  icon: typeof BookMarked;
}> = [
  {
    value: "anchor_paper",
    label: "锚点论文 (R#)",
    hint: "关键基准论文、定义与指标出处",
    icon: BookMarked,
  },
  {
    value: "baseline_table",
    label: "基线指标表",
    hint: "Markdown 指标对照表与验证协议",
    icon: FileCode,
  },
  {
    value: "data_dictionary",
    label: "数据字典",
    hint: "字段定义、单位、缺失值与切分口径",
    icon: Database,
  },
  {
    value: "project_file",
    label: "项目共享文件",
    hint: "引用 /project/ 下的共享规范或表",
    icon: FolderOpen,
  },
  {
    value: "note",
    label: "基准摘录",
    hint: "内联实验结论、公式或硬约束摘录",
    icon: FileText,
  },
];

export function PinnedGroundTruthEditor({
  saving,
  projectId,
  nextRefCode,
  editingItem,
  projectFiles,
  onCancel,
  onSave,
}: {
  saving: boolean;
  projectId: string;
  nextRefCode: string;
  editingItem: PinnedGroundTruthItem | null;
  projectFiles: ProjectSharedFile[];
  onCancel: () => void;
  onSave: (draft: PinnedItemDraft) => Promise<void>;
}) {
  const isEditing = editingItem !== null;
  const [sourceTab, setSourceTab] = useState<"manual" | "kb" | "files">(
    "manual"
  );
  const [kind, setKind] = useState<PinnedGroundTruthKind>(editingItem?.kind ?? "anchor_paper");
  const [mode, setMode] = useState<PinnedGroundTruthMode>(editingItem?.mode ?? "pinned");
  const [refCode, setRefCode] = useState(editingItem?.ref_code ?? (nextRefCode || "R1"));
  const [title, setTitle] = useState(editingItem?.title ?? "");
  const [summary, setSummary] = useState(editingItem?.summary ?? "");
  const [content, setContent] = useState(editingItem?.content ?? "");
  const [sourcePath, setSourcePath] = useState(editingItem?.source_path ?? "");
  const [sourceId, setSourceId] = useState(editingItem?.source_id ?? "");
  const [onDemandMeta, setOnDemandMeta] = useState<PinnedOnDemandMeta>(
    editingItem?.on_demand_meta ?? { pool: "literature" }
  );
  const [error, setError] = useState<string | null>(null);

  const [kbQuery, setKbQuery] = useState("");
  const [kbLoading, setKbLoading] = useState(false);
  const [kbPapers, setKbPapers] = useState<KbPaperCandidate[]>([]);
  const [kbWiki, setKbWiki] = useState<KbWikiCandidate[]>([]);

  useEffect(() => {
    if (sourceTab !== "kb") return;
    let cancelled = false;
    setKbLoading(true);
    const timer = window.setTimeout(() => {
      void searchProjectKbCandidates(projectId, kbQuery, 12)
        .then((res) => {
          if (cancelled) return;
          setKbPapers(res.papers ?? []);
          setKbWiki(res.wiki_entries ?? []);
        })
        .catch(() => {
          if (cancelled) return;
          setKbPapers([]);
          setKbWiki([]);
        })
        .finally(() => {
          if (!cancelled) setKbLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [kbQuery, projectId, sourceTab]);

  const pickPaper = (paper: KbPaperCandidate) => {
    setKind("anchor_paper");
    setRefCode(refCode || nextRefCode || "R1");
    setTitle(paper.title);
    setSummary(
      [paper.authors, paper.year ? String(paper.year) : "", paper.doi]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 600)
    );
    setContent(paper.abstract);
    setSourcePath(paper.url);
    setSourceId(paper.source_id);
    setOnDemandMeta({
      pool: "literature",
      doi: paper.doi || undefined,
      url: paper.url || undefined,
      year: paper.year || undefined,
      authors: paper.authors || undefined,
    });
    setSourceTab("manual");
  };

  const pickWiki = (entry: KbWikiCandidate) => {
    setKind("note");
    setRefCode("");
    setTitle(entry.title);
    setSummary(entry.summary);
    setContent("");
    setSourcePath("");
    setSourceId(entry.id);
    setOnDemandMeta({
      pool: "wiki",
      entry_id: entry.id,
      source_type: entry.type,
    });
    setSourceTab("manual");
  };

  const pickProjectFile = (file: ProjectSharedFile) => {
    setKind("project_file");
    setRefCode("");
    setTitle(file.name);
    setSourcePath(file.path);
    setSummary(`项目共享文件（${formatBytes(file.bytes)}）`);
    setContent("");
    setSourceId("");
    setOnDemandMeta({
      pool: "project_file",
      bytes: file.bytes,
    });
    setSourceTab("manual");
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || saving) {
      setError("请填写资料标题。");
      return;
    }
    setError(null);
    try {
      await onSave({
        ...(editingItem ? { id: editingItem.id } : {}),
        kind,
        mode,
        ref_code: refCode.trim(),
        title: cleanTitle,
        summary: summary.trim(),
        content: content.trim(),
        source_path: sourcePath.trim(),
        source_id: sourceId.trim(),
        on_demand_meta: onDemandMeta,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存参考资料失败。");
    }
  };

  return (
    <>
      {!isEditing && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
          <Button
            type="button"
            size="sm"
            variant={sourceTab === "manual" ? "secondary" : "ghost"}
            onClick={() => setSourceTab("manual")}
          >
            <Pin className="size-3.5" aria-hidden="true" />
            手动录入
          </Button>
          <Button
            type="button"
            size="sm"
            variant={sourceTab === "kb" ? "secondary" : "ghost"}
            onClick={() => setSourceTab("kb")}
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            文献库
          </Button>
          <Button
            type="button"
            size="sm"
            variant={sourceTab === "files" ? "secondary" : "ghost"}
            onClick={() => setSourceTab("files")}
          >
            <FolderOpen className="size-3.5" aria-hidden="true" />
            课题文件
          </Button>
        </div>
      )}

      {sourceTab === "kb" && (
        <div className="space-y-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="搜索本地文献库论文标题、DOI 或知识库 Wiki 条目…"
              className="pl-8"
            />
          </div>

          {kbLoading ? (
            <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              正在检索本地文献库与 Wiki…
            </div>
          ) : (
            <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
              <div>
                <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">
                  文献库论文 ({kbPapers.length})
                </h4>
                {kbPapers.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                    未找到匹配的本地文献，可切换至“手动录入”直接填写 R# 锚点论文。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {kbPapers.map((paper) => (
                      <button
                        key={paper.source_id}
                        type="button"
                        onClick={() => pickPaper(paper)}
                        className="w-full rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:border-[var(--brand)]/50 hover:bg-accent/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {paper.title}
                          </span>
                          {paper.year && (
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {paper.year}
                            </span>
                          )}
                        </div>
                        {paper.abstract && (
                          <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                            {paper.abstract}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {kbWiki.length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">
                    知识库 Wiki 条目 ({kbWiki.length})
                  </h4>
                  <div className="space-y-1.5">
                    {kbWiki.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => pickWiki(entry)}
                        className="w-full rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:border-[var(--brand)]/50 hover:bg-accent/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {entry.title}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {entry.type || "wiki"}
                          </span>
                        </div>
                        {entry.summary && (
                          <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                            {entry.summary}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {sourceTab === "files" && (
        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {projectFiles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              这个课题还没有共享文件。
            </div>
          ) : (
            projectFiles.map((file) => (
              <button
                key={file.path}
                type="button"
                onClick={() => pickProjectFile(file)}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left transition-colors hover:border-[var(--brand)]/50 hover:bg-accent/50"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-foreground">
                    {file.name}
                  </div>
                  <code className="text-[11px] text-muted-foreground">
                    {file.path}
                  </code>
                </div>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {formatBytes(file.bytes)}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {sourceTab === "manual" && (
        <form className="space-y-3.5" onSubmit={(e) => void handleSubmit(e)}>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              资料类型
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {KIND_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = kind === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setKind(opt.value);
                      if (opt.value === "anchor_paper" && !refCode) {
                        setRefCode(nextRefCode || "R1");
                      }
                    }}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
                      active
                        ? "border-[var(--brand)] bg-[var(--brand)]/10 font-medium text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-[85px_minmax(0,1fr)] gap-2">
            <div className="space-y-1">
              <label
                htmlFor="pgt-ref-code"
                className="block text-xs font-medium text-foreground"
              >
                引用编号
              </label>
              <Input
                id="pgt-ref-code"
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
                placeholder={kind === "anchor_paper" ? nextRefCode : "如 B1/D1"}
                maxLength={24}
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="pgt-title"
                className="block text-xs font-medium text-foreground"
              >
                资料标题 *
              </label>
              <Input
                id="pgt-title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={`例如：${
                  kind === "anchor_paper"
                    ? "Bobra & Couvidat (2015) SHARP 耀斑基线"
                    : kind === "baseline_table"
                      ? "24h M+ 耀斑基线指标表 (2010–2024)"
                      : kind === "data_dictionary"
                        ? "SHARP 磁场特征字段与单位字典"
                        : "核心参考资料标题"
                }`}
                maxLength={160}
                disabled={saving}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-foreground">
              使用方式
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode("pinned")}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  mode === "pinned"
                    ? "border-[var(--brand)] bg-[var(--brand)]/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-accent/50"
                )}
              >
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Pin className="size-3.5" aria-hidden="true" />
                    始终使用
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  每次对话和任务都附上这份资料。
                </p>
              </button>
              <button
                type="button"
                onClick={() => setMode("on_demand")}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  mode === "on_demand"
                    ? "border-[var(--brand)] bg-[var(--brand)]/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-accent/50"
                )}
              >
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    按需使用
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  需要时再查阅这份资料。
                </p>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="pgt-source-path"
                className="block text-xs font-medium text-foreground"
              >
                来源路径 / URL（可选）
              </label>
              <Input
                id="pgt-source-path"
                value={sourcePath}
                onChange={(e) => setSourcePath(e.target.value)}
                placeholder="/project/data/... 或 https://doi.org/..."
                maxLength={512}
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="pgt-summary"
                className="block text-xs font-medium text-foreground"
              >
                一句话摘要 / 口径说明（可选）
              </label>
              <Input
                id="pgt-summary"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="核心指标、年份、样本范围或使用红线"
                maxLength={800}
                disabled={saving}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="pgt-content"
              className="block text-xs font-medium text-foreground"
            >
              内联基准内容 / Markdown 表格 / 字段字典（可选）
            </label>
            <textarea
              id="pgt-content"
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                kind === "baseline_table"
                  ? "| 模型 | TSS | HSS | ROC-AUC | 样本窗口 |\n| --- | --- | --- | --- | --- |\n| Baseline SVM | 0.761 | 0.517 | 0.912 | 2010–2018 |"
                  : kind === "data_dictionary"
                    ? "- `USFLUX` (Mx): 总无符号磁通量\n- `TOTUSJH` (G^2/m): 总无符号电流螺旋度\n- `label_m_24h` (0/1): 未来 24h 是否发生 M1.0+ 耀斑"
                    : "粘贴需要常驻可见的核心摘录、定义或数据约束（项目文件留空时将自动摘录前 4000 字符）…"
              }
              disabled={saving}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-5 outline-none focus:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={saving}
            >
              取消
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              )}
              {isEditing
                ? "保存修改"
                : `添加到${PINNED_KIND_LABELS[kind]}`}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
