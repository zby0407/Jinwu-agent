"use client";

import { useEffect, useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown as ArrowDownUp, Download, ExternalLink, LoaderCircle as Loader2, Search } from "@/components/kubai-icons";
import { toast } from "sonner";
import { ToggleSwitch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import {
  downloadDataSourceCsv,
  fetchDataSourcePage,
  type DataSourcePage,
  type ObservationalDataSource,
} from "@/lib/dataSources";

function formatCount(value: number | null | undefined): string {
  return value == null ? "—" : value.toLocaleString("zh-CN");
}

function formatCell(value: unknown): string {
  if (value == null) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function sortIcon(sorted: false | "asc" | "desc") {
  if (sorted === "asc")
    return (
      <ArrowUp
        className="size-3"
        aria-hidden="true"
      />
    );
  if (sorted === "desc")
    return (
      <ArrowDown
        className="size-3"
        aria-hidden="true"
      />
    );
  return (
    <ArrowDownUp
      className="size-3 opacity-40"
      aria-hidden="true"
    />
  );
}

export function DatasetRecordsWorkspace({
  source,
  toggleBusy,
  onToggle,
  onBack,
}: {
  source: ObservationalDataSource;
  toggleBusy: boolean;
  onToggle: (next: boolean) => void;
  onBack: () => void;
}) {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [result, setResult] = useState<{
    key: string;
    page: DataSourcePage;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const sort = sorting[0];
  const requestKey = JSON.stringify([
    source.id,
    page,
    debouncedQuery,
    sort?.id ?? "",
    sort?.desc ? "desc" : "asc",
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    fetchDataSourcePage(source.id, page, controller.signal, {
      query: debouncedQuery,
      sortBy: sort?.id,
      sortDirection: sort?.desc ? "desc" : "asc",
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(
          1,
          Math.ceil(data.row_count / data.page_size)
        );
        if (page > lastPage) {
          setPage(lastPage);
        } else {
          setResult({ key: requestKey, page: data });
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "读取数据失败。");
        }
      });
    return () => controller.abort();
  }, [
    debouncedQuery,
    page,
    requestKey,
    source.id,
    sort?.desc,
    sort?.id,
    attempt,
  ]);

  const current = result?.key === requestKey ? result.page : null;
  const pageCount = current
    ? Math.max(1, Math.ceil(current.row_count / current.page_size))
    : 1;
  const offset = current ? (current.page - 1) * current.page_size : 0;
  const columns = useMemo<ColumnDef<Array<string | number | null>>[]>(
    () =>
      (current?.columns ?? []).map((name, index) => ({
        id: name,
        accessorFn: (row) => row[index],
        header: name,
        cell: ({ getValue }) => {
          const value = getValue();
          return (
            <span
              className={
                typeof value === "number"
                  ? "dc-number-cell"
                  : value == null
                  ? "text-muted-foreground"
                  : undefined
              }
            >
              {formatCell(value)}
            </span>
          );
        },
      })),
    [current?.columns]
  );
  const table = useReactTable({
    data: current?.rows ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    manualSorting: true,
    enableMultiSort: false,
    sortDescFirst: false,
    getCoreRowModel: getCoreRowModel(),
  });

  async function downloadCsv() {
    setDownloading(true);
    try {
      const blob = await downloadDataSourceCsv(source.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${source.id}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "数据下载失败。");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="dc-record-workspace">
      <button
        type="button"
        className="research-text-action research-back-action"
        onClick={onBack}
      >
        <ArrowLeft
          className="size-4"
          aria-hidden="true"
        />
        返回数据源目录
      </button>
      <section className="research-detail-panel dc-record-panel">
        <header className="dc-record-heading">
          <div className="min-w-0">
            <h1>{source.title_zh}</h1>
            <p>
              {source.provider} · {source.id}
            </p>
          </div>
          <div className="dc-record-actions">
            <div className="dc-record-toggle">
              <span>{source.enabled ? "已启用" : "已停用"}</span>
              <ToggleSwitch
                checked={source.enabled}
                disabled={toggleBusy}
                onChange={onToggle}
                label={`启用 ${source.title_zh}`}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void downloadCsv()}
              disabled={downloading}
            >
              {downloading ? (
                <Loader2
                  className="size-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Download
                  className="size-4"
                  aria-hidden="true"
                />
              )}
              下载 CSV
            </Button>
            <a
              className="research-detail-link"
              href={source.authority_url}
              target="_blank"
              rel="noreferrer"
            >
              权威来源
              <ExternalLink
                className="size-3.5"
                aria-hidden="true"
              />
            </a>
          </div>
        </header>

        <div className="dc-record-meta">
          <span>
            <small>覆盖范围</small>
            <strong>
              {source.registration?.coverage_start ?? "—"} 至{" "}
              {source.registration?.coverage_end ?? "—"}
            </strong>
          </span>
          <span>
            <small>记录数</small>
            <strong>{formatCount(source.registration?.row_count)}</strong>
          </span>
          <span>
            <small>文件大小</small>
            <strong>
              {source.registration?.bytes == null
                ? "—"
                : `${(source.registration.bytes / 1024).toFixed(0)} KB`}
            </strong>
          </span>
        </div>

        {error && (error.includes("404") || !source.registration) ? (
          <div
            className="dc-record-empty"
            role="status"
          >
            当前数据集尚无可读取的本地记录。
          </div>
        ) : error ? (
          <div
            className="dc-record-error"
            role="alert"
          >
            <span>读取数据失败 · {error}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError(null);
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </Button>
          </div>
        ) : (
          <>
            <div className="dc-record-toolbar">
              <div>
                <h2>观测记录</h2>
                <p>搜索与排序作用于完整数据集，不限当前页。</p>
              </div>
              <label className="dc-search dc-record-search">
                <Search
                  className="size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <input
                  aria-label="搜索观测记录"
                  placeholder="搜索全部记录…"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
            </div>

            <div
              className="dc-record-table-wrap"
              aria-busy={!current && !error}
            >
              {current ? (
                <div
                  className="dc-table-wrap dc-record-scroll"
                  role="region"
                  aria-label="观测记录滚动区"
                  tabIndex={0}
                >
                  <table
                    className="dc-table dc-record-table"
                    aria-label="本地完整数据"
                  >
                    <thead>
                      {table.getHeaderGroups().map((group) => (
                        <tr key={group.id}>
                          <th
                            scope="col"
                            className="dc-row-number-heading"
                          >
                            序号
                          </th>
                          {group.headers.map((header) => (
                            <th
                              key={header.id}
                              scope="col"
                              aria-sort={
                                header.column.getIsSorted() === "asc"
                                  ? "ascending"
                                  : header.column.getIsSorted() === "desc"
                                  ? "descending"
                                  : "none"
                              }
                            >
                              <button
                                type="button"
                                aria-label={`按 ${header.column.id} 排序`}
                                onClick={() => {
                                  const next =
                                    header.column.getNextSortingOrder();
                                  setPage(1);
                                  setSorting(
                                    next
                                      ? [
                                          {
                                            id: header.column.id,
                                            desc: next === "desc",
                                          },
                                        ]
                                      : []
                                  );
                                }}
                              >
                                {flexRender(
                                  header.column.columnDef.header,
                                  header.getContext()
                                )}
                                {sortIcon(header.column.getIsSorted())}
                              </button>
                            </th>
                          ))}
                        </tr>
                      ))}
                    </thead>
                    <tbody>
                      {table.getRowModel().rows.map((row, index) => (
                        <tr key={`${current.page}-${row.id}`}>
                          <th
                            scope="row"
                            className="dc-row-number"
                          >
                            {offset + index + 1}
                          </th>
                          {row.getVisibleCells().map((cell) => (
                            <td key={cell.id}>
                              {flexRender(
                                cell.column.columnDef.cell,
                                cell.getContext()
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {current.rows.length === 0 && (
                        <tr>
                          <td
                            colSpan={columns.length + 1}
                            className="dc-empty"
                          >
                            没有匹配的观测记录。
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p
                  role="status"
                  className="dc-record-loading"
                >
                  <Loader2
                    className="size-4 animate-spin"
                    aria-hidden="true"
                  />
                  正在读取第 {page} 页…
                </p>
              )}
            </div>

            <footer className="dc-record-footer">
              <p aria-live="polite">
                第 {page} / {pageCount} 页
                {current &&
                  current.rows.length > 0 &&
                  ` · 第 ${offset + 1}–${offset + current.rows.length} 行`}
                {current && ` · ${formatCount(current.row_count)} 条匹配`}
                {current &&
                  current.total_row_count != null &&
                  current.total_row_count !== current.row_count &&
                  ` / 全部 ${formatCount(current.total_row_count)} 条`}
              </p>
              <nav aria-label="数据分页">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || page <= 1}
                  onClick={() => setPage(1)}
                >
                  首页
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  上一页
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || page >= pageCount}
                  onClick={() => setPage((value) => value + 1)}
                >
                  下一页
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current || page >= pageCount}
                  onClick={() => setPage(pageCount)}
                >
                  末页
                </Button>
              </nav>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
