"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ExternalLink } from "@/components/kubai-icons";
import { toast } from "sonner";
import {
  fetchDataSources,
  setDataSourceEnabled,
  type ObservationalDataSource,
} from "@/lib/dataSources";
import { ToggleSwitch } from "@/components/ui/switch";
import { DataSourceDirectory } from "@/app/components/DataSourceDirectory";
import { DatasetRecordsWorkspace } from "@/app/components/DatasetRecordsWorkspace";
import { AstronomyQueryPanel } from "@/app/components/DataSourceQueryPanel";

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

function OnlineSourceDetail({
  source,
  toggleBusy,
  onToggle,
}: {
  source: ObservationalDataSource;
  toggleBusy: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <article className="research-detail-panel">
      <header className="research-detail-header">
        <div className="min-w-0">
          <p className="research-eyebrow">ONLINE DATA SERVICE</p>
          <div className="research-data-title-line research-detail-title-line">
            <h3>{source.title_zh}</h3>
            <DataBadge>在线 API</DataBadge>
            <DataBadge>{source.query_mode.toUpperCase()}</DataBadge>
            {!source.enabled && <DataBadge tone="warning">已停用</DataBadge>}
          </div>
          <p>{source.description || "公共在线数据服务。"}</p>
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
          <ExternalAuthorityLink
            url={source.authority_url}
            label="权威来源"
          />
        </div>
      </header>
      <MetaItems
        items={[
          ["ID", source.id],
          ["类型", "在线查询服务"],
          ["提供方", source.provider],
          [
            "权威地址",
            <ExternalAuthorityLink
              key="authority"
              url={source.authority_url}
              label={hostOf(source.authority_url)}
            />,
          ],
          ["查询方式", source.query_mode.toUpperCase()],
          ["默认查询", source.default_query || "—"],
          ["返回上限", "单次最多 200 行"],
        ]}
      />
      <div className="research-detail-body">
        {source.enabled ? (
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

export function DataCenter() {
  const [sources, setSources] = useState<ObservationalDataSource[] | null>(
    null
  );
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);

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
    } finally {
      setLoading(false);
    }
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

  const selectedSource =
    sources?.find((source) => source.id === selectedId) ?? null;
  if (selectedSource?.query_mode === "local_dataset") {
    return (
      <DatasetRecordsWorkspace
        source={selectedSource}
        toggleBusy={busySourceId === selectedSource.id}
        onToggle={(next) => void toggleSource(selectedSource, next)}
        onBack={() => setSelectedId(null)}
      />
    );
  }
  if (selectedSource) {
    return (
      <div className="research-data-center dc-root">
        <button
          type="button"
          className="research-text-action research-back-action"
          onClick={() => setSelectedId(null)}
        >
          <ArrowLeft
            className="size-4"
            aria-hidden="true"
          />
          返回数据源目录
        </button>
        <OnlineSourceDetail
          source={selectedSource}
          toggleBusy={busySourceId === selectedSource.id}
          onToggle={(next) => void toggleSource(selectedSource, next)}
        />
      </div>
    );
  }

  return (
    <DataSourceDirectory
      sources={sources ?? []}
      loading={loading}
      error={sourcesError}
      onRefresh={() => void load()}
      onOpen={(source) => setSelectedId(source.id)}
      onUpdateSettled={() => void load()}
    />
  );
}
