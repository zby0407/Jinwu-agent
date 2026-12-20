import type { ReactNode } from "react";
import { ArrowLeft, ExternalLink } from "@/components/kubai-icons";
import { ToggleSwitch } from "@/components/ui/switch";
import type { ObservationalDataSource } from "@/lib/dataSources";

export type DataSourceHeaderProps = {
  source: ObservationalDataSource;
  toggleBusy: boolean;
  onToggle: (next: boolean) => void;
  onBack: () => void;
};

export function DataSourceHeader({
  source,
  toggleBusy,
  onToggle,
  onBack,
  children,
}: DataSourceHeaderProps & { children?: ReactNode }) {
  const online = source.query_mode !== "local_dataset";
  return (
    <header className="dc-record-heading">
      <div className="dc-identity">
        <button
          type="button"
          className="dc-action"
          aria-label="返回数据源目录"
          title="返回数据源目录"
          onClick={onBack}
        >
          <ArrowLeft
            className="size-4"
            aria-hidden="true"
          />
          目录
        </button>
        <div>
          <h2>{source.title_zh}</h2>
          <p>
            {source.provider} · <span>{source.id}</span>
          </p>
        </div>
      </div>
      <div className="dc-actions">
        <div className="dc-toggle">
          {source.enabled ? "已启用" : "已停用"}
          <ToggleSwitch
            checked={source.enabled}
            disabled={toggleBusy}
            onChange={onToggle}
            label={`启用 ${source.title_zh}`}
          />
        </div>
        {children}
        <a
          className="dc-action"
          href={source.authority_url}
          title={source.authority_url}
          target="_blank"
          rel="noreferrer"
        >
          权威来源{" "}
          <ExternalLink
            className="size-3.5"
            aria-hidden="true"
          />
        </a>
        {online && (
          <a
            className="dc-action"
            href={source.docs_url ?? source.authority_url}
            target="_blank"
            rel="noreferrer"
          >
            API 文档{" "}
            <ExternalLink
              className="size-3.5"
              aria-hidden="true"
            />
          </a>
        )}
      </div>
      {online && (
        <p className="dc-description">
          <strong>{source.query_mode.toUpperCase()}</strong>
          {source.description || "公共在线数据服务。"}
          <span>单次最多 200 行</span>
        </p>
      )}
    </header>
  );
}
