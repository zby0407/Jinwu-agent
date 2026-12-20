"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown as ArrowDownUp,
  ChevronDown,
  ChevronRight,
  History,
  LoaderCircle as Loader2,
  RotateCw as RefreshCw,
  Search,
} from "@/components/kubai-icons";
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
  active,
  sources,
  loading,
  error,
  onRefresh,
  onOpen,
  onUpdateSettled,
}: {
  active: boolean;
  sources: ObservationalDataSource[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpen: (source: ObservationalDataSource) => void;
  onUpdateSettled: () => void;
}) {
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [status, setStatus] = useState("");
  const lastOpened = useRef<string | null>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && lastOpened.current) {
      const selector = `[data-source-id="${CSS.escape(lastOpened.current)}"]`;
      const area = scrollArea.current;
      (area?.querySelector<HTMLButtonElement>(selector) ?? area)?.focus();
      lastOpened.current = null;
    }
  }, [active]);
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
          (!status || statusOf(source) === status) &&
          (category === "all" ||
            (category === "local" && source.query_mode === "local_dataset") ||
            (category === "online" && source.query_mode !== "local_dataset"))
      ),
    [category, sources, status]
  );

  const columns = useMemo<ColumnDef<ObservationalDataSource>[]>(
    () => [
      {
        id: "source",
        accessorFn: (source) => source.title_zh,
        header: "数据源",
        cell: ({ row }) => {
          const source = row.original;
          return (
            <button
              type="button"
              className="dc-source-link"
              title={source.title_zh}
              data-source-id={source.id}
              onClick={() => {
                lastOpened.current = source.id;
                onOpen(source);
              }}
            >
              <span className="dc-source-name">
                <strong>{source.title_zh}</strong>
                <small>{source.id}</small>
                <span className="dc-mobile-source">
                  {source.query_mode === "local_dataset"
                    ? "本地数据集"
                    : source.query_mode.toUpperCase()}{" "}
                  · {source.provider}
                </span>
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
        cell: ({ row }) => (
          <span title={row.original.provider}>{row.original.provider}</span>
        ),
      },
      {
        id: "coverage",
        accessorFn: coverageOf,
        header: "覆盖范围 / 服务端点",
        cell: ({ row }) => (
          <span
            className="dc-mono-cell"
            title={coverageOf(row.original)}
          >
            {coverageOf(row.original)}
          </span>
        ),
      },
      {
        id: "records",
        accessorFn: (source) => source.registration?.row_count ?? -1,
        header: "记录数",
        cell: ({ row }) =>
          row.original.query_mode === "local_dataset" ? (
            <>
              {formatCount(row.original.registration?.row_count)}
              {row.original.registration?.row_count != null && (
                <span className="dc-count-unit"> 条</span>
              )}
            </>
          ) : (
            <span aria-label="在线查询">—</span>
          ),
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
            onClick={() => {
              lastOpened.current = row.original.id;
              onOpen(row.original);
            }}
          >
            <span>
              {row.original.query_mode === "local_dataset"
                ? "浏览记录"
                : "打开查询"}
            </span>
            <ChevronRight
              className="size-3.5"
              aria-hidden="true"
            />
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

  const filters: Array<{
    id: CategoryFilter;
    label: string;
    name: string;
    count: number;
  }> = [
    { id: "all", label: "全部", name: "全部", count: sources.length },
    {
      id: "local",
      label: "本地数据集",
      name: "太阳观测数据集 · 本地数据集",
      count: localCount,
    },
    {
      id: "online",
      label: "在线服务",
      name: "在线观测与档案服务 · 在线服务",
      count: onlineCount,
    },
  ];
  const rows = table.getRowModel().rows;
  if (!active) return null;

  return (
    <>
      <header className="dc-command">
        <div className="dc-command-top">
          <div
            className="dc-stats"
            aria-label="数据源统计"
          >
            <h2>数据源目录</h2>
            <span>{formatCount(sources.length)} 个数据源</span>
            <span>
              本地已接入 {ingestedCount} / {localCount}
            </span>
          </div>
          <div className="dc-actions">
            <button
              type="button"
              className="dc-action"
              aria-label="刷新数据源"
              title="刷新数据源"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw
                className={`size-3.5${loading ? " animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>刷新</span>
            </button>
            <button
              type="button"
              className="dc-action"
              aria-expanded={updatesOpen}
              aria-controls="dc-updates"
              onClick={() => setUpdatesOpen(!updatesOpen)}
            >
              <History
                className="size-4"
                aria-hidden="true"
              />
              更新状态
              <ChevronDown
                className="size-3.5"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
        <div className="dc-controls">
          <div
            className="dc-filters"
            role="group"
            aria-label="数据源分类筛选"
          >
            {filters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={category === filter.id}
                aria-label={`${filter.name} ${filter.count}`}
                onClick={() => setCategory(filter.id)}
              >
                {filter.label}
                {filter.id !== "all" && <span>{filter.count}</span>}
              </button>
            ))}
          </div>
          <div className="dc-search-tools">
            <span role="status">
              {(query || status) && `${rows.length} 项`}
            </span>
            <label className="dc-select">
              <select
                aria-label="按状态筛选"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">全部状态</option>
                {["已接入", "在线可用", "待接入", "已停用"].map((value) => (
                  <option
                    key={value}
                    value={value}
                  >
                    {value}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="size-3.5"
                aria-hidden="true"
              />
            </label>
            <label className="dc-search">
              <Search
                className="size-4 shrink-0"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="搜索数据源"
                placeholder="搜索名称、ID 或机构…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
        </div>
      </header>

      <div className="dc-directory-body">
        <aside
          hidden={!updatesOpen}
          id="dc-updates"
          aria-label="数据更新"
        >
          <UpdateStatusControls
            kind="data"
            className="dc-update-panel"
            onSettled={onUpdateSettled}
          />
        </aside>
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
            <div className="dc-mobile-sort">
              <label className="dc-select">
                排序
                <select
                  aria-label="目录排序"
                  value={sorting[0]?.id ?? ""}
                  onChange={(event) =>
                    setSorting(
                      event.target.value
                        ? [{ id: event.target.value, desc: false }]
                        : []
                    )
                  }
                >
                  <option value="">默认顺序</option>
                  {table
                    .getAllColumns()
                    .filter((c) => c.getCanSort())
                    .map((c) => (
                      <option
                        key={c.id}
                        value={c.id}
                      >
                        {String(c.columnDef.header)}
                      </option>
                    ))}
                </select>
                <ChevronDown
                  className="size-3.5"
                  aria-hidden="true"
                />
              </label>
              {sorting[0] && (
                <button
                  type="button"
                  className="dc-action"
                  onClick={() =>
                    setSorting([{ id: sorting[0].id, desc: !sorting[0].desc }])
                  }
                >
                  {sorting[0].desc ? "降序" : "升序"}
                </button>
              )}
            </div>
            <div
              className="dc-table-wrap"
              ref={scrollArea}
              role="region"
              aria-label="数据源目录滚动区"
              tabIndex={0}
            >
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
                            data-column={header.column.id}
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
                  {rows.map((row) => (
                    <tr key={row.id}>
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          data-column={cell.column.id}
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td
                        className="dc-empty"
                        colSpan={columns.length}
                      >
                        {sources.length ? "没有匹配的数据源。" : "暂无数据源。"}
                        {sources.length > 0 && (
                          <button
                            className="dc-action"
                            type="button"
                            onClick={() => {
                              setCategory("all");
                              setQuery("");
                              setStatus("");
                            }}
                          >
                            清除筛选
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
