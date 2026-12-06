"use client";

import { useEffect, useState } from "react";
import { BookOpen, CircleCheck as CheckCircle2, CirclePlus as PlusCircle, ExternalLink, FileText, Languages, LoaderCircle as Loader2, Sparkles, X } from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import {
  addKbSource,
  fetchKbEntry,
  fetchKbSource,
  type KbEntryDetail,
  type KbSourceDetail,
} from "@/lib/knowledgeBase";
import { translateDailyPaper, type DailyPaper } from "@/lib/dailyPapers";

const MODULE_LABELS: Record<string, string> = {
  solar_cycle: "太阳活动周",
  dynamo_and_polar_field: "发电机与极区场",
  indicators_and_features: "观测指标与特征",
  active_regions_and_flares: "活动区与耀斑",
  data_sources: "数据来源",
  experiment_paradigms: "检验方法",
  hypothesis_templates: "假设模板",
  evidence_review: "证据审查",
  research_memory: "研究记忆",
};

const TYPE_LABELS: Record<string, string> = {
  concept: "概念",
  mechanism: "机制",
  data_source: "数据",
  experiment_paradigm: "方法",
  hypothesis_template: "模板",
  finding: "发现",
  counterexample: "反例",
  lesson: "执行经验",
};

const FIELD_LABELS: Record<string, string> = {
  claim: "核心主张",
  mechanism: "作用机制",
  scope: "适用范围",
  observations: "观测依据",
  predictions: "可观测预测",
  falsifiers: "证伪条件",
  confounders: "混杂与替代解释",
  limitations: "局限",
  method: "检验方法",
  collection_method: "数据与使用边界",
  design: "检验设计",
  structure: "假设结构",
  procedure: "实施步骤",
  usage: "在假设阶段如何使用",
  evidence: "证据",
  caveats: "注意事项",
  failure_mode: "失败模式",
  remediation: "修复或规避方法",
};

function valueAsMarkdown(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        typeof item === "string"
          ? `- ${item}`
          : `- ${JSON.stringify(item, null, 2)}`
      )
      .join("\n");
  }
  if (value === null || value === undefined) return "";
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

export type DrawerSelection =
  | { kind: "entry"; id: string; title: string; module?: string; type?: string }
  | { kind: "source"; id: string; title: string }
  | { kind: "paper"; id: string; issueId: string; paper: DailyPaper; inKb: boolean };

