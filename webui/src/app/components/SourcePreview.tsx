"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ExternalLink, FileText, Hash, LoaderCircle as Loader2, Maximize as Maximize2, Type } from "@/components/kubai-icons";
import { DataPreviewTable } from "@/app/components/DataPreviewTable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { detectTextLanguage, type LanguageGuess } from "@/lib/language";
import {
  fetchDataSourcePage,
  fetchDataSourcePreview,
  type DataSourcePage,
  type DataSourcePreview,
  type DataSourcePreviewSeries,
} from "@/lib/dataSources";
import { fetchKbSource, fetchKbSources, type KbSourceSummary } from "@/lib/knowledgeBase";

const SERIES_COLORS = ["var(--brand)", "#8fb4dc"];

/* ------------------------------------------------------------------ */
/* 观测数据预览                                                          */
/* ------------------------------------------------------------------ */

function SeriesChart({ series }: { series: DataSourcePreviewSeries[] }) {
  const width = 640;
  const height = 140;
  const padX = 8;
  const padTop = 10;
  const padBottom = 18;

  const { min, max } = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      for (const point of s.points) {
        lo = Math.min(lo, point.value);
        hi = Math.max(hi, point.value);
      }
    }
    if (!Number.isFinite(lo)) return { min: 0, max: 1 };
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const margin = (hi - lo) * 0.08;
    return { min: lo - margin, max: hi + margin };
  }, [series]);

  const pointCount = Math.max(...series.map((s) => s.points.length), 2);
  const xOf = (index: number) =>
    padX + (index / (pointCount - 1)) * (width - padX * 2);
  const yOf = (value: number) =>
    padTop + (1 - (value - min) / (max - min)) * (height - padTop - padBottom);

  const linePath = (points: Array<{ value: number }>) =>
    points
      .map((point, index) => `${index === 0 ? "M" : "L"}${xOf(index).toFixed(1)},${yOf(point.value).toFixed(1)}`)
      .join(" ");

  const ticks = [min, (min + max) / 2, max];

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-center gap-3">
        {series.map((s, index) => (
          <span
            key={s.name}
            className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
          >
            <span
              className="inline-block size-2 rounded-full"
              style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }}
            />
            {s.name}
            <span className="text-muted-foreground/60">{s.point_count} 点</span>
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label={series.map((s) => s.name).join("、")}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={padX}
              x2={width - padX}
              y1={yOf(tick)}
              y2={yOf(tick)}
              stroke="var(--border)"
              strokeWidth="0.5"
              strokeDasharray="2 3"
            />
            <text
              x={width - padX}
              y={yOf(tick) - 2}
              textAnchor="end"
              fontSize="9"
              fill="var(--muted-foreground)"
              opacity="0.7"
            >
              {tick.toFixed(tick === Math.floor(tick) ? 0 : 1)}
            </text>
          </g>
        ))}
        {series.map((s, index) => {
          const color = SERIES_COLORS[index % SERIES_COLORS.length];
          const path = linePath(s.points);
          const area = `${path} L${xOf(s.points.length - 1).toFixed(1)},${height - padBottom} L${xOf(0).toFixed(1)},${height - padBottom} Z`;
          return (
            <g key={s.name}>
              {series.length === 1 && (
                <path
                  d={area}
                  fill={color}
                  opacity="0.08"
                />
              )}
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle
                cx={xOf(s.points.length - 1)}
                cy={yOf(s.points[s.points.length - 1].value)}
                r="2.5"
                fill={color}
              />
            </g>
          );
        })}
        {series[0].points.length > 1 && (
          <>
            <text
              x={padX}
              y={height - 4}
              fontSize="9"
              fill="var(--muted-foreground)"
              opacity="0.8"
            >
              {series[0].points[0].label}
            </text>
            <text
              x={width - padX}
              y={height - 4}
              textAnchor="end"
              fontSize="9"
              fill="var(--muted-foreground)"
              opacity="0.8"
            >
              {series[0].points[series[0].points.length - 1].label}
            </text>
          </>
        )}
      </svg>
    </div>
  );
}

