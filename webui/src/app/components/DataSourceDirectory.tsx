"use client";

import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown as ArrowDownUp, Database, LoaderCircle as Loader2, RotateCw as RefreshCw, Satellite, Search } from "@/components/kubai-icons";
import { UpdateStatusControls } from "@/app/components/UpdateStatusControls";
import type { ObservationalDataSource } from "@/lib/dataSources";

type CategoryFilter = "all" | "local" | "online";

function formatCount(value: number | null | undefined): string {
  return value == null ? "—" : value.toLocaleString("zh-CN");
}

function coverageOf(source: ObservationalDataSource): string {
  const registration = source.registration;
  if (registration?.coverage_start || registration?.coverage_end) {
    return `${registration.coverage_start ?? "未知"} — ${
      registration.coverage_end ?? "未知"
    }`;
  }
  try {
    return new URL(source.authority_url).host;
  } catch {
    return source.authority_url;
  }
}

function statusOf(source: ObservationalDataSource): string {
  if (source.query_mode !== "local_dataset") {
    return source.enabled ? "在线可用" : "已停用";
  }
  if (!source.registration) return "待接入";
  return source.enabled ? "已接入" : "已停用";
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

export function DataSourceDirectory({
  sources,
  loading,
  error,
  onRefresh,
  onOpen,
  onUpdateSettled,
}: {
  sources: ObservationalDataSource[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpen: (source: ObservationalDataSource) => void;
  onUpdateSettled: () => void;
}) {
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const localCount = sources.filter(
    (source) => source.query_mode === "local_dataset"
  ).length;
  const ingestedCount = sources.filter(
    (source) => source.query_mode === "local_dataset" && source.registration
  ).length;
  const onlineCount = sources.length - localCount;

  const filteredSources = useMemo(
    () =>
      sources.filter(
        (source) =>
          category === "all" ||
          (category === "local" && source.query_mode === "local_dataset") ||
          (category === "online" && source.query_mode !== "local_dataset")
      ),
    [category, sources]
  );

  const columns = useMemo<ColumnDef<ObservationalDataSource>[]>(
    () => [
      {
        id: "source",
        accessorFn: (source) => source.title_zh,
        header: "数据源",
        cell: ({ row }) => {
          const source = row.original;
          const local = source.query_mode === "local_dataset";
          const Icon = local ? Database : Satellite;
          return (
            <button
              type="button"
              className="dc-source-link"
              onClick={() => onOpen(source)}
            >
              <span className="dc-source-icon">
                <Icon
                  className="size-4"
                  aria-hidden="true"
                />
              </span>
              <span className="dc-source-name">
                <strong>{source.title_zh}</strong>
                <small>{source.id}</small>
              </span>
            </button>
          );
        },
      },
      {
        id: "type",
        accessorFn: (source) =>
          source.query_mode === "local_dataset"
            ? "本地数据集"
            : source.query_mode.toUpperCase(),
        header: "类型",
        cell: ({ row }) =>
          row.original.query_mode === "local_dataset"
            ? "本地数据集"
            : row.original.query_mode.toUpperCase(),
      },
      {
        id: "provider",
        accessorKey: "provider",
        header: "数据机构",
      },
      {
        id: "coverage",
        accessorFn: coverageOf,
        header: "覆盖范围 / 服务端点",
        cell: ({ row }) => (
          <span className="dc-mono-cell">{coverageOf(row.original)}</span>
        ),
      },
      {
        id: "records",
        accessorFn: (source) => source.registration?.row_count ?? -1,
        header: "记录数",
        cell: ({ row }) =>
          row.original.query_mode === "local_dataset"
            ? formatCount(row.original.registration?.row_count)
            : "在线查询",
      },
      {
        id: "status",
        accessorFn: statusOf,
        header: "状态",
        cell: ({ row }) => (
          <span
            className="dc-status"
            data-tone={
              statusOf(row.original) === "已停用"
                ? "muted"
                : statusOf(row.original) === "待接入"
                ? "warning"
                : "success"
            }
          >
            <span aria-hidden="true" />
            {statusOf(row.original)}
          </span>
        ),
      },
      {
        id: "action",
        enableSorting: false,
        header: "",
        cell: ({ row }) => (
          <button
            type="button"
            className="dc-open-action"
            onClick={() => onOpen(row.original)}
          >
            {row.original.query_mode === "local_dataset"
              ? "浏览记录"
              : "打开查询"}
          </button>
        ),
      },
    ],
    [onOpen]
  );

  const table = useReactTable({
    data: filteredSources,
    columns,
    state: { globalFilter: query, sorting },
    onGlobalFilterChange: setQuery,
    onSortingChange: setSorting,
    sortDescFirst: false,
    globalFilterFn: (row, _columnId, value: string) => {
      const source = row.original;
      const searchable = [
        source.title_zh,
        source.id,
        source.provider,
        source.description,
        source.query_mode,
        coverageOf(source),
        statusOf(source),
      ]
        .join(" ")
        .toLocaleLowerCase();
      return searchable.includes(value.trim().toLocaleLowerCase());
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const filters: Array<{ id: CategoryFilter; label: string; count: number }> = [
    { id: "all", label: "全部", count: sources.length },
    { id: "local", label: "太阳观测数据集", count: localCount },
    { id: "online", label: "在线观测与档案服务", count: onlineCount },
  ];

  return (
    <div className="research-data-center dc-root">
      <header className="dc-command">
        <div className="dc-command-top">
          <div
            className="dc-stats"
            aria-label="数据源统计"
          >
            <strong className="dc-stats-total font-mono">
              {formatCount(sources.length)}
              <span> 个数据源</span>
            </strong>
            <span className="dc-stat-pill">
              <em className="font-mono not-italic">{ingestedCount}</em>{" "}
              个本地数据集已接入
            </span>
            <span className="dc-stat-pill">
              <em className="font-mono not-italic">{onlineCount}</em> 个在线服务
            </span>
          </div>
          <div className="dc-command-actions">
            <label className="dc-search">
              <Search
                className="size-3.5 shrink-0"
                aria-hidden="true"
              />
              <input
                aria-label="搜索数据源"
                placeholder="搜索名称、机构或状态…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <button
              type="button"
              className="research-icon-action dc-refresh"
              aria-label="刷新数据源"
              title="刷新数据源"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw
                className={`size-3.5${loading ? " animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
        <details className="dc-update-details">
          <summary>
            <span>
              <RefreshCw
                className="size-3.5"
                aria-hidden="true"
              />
              更新状态
            </span>
            <span className="dc-update-hint">检查权威数据源并获取最新记录</span>
          </summary>
          <UpdateStatusControls
            kind="data"
            className="dc-update-panel"
            onSettled={onUpdateSettled}
          />
        </details>
        <div
          className="dc-filter-bar"
          role="group"
          aria-label="数据源分类筛选"
        >
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className="dc-filter-pill"
              aria-pressed={category === filter.id}
              onClick={() => setCategory(filter.id)}
            >
              <span>{filter.label}</span>
              <span className="dc-filter-count font-mono">{filter.count}</span>
            </button>
          ))}
        </div>
      </header>

      {loading && sources.length === 0 ? (
        <div
          className="research-loading"
          role="status"
        >
          <Loader2
            className="size-4 animate-spin"
            aria-hidden="true"
          />
          正在读取数据源目录…
        </div>
      ) : error ? (
        <div
          className="research-data-errors"
          role="alert"
        >
          观测数据源：{error}
        </div>
      ) : (
        <section
          className="dc-directory"
          aria-label="数据源列表"
        >
          <div className="dc-directory-heading">
            <div>
              <h2>数据源目录</h2>
              <p>按列排序，选择数据集浏览观测记录或发起在线查询</p>
            </div>
            <span>{table.getRowModel().rows.length} 项</span>
          </div>
          <div className="dc-table-wrap">
            <table
              className="dc-table"
              aria-label="数据源目录"
            >
              <thead>
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => {
                      const label =
                        typeof header.column.columnDef.header === "string"
                          ? header.column.columnDef.header
                          : header.column.id;
                      return (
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
                          {header.isPlaceholder ? null : header.column.getCanSort() ? (
                            <button
                              type="button"
                              aria-label={`按${label}排序`}
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              {flexRender(
                                header.column.columnDef.header,
                                header.getContext()
                              )}
                              {sortIcon(header.column.getIsSorted())}
                            </button>
                          ) : (
                            flexRender(
                              header.column.columnDef.header,
                              header.getContext()
                            )
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id}>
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
                {table.getRowModel().rows.length === 0 && (
                  <tr>
                    <td
                      className="dc-empty"
                      colSpan={columns.length}
                    >
                      没有匹配的数据源。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
