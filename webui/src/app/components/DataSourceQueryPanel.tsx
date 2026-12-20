"use client";

import { useEffect, useState } from "react";
import {
  Download,
  ExternalLink,
  LoaderCircle as Loader2,
  Search,
} from "@/components/kubai-icons";
import { DataPreviewTable } from "@/app/components/DataPreviewTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  queryDataSource,
  type ObservationalDataSource,
  type DataSourceQueryResult,
} from "@/lib/dataSources";

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

export function AstronomyQueryPanel({
  source,
  workbench = false,
  showDescription = true,
}: {
  source: ObservationalDataSource;
  workbench?: boolean;
  showDescription?: boolean;
}) {
  const [query, setQuery] = useState(source.default_query ?? "");
  const [target, setTarget] = useState(source.default_query ?? "");
  const [radius, setRadius] = useState("2");
  const [loadingQuery, setLoadingQuery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DataSourceQueryResult | null>(null);
  const [submitted, setSubmitted] = useState("");
  const inputs = JSON.stringify([query, target, radius]);
  const changed =
    query !== (source.default_query ?? "") ||
    target !== (source.default_query ?? "") ||
    radius !== "2";
  const columns = result?.columns.length
    ? result.columns
    : Object.keys(result?.rows[0] ?? {});

  useEffect(() => {
    setQuery(source.default_query ?? "");
    setTarget(source.default_query ?? "");
    setRadius("2");
    setResult(null);
    setError(null);
  }, [source.id, source.default_query]);

  async function runQuery() {
    setLoadingQuery(true);
    setError(null);
    try {
      const params: Record<string, string | number> =
        source.query_mode === "tap"
          ? { query }
          : source.query_mode === "mast"
          ? { target, radius_arcmin: Number(radius) }
          : source.query_mode === "horizons"
          ? { target }
          : {};
      setResult(await queryDataSource(source.id, params));
      setSubmitted(inputs);
    } catch (queryError) {
      setResult(null);
      setError(
        queryError instanceof Error ? queryError.message : "数据源查询失败。"
      );
    } finally {
      setLoadingQuery(false);
    }
  }

  function downloadCsv() {
    if (!result) return;
    const escape = (value: unknown) => {
      const text = String(value ?? "");
      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    const content = [
      columns.map(escape).join(","),
      ...result.rows.map((row) =>
        columns.map((column) => escape(row[column])).join(",")
      ),
    ].join("\r\n");
    const url = URL.createObjectURL(
      new Blob([content], { type: "text/csv;charset=utf-8" })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${source.id}-${result.fetched_at.slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const fields =
    source.query_mode === "tap" ? (
      <div className="grid gap-1.5">
        <Label htmlFor={`query-${source.id}`}>
          只读 ADQL 查询{workbench && " · 仅 SELECT"}
        </Label>
        <Textarea
          id={`query-${source.id}`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-h-28 font-mono text-xs"
          spellCheck={false}
        />
        {!workbench && (
          <p className="text-[11px] text-muted-foreground">
            只接受 SELECT，单次最多返回 200 行。
          </p>
        )}
      </div>
    ) : source.query_mode === "mast" ? (
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <div className="grid gap-1.5">
          <Label htmlFor="mast-target">天体名称</Label>
          <Input
            id="mast-target"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mast-radius">搜索半径（角分）</Label>
          <Input
            id="mast-radius"
            type="number"
            min="0.01"
            max="60"
            step="0.1"
            value={radius}
            onChange={(event) => setRadius(event.target.value)}
          />
        </div>
      </div>
    ) : source.query_mode === "horizons" ? (
      <div className="grid gap-1.5">
        <Label htmlFor="horizons-target">目标名称或 Horizons ID</Label>
        <Input
          id="horizons-target"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />
      </div>
    ) : (
      <p className="text-xs text-muted-foreground">
        读取 {source.provider} 的最新实时记录（与太阳活动页共用缓存）。
      </p>
    );
  const submit = (
    <Button
      type="button"
      size="sm"
      disabled={loadingQuery || !source.enabled}
      onClick={() => void runQuery()}
    >
      {loadingQuery ? (
        <Loader2
          className="size-4 animate-spin"
          aria-hidden="true"
        />
      ) : (
        <Search
          className="size-4"
          aria-hidden="true"
        />
      )}
      {workbench && loadingQuery ? "查询中" : "查询"}
    </Button>
  );
  const summary = result && (
    <>
      <p
        role={workbench ? "status" : undefined}
        className="text-[11px] text-muted-foreground"
      >
        {workbench && (
          <strong>
            {submitted !== inputs || loadingQuery ? "上次结果" : "查询结果"}
          </strong>
        )}
        {result.row_count} 行 · {formatDate(result.fetched_at)}
        {result.truncated ? " · 已截断" : ""}
        {workbench && submitted !== inputs && " · 条件已修改，请重新查询"}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={downloadCsv}
      >
        <Download
          className="size-4"
          aria-hidden="true"
        />
        下载 CSV
      </Button>
    </>
  );

  return (
    <div
      className={
        workbench ? "dc-query" : "space-y-3 border-t border-border/70 pt-3"
      }
    >
      {!workbench && (
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-xs font-semibold">在线查询</h4>
          <a
            href={source.docs_url ?? source.authority_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-[var(--brand)] hover:underline"
          >
            API 文档
            <ExternalLink
              className="size-3"
              aria-hidden="true"
            />
          </a>
        </div>
      )}
      {!workbench && showDescription && (
        <p className="text-xs leading-5 text-muted-foreground">
          {source.description}
        </p>
      )}
      {workbench ? (
        <div className="dc-query-controls">
          {fields}
          <div className="dc-actions">
            {source.query_mode !== "goes" && (
              <button
                className="dc-action"
                type="button"
                disabled={!changed}
                title={source.default_query}
                onClick={() => {
                  setQuery(source.default_query ?? "");
                  setTarget(source.default_query ?? "");
                  setRadius("2");
                }}
              >
                恢复默认
              </button>
            )}
            {submit}
          </div>
        </div>
      ) : (
        <>
          {fields}
          {submit}
        </>
      )}
      {error && (
        <p
          role="alert"
          className="text-xs text-[var(--color-error)]"
        >
          {error}
        </p>
      )}
      {result && (
        <div className={workbench ? "dc-results" : "space-y-2"}>
          {workbench ? (
            <div className="dc-results-bar">{summary}</div>
          ) : (
            summary
          )}
          <DataPreviewTable
            alignNumbers={workbench}
            columns={columns.map((column) =>
              column === "line" ? "内容" : column
            )}
            rows={result.rows.map((row) =>
              columns.map((column) => row[column])
            )}
            label="在线查询结果"
          />
        </div>
      )}
    </div>
  );
}