export function KnowledgeDetailDrawer({
  selection,
  titleById,
  refreshKey,
  onClose,
  onSelectEntryId,
  onOpenInWiki,
  onAskJinwu,
  onIngested,
}: {
  selection: DrawerSelection | null;
  titleById: Map<string, string>;
  refreshKey: number;
  onClose: () => void;
  onSelectEntryId: (id: string) => void;
  onOpenInWiki?: (id: string) => void;
  onAskJinwu?: (prompt: string) => void;
  onIngested?: () => void;
}) {
  const [entryDetail, setEntryDetail] = useState<KbEntryDetail | null>(null);
  const [sourceDetail, setSourceDetail] = useState<KbSourceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ingesting, setIngesting] = useState(false);
  const [ingestedLocal, setIngestedLocal] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translated, setTranslated] = useState<{
    title_zh: string;
    abstract_zh: string;
  } | null>(null);

  useEffect(() => {
    setIngestedLocal(false);
    setTranslated(null);
    setError(null);
    if (!selection) {
      setEntryDetail(null);
      setSourceDetail(null);
      return;
    }
    let cancelled = false;
    if (selection.kind === "entry") {
      setLoading(true);
      setSourceDetail(null);
      fetchKbEntry(selection.id)
        .then((data) => {
          if (!cancelled) setEntryDetail(data);
        })
        .catch(() => {
          if (!cancelled) {
            setEntryDetail(null);
            setError("这个条目暂时无法读取，请稍后再试。");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else if (selection.kind === "source") {
      setLoading(true);
      setEntryDetail(null);
      fetchKbSource(selection.id)
        .then((data) => {
          if (!cancelled) setSourceDetail(data);
        })
        .catch(() => {
          if (!cancelled) {
            setSourceDetail(null);
            setError("这个研究来源暂时无法读取。");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      setEntryDetail(null);
      setSourceDetail(null);
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [selection, refreshKey]);

  if (!selection) return null;

  async function handleIngestPaper(paper: DailyPaper) {
    setIngesting(true);
    setError(null);
    try {
      await addKbSource({
        source_id: paper.source_id || paper.id,
        title: paper.title,
        authors: paper.authors,
        year: paper.year,
        publication_date: paper.published,
        doi: paper.doi,
        url: paper.url,
        abstract: paper.abstract,
        provider: paper.provider || "arxiv",
      });
      setIngestedLocal(true);
      onIngested?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "收录失败");
    } finally {
      setIngesting(false);
    }
  }

  async function handleTranslatePaper(issueId: string, paper: DailyPaper) {
    setTranslating(true);
    setError(null);
    try {
      const res = await translateDailyPaper({
        issue_id: issueId,
        paper_id: paper.id,
        title: paper.title,
        abstract: paper.abstract,
      });
      setTranslated({ title_zh: res.title_zh, abstract_zh: res.abstract_zh });
    } catch (err) {
      setError(err instanceof Error ? err.message : "翻译失败");
    } finally {
      setTranslating(false);
    }
  }

  return (
    <aside
      aria-label="详情抽屉"
      className="absolute inset-y-0 right-0 z-20 flex w-full max-w-[460px] flex-col border-l border-border bg-background/98 shadow-xl backdrop-blur"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {selection.kind === "entry" ? (
            <BookOpen className="size-4 shrink-0 text-[var(--brand)]" />
          ) : (
            <FileText className="size-4 shrink-0 text-amber-500" />
          )}
          <span className="truncate text-xs font-medium text-muted-foreground">
            {selection.kind === "entry"
              ? MODULE_LABELS[selection.module ?? ""] ?? "知识条目"
              : selection.kind === "paper"
                ? "每日论文"
                : "研究来源"}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {selection.kind === "entry" && onOpenInWiki && (
            <button
              type="button"
              onClick={() => onOpenInWiki(selection.id)}
              className="rounded-md border border-border px-2 py-1 text-[11px] font-medium text-foreground hover:bg-accent"
            >
              在百科中阅读
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭详情"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {loading && (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在读取详情…
          </div>
        )}

        {error && (
          <p className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {!loading && selection.kind === "entry" && entryDetail && (
          <article className="space-y-5 pb-8">
            <div className="border-b border-border pb-4">
              <h2 className="text-lg font-semibold leading-snug">
                {selection.title || entryDetail.title}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-full bg-accent px-2 py-0.5 text-muted-foreground">
                  {TYPE_LABELS[entryDetail.type] ?? entryDetail.type}
                </span>
                <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
                  v{entryDetail.version}
                </span>
                {entryDetail.status && (
                  <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
                    {entryDetail.status}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-5">
              {Object.entries(entryDetail.content)
                .filter(([, value]) => valueAsMarkdown(value).trim().length > 0)
                .map(([key, value]) => (
                  <section key={key}>
                    {key !== "definition" && (
                      <h3 className="mb-1.5 text-sm font-semibold">
                        {FIELD_LABELS[key] ?? key}
                      </h3>
                    )}
                    <MarkdownContent
                      content={valueAsMarkdown(value)}
                      className="text-sm leading-6"
                    />
                  </section>
                ))}
            </div>

            <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3.5 text-xs">
              {entryDetail.valid_range && (
                <div>
                  <span className="font-medium text-muted-foreground">适用范围：</span>
                  <span>{entryDetail.valid_range}</span>
                </div>
              )}
              {entryDetail.source_ref && (
                <div className="break-words">
                  <span className="font-medium text-muted-foreground">参考来源：</span>
                  <span>{entryDetail.source_ref}</span>
                </div>
              )}
              {entryDetail.related_entries.length > 0 && (
                <div className="pt-1">
                  <div className="mb-1.5 font-medium text-muted-foreground">
                    正向链接（引用词条）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {entryDetail.related_entries.map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => onSelectEntryId(rel.id)}
                        className="rounded-md border border-border bg-background px-2 py-1 text-left text-xs hover:bg-accent"
                      >
                        {titleById.get(rel.id) ?? rel.title ?? rel.id}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(entryDetail.backlinks?.length ?? 0) > 0 && (
                <div className="pt-1">
                  <div className="mb-1.5 font-medium text-muted-foreground">
                    反向链接（链入本页）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(entryDetail.backlinks ?? []).map((back) => (
                      <button
                        key={back.id}
                        type="button"
                        onClick={() => onSelectEntryId(back.id)}
                        className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-2 py-1 text-left text-xs hover:bg-accent"
                      >
                        {titleById.get(back.id) ?? back.title ?? back.id}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </article>
        )}

        {!loading && selection.kind === "paper" && (
          <article className="space-y-4 pb-8">
            <div className="border-b border-border pb-4">
              <h2 className="text-base font-semibold leading-snug">
                {translated?.title_zh || selection.paper.title_zh || selection.paper.title}
              </h2>
              {(translated?.title_zh || selection.paper.title_zh) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {selection.paper.title}
                </p>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {selection.paper.authors.slice(0, 6).join(", ")}
                {selection.paper.authors.length > 6 ? " et al." : ""}
                {selection.paper.published ? ` · ${selection.paper.published}` : ""}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {selection.inKb || ingestedLocal ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-3.5" />
                  已收录进 Wiki
                </span>
              ) : (
                <button
                  type="button"
                  disabled={ingesting}
                  onClick={() => handleIngestPaper(selection.paper)}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--brand-solid)] px-2.5 py-1.5 text-xs font-medium text-[var(--brand-foreground)] hover:opacity-90 disabled:opacity-50"
                >
                  {ingesting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <PlusCircle className="size-3.5" />
                  )}
                  收录进 Wiki
                </button>
              )}

              <button
                type="button"
                disabled={translating}
                onClick={() => handleTranslatePaper(selection.issueId, selection.paper)}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                {translating ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Languages className="size-3.5" />
                )}
                中文翻译
              </button>

              {onAskJinwu && (
                <button
                  type="button"
                  onClick={() =>
                    onAskJinwu(
                      `请深度解读论文《${selection.paper.title}》（${selection.paper.url}），提炼核心物理机制与实验方法，并给出可写入太阳活动 Wiki 的知识条目建议。`
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
                >
                  <Sparkles className="size-3.5 text-amber-500" />
                  让金乌深读
                </button>
              )}

              {selection.paper.url && (
                <a
                  href={selection.paper.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
                >
                  <ExternalLink className="size-3.5" />
                  原文
                </a>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground">摘要</h3>
              <p className="whitespace-pre-wrap text-sm leading-6">
                {translated?.abstract_zh ||
                  selection.paper.abstract_zh ||
                  selection.paper.abstract ||
                  "暂无摘要"}
              </p>
            </div>
          </article>
        )}

        {!loading && selection.kind === "source" && sourceDetail && (
          <article className="space-y-4 pb-8">
            <div className="border-b border-border pb-4">
              <h2 className="text-base font-semibold leading-snug">
                {sourceDetail.title}
              </h2>
              <p className="mt-2 text-xs text-muted-foreground">
                {sourceDetail.authors.slice(0, 6).join(", ")}
                {sourceDetail.publication_date || sourceDetail.year
                  ? ` · ${sourceDetail.publication_date || sourceDetail.year}`
                  : ""}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded-full bg-accent px-2 py-0.5 text-muted-foreground">
                  {sourceDetail.provider || "source"}
                </span>
                <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
                  阶段：{sourceDetail.stage}
                </span>
              </div>
            </div>

            {sourceDetail.url && (
              <a
                href={sourceDetail.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
              >
                <ExternalLink className="size-3.5" />
                打开来源链接
              </a>
            )}

            {sourceDetail.abstract && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-muted-foreground">摘要</h3>
                <p className="whitespace-pre-wrap text-sm leading-6">
                  {sourceDetail.abstract}
                </p>
              </div>
            )}

            {sourceDetail.distillations.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-muted-foreground">
                  已蒸馏出的 Wiki 条目（{sourceDetail.distillations.length}）
                </h3>
                <div className="space-y-1.5">
                  {sourceDetail.distillations.map((d) => (
                    <button
                      key={`${d.entry_id}-${d.created_at}`}
                      type="button"
                      onClick={() => onSelectEntryId(d.entry_id)}
                      className="block w-full rounded-md border border-border p-2.5 text-left text-xs hover:bg-accent"
                    >
                      <div className="font-medium">
                        {d.entry_title ?? titleById.get(d.entry_id) ?? d.entry_id}
                      </div>
                      {d.focus && (
                        <div className="mt-0.5 text-muted-foreground">{d.focus}</div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
        )}
      </div>
    </aside>
  );
}
