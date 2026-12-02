"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Database,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Satellite,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  downloadDataSourceCsv,
  fetchDataSources,
  setDataSourceEnabled,
  type ObservationalDataSource,
} from "@/lib/dataSources";
import { ToggleSwitch } from "@/components/ui/switch";
import { DatasetPreview } from "@/app/components/SourcePreview";
import { AstronomyQueryPanel } from "@/app/components/DataSourceQueryPanel";
import { UpdateStatusControls } from "@/app/components/UpdateStatusControls";

type Selection = { kind: "dataset"; id: string };

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return value.slice(0, 10);
}

function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${value} B`;
}

function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("zh-CN");
}

function hostOf(url: string | undefined): string {
  if (!url) return "—";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function DataBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "warning" | "muted";
}) {
  return (
    <span
      className="research-data-badge"
      data-tone={tone}
    >
      {children}
    </span>
  );
}

function MetaItems({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="research-detail-meta">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ExternalAuthorityLink({ url, label }: { url: string; label: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="research-detail-link"
    >
      {label}
      <ExternalLink
        className="size-3.5"
        aria-hidden="true"
      />
    </a>
  );
}

function SourceRow({
  icon,
  title,
  description,
  meta,
  badges,
  actionLabel,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  meta: string;
  badges: ReactNode;
  actionLabel: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="dc-cell"
      onClick={onOpen}
    >
      <span className="dc-cell-top">
        <span
          className="dc-cell-icon"
          aria-hidden="true"
        >
          {icon}
        </span>
        <span className="dc-cell-heading">
          <span className="research-data-title-line">
            <strong>{title}</strong>
            {badges}
          </span>
        </span>
        <span className="dc-cell-open">
          {actionLabel}
          <ArrowRight
            className="size-3.5"
            aria-hidden="true"
          />
        </span>
      </span>
      <span className="dc-cell-desc">{description}</span>
      <span className="dc-cell-meta">{meta}</span>
    </button>
  );
}

function SourceGroup({
  title,
  count,
  subtitle,
  children,
}: {
  title: string;
  count: number;
  subtitle?: string;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section
      className="dc-section"
      aria-labelledby={`${title}-heading`}
    >
      <div className="dc-section-bar">
        <div className="dc-section-title">
          <h3 id={`${title}-heading`}>{title}</h3>
          {subtitle && <span className="dc-section-sub">{subtitle}</span>}
        </div>
        <span className="dc-section-count font-mono">{count} 项</span>
      </div>
      <div className="dc-grid">{children}</div>
    </section>
  );
}

function datasetStatus(source: ObservationalDataSource) {
  if (source.query_mode !== "local_dataset") return "online" as const;
  return source.registration ? ("ingested" as const) : ("missing" as const);
}

function datasetBadges(source: ObservationalDataSource) {
  const status = datasetStatus(source);
  return (
    <>
      <DataBadge tone={status === "missing" ? "muted" : "success"}>
        {source.query_mode === "local_dataset"
          ? status === "ingested"
            ? "本地数据 · 已接入"
            : "本地数据 · 未接入"
          : "在线 API"}
      </DataBadge>
      {source.query_mode !== "local_dataset" && (
        <DataBadge>{source.query_mode.toUpperCase()}</DataBadge>
      )}
      {!source.enabled && <DataBadge tone="warning">已停用</DataBadge>}
    </>
  );
}

function datasetRowMeta(source: ObservationalDataSource): string {
  if (source.query_mode !== "local_dataset") {
    return [
      source.provider,
      `端点 ${hostOf(source.authority_url)}`,
      source.enabled ? "支持在线查询" : "查询已停用",
    ].join(" · ");
  }
  const registration = source.registration;
  if (!registration) {
    return [
      source.provider,
      `来源 ${hostOf(source.authority_url)}`,
      "尚未接入数据文件",
    ].join(" · ");
  }
  const parts = [source.provider];
  if (registration.coverage_start || registration.coverage_end) {
    parts.push(
      `覆盖 ${formatDate(registration.coverage_start)} 至 ${formatDate(
        registration.coverage_end
      )}`
    );
  }
  if (registration.row_count != null)
    parts.push(`${formatCount(registration.row_count)} 行`);
  if (registration.bytes != null) parts.push(formatBytes(registration.bytes));
  return parts.join(" · ");
}

function DatasetDetail({
  source,
  toggleBusy,
  onToggle,
}: {
  source: ObservationalDataSource;
  toggleBusy: boolean;
  onToggle: (next: boolean) => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const registration = source.registration;
  const isLocal = source.query_mode === "local_dataset";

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
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "数据下载失败。");
    } finally {
      setDownloading(false);
    }
  }

  const rows: Array<[string, ReactNode]> = [
    ["ID", source.id],
    ["类型", isLocal ? "内置观测数据集" : "在线查询服务"],
    ["提供方", source.provider],
    [
      "权威地址",
      <ExternalAuthorityLink
        key="authority"
        url={source.authority_url}
        label={hostOf(source.authority_url)}
      />,
    ],
  ];
  if (isLocal) {
    rows.push(
      [
        "覆盖范围",
        registration
          ? `${formatDate(registration.coverage_start)} 至 ${formatDate(
              registration.coverage_end
            )}`
          : "—",
      ],
      ["记录数", formatCount(registration?.row_count)],
      ["文件大小", formatBytes(registration?.bytes)],
      [
        "最近获取",
        formatDate(registration?.retrieved_at ?? registration?.registered_at),
      ],
      ["存储路径", registration?.data_path ?? "—"]
    );
  } else {
    rows.push(
      ["查询方式", source.query_mode.toUpperCase()],
      ["默认对象 / 查询", source.default_query || "—"],
      ["返回上限", "单次最多 200 行"]
    );
  }

  return (
    <article className="research-detail-panel">
      <header className="research-detail-header">
        <div className="min-w-0">
          <p className="research-eyebrow">
            {isLocal ? "OBSERVATIONAL DATASET" : "ONLINE DATA SERVICE"}
          </p>
          <div className="research-data-title-line research-detail-title-line">
            <h3>{source.title_zh}</h3>
            {datasetBadges(source)}
          </div>
          <p>{source.description || "系统内置数据源。"}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
            <span>{source.enabled ? "已启用" : "已停用"}</span>
            <ToggleSwitch
              checked={source.enabled}
              disabled={toggleBusy}
              onChange={onToggle}
              label={`启用 ${source.title_zh}`}
            />
          </div>
          {isLocal && (
            <button
              type="button"
              className="research-detail-link disabled:cursor-wait disabled:opacity-60"
              onClick={downloadCsv}
              disabled={downloading}
            >
              {downloading ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Download className="size-3.5" aria-hidden="true" />}
              {downloading ? "正在下载…" : "下载 CSV"}
            </button>
          )}
          <ExternalAuthorityLink
            url={source.authority_url}
            label="权威来源"
          />
        </div>
      </header>
      <MetaItems items={rows} />
      <div className="research-detail-body">
        {isLocal ? (
          <>
            <div className="research-detail-body-heading">
              <h4>数据预览</h4>
              <p>浏览本地数据表格样例，或打开完整数据分页查看。</p>
            </div>
            <DatasetPreview
              key={source.id}
              datasetId={source.id}
              ingested={Boolean(registration)}
              tableOnly
            />
          </>
        ) : source.enabled ? (
          <AstronomyQueryPanel
            source={source}
            showDescription={false}
          />
        ) : (
          <div className="research-detail-empty">
            此在线数据源已在配置中停用，启用后才能发起查询。
          </div>
        )}
      </div>
    </article>
  );
}

type CategoryFilter = "all" | "local" | "online";

export function DataCenter() {
  const [sources, setSources] = useState<ObservationalDataSource[] | null>(
    null
  );
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const catalog = await fetchDataSources();
      setSources(catalog.sources);
      setSourcesError(null);
    } catch (error) {
      setSources(null);
      setSourcesError(
        error instanceof Error ? error.message : "无法读取内置数据源目录。"
      );
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleSource = useCallback(
    async (source: ObservationalDataSource, next: boolean) => {
      setBusySourceId(source.id);
      try {
        await setDataSourceEnabled(source.id, next);
        setSources((current) =>
          (current ?? []).map((item) =>
            item.id === source.id ? { ...item, enabled: next } : item
          )
        );
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "切换观测数据源失败。"
        );
      } finally {
        setBusySourceId(null);
      }
    },
    []
  );

  useEffect(() => {
    if (!selection) return;
    const exists = (sources ?? []).some((item) => item.id === selection.id);
    if (sources !== null && !exists) setSelection(null);
  }, [selection, sources]);

  const selectedDataset =
    selection?.kind === "dataset"
      ? (sources ?? []).find((item) => item.id === selection.id) ?? null
      : null;

  const localDatasets = useMemo(
    () =>
      (sources ?? []).filter((source) => source.query_mode === "local_dataset"),
    [sources]
  );
  const onlineSources = useMemo(
    () =>
      (sources ?? []).filter((source) => source.query_mode !== "local_dataset"),
    [sources]
  );
  const ingestedCount = localDatasets.filter((source) =>
    Boolean(source.registration)
  ).length;
  const totalCount = (sources ?? []).length;

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matchSource = useCallback(
    (source: ObservationalDataSource) => {
      if (!normalizedQuery) return true;
      return [
        source.title_zh,
        source.provider,
        source.description ?? "",
        source.id,
        source.query_mode,
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(normalizedQuery);
    },
    [normalizedQuery]
  );
  const visibleLocal = useMemo(
    () =>
      category === "all" || category === "local"
        ? localDatasets.filter(matchSource)
        : [],
    [category, localDatasets, matchSource]
  );
  const visibleOnline = useMemo(
    () =>
      category === "all" || category === "online"
        ? onlineSources.filter(matchSource)
        : [],
    [category, matchSource, onlineSources]
  );
  const filterTabs: Array<{
    id: CategoryFilter;
    label: string;
    count: number;
  }> = [
    { id: "all", label: "全部", count: totalCount },
    { id: "local", label: "太阳观测数据集", count: localDatasets.length },
    { id: "online", label: "在线观测与档案服务", count: onlineSources.length },
  ];

  if (selectedDataset) {
    return (
      <div className="research-data-center">
        <UpdateStatusControls
          kind="data"
          className="mb-3"
          onSettled={() => void load()}
        />
        <button
          type="button"
          className="research-text-action research-back-action"
          onClick={() => setSelection(null)}
        >
          <ArrowLeft
            className="size-4"
            aria-hidden="true"
          />
          返回数据源目录
        </button>
        <DatasetDetail
          source={selectedDataset}
          toggleBusy={busySourceId === selectedDataset.id}
          onToggle={(next) => void toggleSource(selectedDataset, next)}
        />
      </div>
    );
  }

  const visibleTotal = visibleLocal.length + visibleOnline.length;

  return (
    <div className="research-data-center dc-root">
      <header className="dc-command">
        <div className="dc-command-top">
          <div
            className="dc-stats"
            aria-label="数据源统计"
          >
            <strong className="dc-stats-total font-mono">
              {formatCount(totalCount)}
              <span> 个数据源</span>
            </strong>
            <span className="dc-stat-pill">
              <em className="font-mono not-italic">{ingestedCount}</em> 个本地数据集已接入
            </span>
            <span className="dc-stat-pill">
              <em className="font-mono not-italic">{onlineSources.length}</em> 个在线服务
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
                placeholder="筛选名称、机构或协议…"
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
              onClick={() => void load()}
            >
              <RefreshCw
                className={cn("size-3.5", loading && "animate-spin")}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
        <UpdateStatusControls
          kind="data"
          className="mb-3"
          onSettled={() => void load()}
        />
        <div
          className="dc-filter-bar"
          role="group"
          aria-label="数据源分类筛选"
        >
          {filterTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              className="dc-filter-pill"
              aria-pressed={category === item.id}
              onClick={() => setCategory(item.id)}
            >
              <span>{item.label}</span>
              <span className="dc-filter-count font-mono">{item.count}</span>
            </button>
          ))}
        </div>
      </header>

      {loading && !sources ? (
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
      ) : (
        <>
          {sourcesError && (
            <div
              className="research-data-errors"
              role="alert"
            >
              <p>观测数据源：{sourcesError}</p>
            </div>
          )}

          <SourceGroup
            title="太阳观测数据集"
            subtitle="内置可离线复现序列与极值档案"
            count={visibleLocal.length}
          >
            {visibleLocal.map((source) => (
              <SourceRow
                key={source.id}
                icon={<Database className="size-3.5" />}
                title={source.title_zh}
                description={source.description || "官方太阳活动观测数据集。"}
                meta={datasetRowMeta(source)}
                badges={datasetBadges(source)}
                actionLabel="预览"
                onOpen={() => setSelection({ kind: "dataset", id: source.id })}
              />
            ))}
          </SourceGroup>

          <SourceGroup
            title="在线观测与档案服务"
            subtitle="公共天文台与空间天气实时查询接口"
            count={visibleOnline.length}
          >
            {visibleOnline.map((source) => (
              <SourceRow
                key={source.id}
                icon={<Satellite className="size-3.5" />}
                title={source.title_zh}
                description={source.description || "公共在线数据服务。"}
                meta={datasetRowMeta(source)}
                badges={datasetBadges(source)}
                actionLabel="查询"
                onOpen={() => setSelection({ kind: "dataset", id: source.id })}
              />
            ))}
          </SourceGroup>

          {!sourcesError && totalCount === 0 && (
            <div className="research-detail-empty">
              后端尚未返回任何内置数据源。
            </div>
          )}

          {totalCount > 0 && visibleTotal === 0 && (
            <div className="research-detail-empty">
              没有匹配「{query}」的数据源。
            </div>
          )}
        </>
      )}
    </div>
  );
}
