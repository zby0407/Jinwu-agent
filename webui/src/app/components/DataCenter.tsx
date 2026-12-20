"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  fetchDataSources,
  setDataSourceEnabled,
  type ObservationalDataSource,
} from "@/lib/dataSources";
import { DataSourceHeader } from "@/app/components/DataSourceHeader";
import { DataSourceDirectory } from "@/app/components/DataSourceDirectory";
import { DatasetRecordsWorkspace } from "@/app/components/DatasetRecordsWorkspace";
import { AstronomyQueryPanel } from "@/app/components/DataSourceQueryPanel";
import "./data-center.css";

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
  const detailProps = selectedSource && {
    source: selectedSource,
    toggleBusy: busySourceId === selectedSource.id,
    onToggle: (next: boolean) => void toggleSource(selectedSource, next),
    onBack: () => setSelectedId(null),
  };

  return (
    <main
      className="research-page h-full overflow-y-auto [scrollbar-gutter:stable]"
      aria-label="数据中心"
    >
      <div className="dc-root">
        <DataSourceDirectory
          active={!selectedSource}
          sources={sources ?? []}
          loading={loading}
          error={sourcesError}
          onRefresh={load}
          onOpen={(source) => setSelectedId(source.id)}
          onUpdateSettled={load}
        />
        {detailProps &&
          (detailProps.source.query_mode === "local_dataset" ? (
            <DatasetRecordsWorkspace {...detailProps} />
          ) : (
            <>
              <DataSourceHeader {...detailProps} />
              {detailProps.source.enabled ? (
                <AstronomyQueryPanel
                  source={detailProps.source}
                  workbench
                />
              ) : (
                <p
                  role="status"
                  className="dc-empty"
                >
                  此在线数据源已在配置中停用，启用后才能发起查询。
                  {detailProps.source.default_query && (
                    <span>默认查询：{detailProps.source.default_query}</span>
                  )}
                </p>
              )}
            </>
          ))}
      </div>
    </main>
  );
}
