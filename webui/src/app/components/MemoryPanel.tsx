"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Fingerprint,
  History,
  Network,
  RotateCw as RefreshCw,
} from "@/components/kubai-icons";
import { setMemorySeenAt } from "@/lib/memoryActivity";
import { ObservationGraph } from "@/app/components/ObservationGraph";
import {
  IdentityTab,
  type MemoryListingClient,
} from "@/app/components/IdentityTab";
import {
  HistoryTab,
  type AuditEventClient,
  type ExecEntryClient,
  type MemoryLayerStatsClient,
  type TimelineItem,
} from "@/app/components/HistoryTab";
import type { ObsGraphData } from "@/lib/observationGraph";
import { cn } from "@/lib/utils";

interface MemoryPanelProps {
  initialTab?: "identity" | "knowledge" | "history" | null;
  initialObsId?: string | null;
  initialExecId?: string | null;
}

type MemoryTab = "identity" | "knowledge" | "history";

interface MemoryHistoryResponse {
  events: AuditEventClient[];
  stats: MemoryLayerStatsClient;
  db_available: boolean;
  db_exists: boolean;
}

function isMemoryTab(value: unknown): value is MemoryTab {
  return value === "identity" || value === "knowledge" || value === "history";
}

export function MemoryPanel({
  initialTab,
  initialObsId,
  initialExecId,
}: MemoryPanelProps = {}) {
  const [listing, setListing] = useState<MemoryListingClient | null>(null);
  const [listingLoading, setListingLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<MemoryTab>(
    isMemoryTab(initialTab) ? initialTab : "identity"
  );
  const [obsData, setObsData] = useState<ObsGraphData | null>(null);
  const [obsLoading, setObsLoading] = useState(false);
  const [obsError, setObsError] = useState<string | null>(null);

  const [execData, setExecData] = useState<{
    entries: ExecEntryClient[];
    truncated: boolean;
  } | null>(null);
  const [execLoading, setExecLoading] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);

  const [historyData, setHistoryData] = useState<MemoryHistoryResponse | null>(
    null
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [highlightObsId, setHighlightObsId] = useState<string | null>(
    initialObsId ?? null
  );

  const obsReqRef = useRef(0);
  const execReqRef = useRef(0);
  const historyReqRef = useRef(0);

  const loadListing = useCallback(async () => {
    setListingLoading(true);
    try {
      const res = await fetch("/api/memory", { cache: "no-store" });
      const data = (await res.json()) as MemoryListingClient;
      if (!res.ok) return;
      setListing(data);
      const latest = (data.entries ?? []).reduce(
        (max, e) => (e.mtime > max ? e.mtime : max),
        0
      );
      if (latest > 0) setMemorySeenAt(latest);
    } catch {
      void 0;
    } finally {
      setListingLoading(false);
    }
  }, []);

  const loadObservations = useCallback(async () => {
    const reqId = ++obsReqRef.current;
    setObsLoading(true);
    setObsError(null);
    try {
      const res = await fetch(
        "/api/memory/observations?include_invalidated=true",
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => ({}));
      if (reqId !== obsReqRef.current) return;
      if (!res.ok)
        throw new Error((data as { error?: string }).error || "加载失败。");
      setObsData(data as ObsGraphData);
    } catch (e) {
      if (reqId !== obsReqRef.current) return;
      setObsError(e instanceof Error ? e.message : "加载失败。");
    } finally {
      if (reqId === obsReqRef.current) setObsLoading(false);
    }
  }, []);

  const loadExecutions = useCallback(async () => {
    const reqId = ++execReqRef.current;
    setExecLoading(true);
    setExecError(null);
    try {
      const res = await fetch("/api/memory/executions", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (reqId !== execReqRef.current) return;
      if (!res.ok)
        throw new Error((data as { error?: string }).error || "加载失败。");
      setExecData(data as { entries: ExecEntryClient[]; truncated: boolean });
    } catch (e) {
      if (reqId !== execReqRef.current) return;
      setExecError(e instanceof Error ? e.message : "加载失败。");
    } finally {
      if (reqId === execReqRef.current) setExecLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    const reqId = ++historyReqRef.current;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch("/api/memory/history", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (reqId !== historyReqRef.current) return;
      if (!res.ok)
        throw new Error((data as { error?: string }).error || "加载失败。");
      setHistoryData(data as MemoryHistoryResponse);
    } catch (e) {
      if (reqId !== historyReqRef.current) return;
      setHistoryError(e instanceof Error ? e.message : "加载失败。");
    } finally {
      if (reqId === historyReqRef.current) setHistoryLoading(false);
    }
  }, []);

  const refreshHistory = useCallback(() => {
    void loadExecutions();
    void loadObservations();
    void loadHistory();
  }, [loadExecutions, loadObservations, loadHistory]);

  useEffect(() => {
    void loadListing();
  }, [loadListing]);

  useEffect(() => {
    if (isMemoryTab(initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!initialObsId) {
      setHighlightObsId(null);
      return;
    }
    setHighlightObsId(initialObsId);
    setActiveTab("knowledge");
  }, [initialObsId]);

  useEffect(() => {
    if (initialExecId) setActiveTab("history");
  }, [initialExecId]);

  useEffect(() => {
    if (activeTab !== "history") return;
    refreshHistory();
    const id = setInterval(refreshHistory, 30_000);
    return () => clearInterval(id);
  }, [activeTab, refreshHistory]);

  useEffect(() => {
    if (activeTab === "knowledge" && !obsData && !obsLoading) {
      void loadObservations();
    }
  }, [activeTab, obsData, obsLoading, loadObservations]);

  const timelineItems = useMemo<TimelineItem[] | null>(() => {
    if (!execData && !obsData && !historyData) return null;
    const items: TimelineItem[] = [];
    for (const e of execData?.entries ?? []) {
      items.push({ kind: "execution", ...e });
    }
    for (const n of obsData?.nodes ?? []) {
      items.push({
        kind: "observation",
        key: n.key || n.id,
        id: n.id,
        created_at: n.created_at,
        summary: n.summary,
        memory_type: n.memory_type,
        scope: n.scope,
        scope_id: n.scope_id,
        project_name: n.project_name,
        obs_kind: n.kind,
        status: n.status,
        pinned: n.pinned,
      });
    }
    for (const ev of historyData?.events ?? []) {
      items.push({ kind: "audit", ...ev });
    }
    items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return items;
  }, [execData, obsData, historyData]);

  const TABS = [
    { id: "identity" as const, label: "三层档案", Icon: Fingerprint },
    { id: "knowledge" as const, label: "记忆图谱", Icon: Network },
    { id: "history" as const, label: "审计与历史", Icon: History },
  ];

  const handleTabClick = (id: MemoryTab) => {
    setActiveTab(id);
    if (id !== "knowledge") setHighlightObsId(null);
  };

  const handleNavigateToObs = (obsKeyOrId: string) => {
    setHighlightObsId(obsKeyOrId);
    setActiveTab("knowledge");
  };

  const isRefreshing =
    activeTab === "history"
      ? execLoading || obsLoading || historyLoading
      : activeTab === "knowledge"
      ? obsLoading
      : listingLoading;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex flex-shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold sm:text-2xl">金乌记忆</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            三层自演化记忆系统（Bot 记忆 · 项目记忆 · 全局记忆），持续沉淀你的研究偏好、项目规范与实验经验。
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (activeTab === "history") {
              refreshHistory();
            } else if (activeTab === "knowledge") {
              void loadObservations();
            } else {
              void loadListing();
            }
          }}
          disabled={isRefreshing}
          aria-label="刷新"
          title="刷新"
          className="mt-0.5 flex-shrink-0 rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <RefreshCw
            className={`size-4 ${isRefreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>
      </header>

      <div
        className="grid flex-shrink-0 grid-cols-3 gap-1 border-b border-border px-2 pt-1 sm:flex sm:items-center sm:px-3"
        role="tablist"
        aria-label="记忆视图"
      >
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => handleTabClick(id)}
            className={cn(
              "flex min-w-0 items-center justify-center gap-1 rounded-t-md border-b-2 px-1.5 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:gap-1.5 sm:px-3 sm:text-sm",
              activeTab === id
                ? "border-[var(--brand)] bg-accent text-foreground"
                : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <Icon
              className="size-3.5"
              aria-hidden="true"
            />
            {label}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {activeTab === "identity" && (
          <IdentityTab
            listing={listing}
            listingLoading={listingLoading}
            onSaved={() => void loadListing()}
          />
        )}
        {activeTab === "knowledge" && (
          <ObservationGraph
            data={obsData}
            loading={obsLoading}
            error={obsError}
            highlightNodeId={highlightObsId}
            onMutated={() => {
              void loadObservations();
              if (historyData) void loadHistory();
            }}
          />
        )}
        {activeTab === "history" && (
          <div className="flex min-h-0 w-full flex-1 flex-col">
            <HistoryTab
              items={timelineItems}
              stats={historyData?.stats ?? null}
              truncated={Boolean(execData?.truncated)}
              loading={execLoading || obsLoading || historyLoading}
              error={execError || obsError || historyError}
              highlightExecId={initialExecId}
              onRefresh={refreshHistory}
              onNavigateToObs={handleNavigateToObs}
            />
          </div>
        )}
      </div>
    </div>
  );
}