function PreviewStatTiles({ preview }: { preview: DataSourcePreview }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {preview.stats.slice(0, 6).map((stat) => (
        <div
          key={stat.name}
          className="rounded-md border border-border/70 bg-muted/20 px-2.5 py-2"
        >
          <p className="truncate font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            {stat.name}
          </p>
          <p className="mt-1 font-mono text-[11px] leading-4 text-foreground">
            {stat.mean.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            <span className="text-muted-foreground/60"> 均值</span>
          </p>
          <p className="font-mono text-[10px] leading-4 text-muted-foreground">
            {stat.min.toLocaleString("en-US", { maximumFractionDigits: 2 })} ~{" "}
            {stat.max.toLocaleString("en-US", { maximumFractionDigits: 2 })}
          </p>
          {stat.missing > 0 && (
            <p className="mt-0.5 text-[10px] text-[var(--color-warning)]">
              缺失 {stat.missing.toLocaleString("en-US")}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function DatasetPreviewPages({ datasetId }: { datasetId: string }) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<DataSourcePage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchDataSourcePage(datasetId, page, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result) throw new Error("当前后端未提供分页预览。");
        const lastPage = Math.max(1, Math.ceil(result.row_count / result.page_size));
        if (page > lastPage) {
          setPage(lastPage);
        } else {
          setData(result);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "读取数据失败。");
        }
      });
    return () => controller.abort();
  }, [datasetId, page, attempt]);

  const current = data?.page === page ? data : null;
  const pageCount = data ? Math.max(1, Math.ceil(data.row_count / data.page_size)) : 1;
  const loading = !current && !error;
  const offset = current ? (current.page - 1) * current.page_size : 0;
  function goTo(nextPage: number) {
    setError(null);
    setPage(nextPage);
  }

  return (
    <>
      {error ? (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm">
          <p role="alert" className="text-destructive">读取数据失败 · {error}</p>
          <Button size="sm" variant="outline" onClick={() => { setError(null); setAttempt(attempt + 1); }}>重试</Button>
        </div>
      ) : current ? (
        <DataPreviewTable
          key={current.page}
          columns={current.columns}
          rows={current.rows}
          label="本地完整数据"
          offset={offset}
          className="min-h-0 max-h-none flex-1"
        />
      ) : (
        <p role="status" className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> 正在读取第 {page} 页…
        </p>
      )}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
          第 {page} / {pageCount} 页
          {current && current.rows.length > 0 && ` · 第 ${offset + 1}–${offset + current.rows.length} 行`}
          {data && ` · 共 ${data.row_count.toLocaleString("zh-CN")} 行`}
        </p>
        <nav aria-label="数据分页" className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={loading || page <= 1} onClick={() => goTo(1)}>首页</Button>
          <Button size="sm" variant="outline" disabled={loading || page <= 1} onClick={() => goTo(page - 1)}>上一页</Button>
          <Button size="sm" variant="outline" disabled={loading || page >= pageCount} onClick={() => goTo(page + 1)}>下一页</Button>
          <Button size="sm" variant="outline" disabled={loading || page >= pageCount} onClick={() => goTo(pageCount)}>末页</Button>
        </nav>
      </footer>
    </>
  );
}

export function DatasetPreview({
  datasetId,
  ingested,
  tableOnly = false,
}: {
  datasetId: string;
  ingested: boolean;
  tableOnly?: boolean;
}) {
  const [preview, setPreview] = useState<DataSourcePreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchDataSourcePreview(datasetId)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : "读取数据预览失败。");
      });
    return () => {
      cancelled = true;
    };
  }, [datasetId]);

  if (error) {
    if (!ingested || error.includes("404")) {
      return (
        <div className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          尚未接入数据文件，暂无可预览的内容。完成数据摄取后，这里会显示样例行、统计与序列走势。
        </div>
      );
    }
    return (
      <p
        role="alert"
        className="rounded-md bg-[var(--color-error)]/10 px-3 py-2 text-xs text-[var(--color-error)]"
      >
        数据预览加载失败：{error}
      </p>
    );
  }

  if (!preview) {
    return (
      <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
        <Loader2
          className="size-3.5 animate-spin"
          aria-hidden="true"
        />
        正在解析数据文件…
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{preview.file} · {preview.columns.length} 列</p>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm">
              <Maximize2 className="size-4" aria-hidden="true" /> 查看完整数据
            </Button>
          </DialogTrigger>
          <DialogContent className="flex h-[min(48rem,calc(100dvh-2rem))] flex-col overflow-hidden p-4 sm:max-w-6xl sm:p-5">
            <DialogHeader className="shrink-0 pr-8">
              <DialogTitle>完整数据预览</DialogTitle>
              <DialogDescription>{preview.file} · 每页 200 行</DialogDescription>
            </DialogHeader>
            <DatasetPreviewPages datasetId={datasetId} />
          </DialogContent>
        </Dialog>
      </div>

      {!preview.registered && (
        <p className="rounded-md bg-muted/40 px-2.5 py-1.5 text-[10px] leading-4 text-muted-foreground">
          数据文件已存在于项目目录，但还没有正式的接入回执（显示为"尚未接入"）。
        </p>
      )}

      <DataPreviewTable
        columns={preview.columns.map((column) => column.name)}
        rows={[...preview.head_rows, ...preview.tail_rows]}
        label="本地数据样例"
        tailStart={preview.omitted_rows > 0 ? { index: preview.head_rows.length, omitted: preview.omitted_rows } : undefined}
      />

      {!tableOnly && preview.series.length > 0 && <SeriesChart series={preview.series} />}
      {!tableOnly && preview.stats.length > 0 && <PreviewStatTiles preview={preview} />}
      {!tableOnly && <div className="flex flex-wrap items-center gap-1.5">
        {preview.columns.map((column) => (
          <span
            key={column.name}
            className="inline-flex items-center gap-1 rounded-full bg-accent px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
            title={column.numeric ? "数值列" : "文本列"}
          >
            {column.numeric ? (
              <Hash
                className="size-2.5"
                aria-hidden="true"
              />
            ) : (
              <Type
                className="size-2.5"
                aria-hidden="true"
              />
            )}
            {column.name}
          </span>
        ))}
      </div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 论文源预览                                                            */
/* ------------------------------------------------------------------ */

function SourceAbstract({
  sourceId,
  onLanguage,
}: {
  sourceId: string;
  onLanguage: (guess: LanguageGuess) => void;
}) {
  const [abstract, setAbstract] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchKbSource(sourceId)
      .then((detail) => {
        if (cancelled) return;
        const text = detail.abstract?.trim();
        setAbstract(text || null);
        if (text) onLanguage(detectTextLanguage(text));
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
    // onLanguage is a stable setState wrapper in the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);

  if (error) {
    return (
      <p className="text-[11px] text-muted-foreground">摘要加载失败。</p>
    );
  }
  if (abstract === null && !error) {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Loader2
          className="size-3 animate-spin"
          aria-hidden="true"
        />
        正在读取摘要…
      </p>
    );
  }
  if (!abstract) {
    return (
      <p className="text-[11px] text-muted-foreground">
        该来源暂无摘要文本（仅元数据）。
      </p>
    );
  }
  return (
    <p className="text-[11px] leading-5 text-muted-foreground">
      {abstract.length > 600 ? `${abstract.slice(0, 600)}…` : abstract}
    </p>
  );
}

function FeedSourceRow({ source }: { source: KbSourceSummary }) {
  const [expanded, setExpanded] = useState(false);
  const [language, setLanguage] = useState<LanguageGuess>(() =>
    detectTextLanguage(source.title)
  );

  return (
    <div className="rounded-md border border-border/60 bg-muted/10">
      <div className="flex items-start gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          aria-expanded={expanded}
          className="mt-0.5 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown
            className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
            aria-hidden="true"
          />
        </button>
        <div className="min-w-0 flex-1">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer"
            className="line-clamp-2 text-xs font-medium leading-5 text-foreground underline-offset-2 hover:text-[var(--brand)] hover:underline"
          >
            {source.title}
            <ExternalLink
              className="mb-0.5 ml-1 inline size-2.5 text-muted-foreground/60"
              aria-hidden="true"
            />
          </a>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
            {source.authors.length > 0 && (
              <span className="truncate">
                {source.authors.slice(0, 3).join("、")}
                {source.authors.length > 3 ? " 等" : ""}
              </span>
            )}
            {source.year && <span>{source.year}</span>}
            <span className="rounded-full bg-accent px-1.5 py-px font-mono text-[9px] uppercase">
              {source.provider}
            </span>
            <span className="rounded-full bg-accent px-1.5 py-px text-[9px]">
              {language.label}
            </span>
            {source.abstract_chars > 0 && (
              <span className="font-mono text-[9px] text-muted-foreground/60">
                摘要 {source.abstract_chars} 字符
              </span>
            )}
          </div>
        </div>
      </div>
      {expanded && (
        <div className="border-t border-border/50 px-3 py-2">
          <SourceAbstract
            sourceId={source.source_id}
            onLanguage={setLanguage}
          />
        </div>
      )}
    </div>
  );
}

export function FeedPreview({ feedId }: { feedId: string }) {
  const [sources, setSources] = useState<KbSourceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchKbSources({ feed_id: feedId, limit: 8 })
      .then((items) => {
        if (!cancelled) setSources(items);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : "读取论文列表失败。");
      });
    return () => {
      cancelled = true;
    };
  }, [feedId]);

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-md bg-[var(--color-error)]/10 px-3 py-2 text-xs text-[var(--color-error)]"
      >
        论文预览加载失败：{error}
      </p>
    );
  }

  if (!sources) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
        <Loader2
          className="size-3.5 animate-spin"
          aria-hidden="true"
        />
        正在读取命中论文…
      </div>
    );
  }

  if (sources.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
        该订阅尚未命中任何论文。同步完成后，这里会显示最近命中的论文标题、来源与语言。
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <FileText
          className="size-3"
          aria-hidden="true"
        />
        最近命中论文 · 前 {sources.length} 篇
      </p>
      {sources.map((source) => (
        <FeedSourceRow
          key={source.source_id}
          source={source}
        />
      ))}
    </div>
  );
}
