"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  History,
  Library,
  Link2,
  Loader2,
  Network,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
} from "lucide-react";
import {
  KnowledgeDetailDrawer,
  type DrawerSelection,
} from "@/app/components/KnowledgeDetailDrawer";
import {
  KnowledgeGraphCanvas,
  type UnifiedGraphEdge,
  type UnifiedGraphNode,
} from "@/app/components/KnowledgeGraphCanvas";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { cn } from "@/lib/utils";
import {
  adjudicateKbConflict,
  fetchKbBuiltInWiki,
  fetchKbConflicts,
  fetchKbEntry,
  fetchKbGraph,
  fetchKbGrowth,
  fetchKbSources,
  fetchKbWikiPatches,
  runKbGrowth,
  uploadKbDocuments,
  type KbBuiltInCatalogEntry,
  type KbBuiltInWiki,
  type KbConflictRow,
  type KbEntryDetail,
  type KbGraph,
  type KbGrowthDashboard,
  type KbSourceSummary,
  type KbWikiCandidatePatch,
} from "@/lib/knowledgeBase";

const MODULE_LABELS: Record<string, string> = {
  solar_cycle: "太阳活动周",
  dynamo_and_polar_field: "发电机与极区场",
  indicators_and_features: "观测指标与特征",
  active_regions_and_flares: "活动区与耀斑",
  data_sources: "数据来源",
  experiment_paradigms: "检验方法",
  hypothesis_templates: "假设模板",
  evidence_review: "证据审查",
  research_memory: "研究记忆",
};

const MODULE_ORDER = [
  "solar_cycle",
  "dynamo_and_polar_field",
  "indicators_and_features",
  "active_regions_and_flares",
  "data_sources",
  "experiment_paradigms",
  "hypothesis_templates",
  "evidence_review",
  "research_memory",
];

const TYPE_LABELS: Record<string, string> = {
  concept: "概念",
  mechanism: "机制",
  data_source: "数据",
  experiment_paradigm: "方法",
  hypothesis_template: "模板",
  finding: "发现",
  counterexample: "反例",
  lesson: "执行经验",
};

const FIELD_LABELS: Record<string, string> = {
  definition: "定义与概述",
  claim: "核心主张",
  mechanism: "作用机制",
  scope: "适用范围",
  observations: "观测依据",
  predictions: "可观测预测",
  falsifiers: "证伪条件",
  confounders: "混杂与替代解释",
  limitations: "局限",
  method: "检验方法",
  collection_method: "数据与使用边界",
  design: "检验设计",
  structure: "假设结构",
  procedure: "实施步骤",
  usage: "在假设阶段如何使用",
  evidence: "证据",
  caveats: "注意事项",
  failure_mode: "失败模式",
  remediation: "修复或规避方法",
};

type WikiMode = "wiki" | "graph" | "evolution";

function valueAsMarkdown(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        typeof item === "string"
          ? `- ${item}`
          : `- ${JSON.stringify(item, null, 2)}`
      )
      .join("\n");
  }
  if (value === null || value === undefined) return "";
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

function formatRate(value: unknown): string {
  if (typeof value !== "number" || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export function KnowledgePanel({
  refreshSignal = 0,
  onAskJinwu,
}: {
  refreshSignal?: number;
  onAskJinwu?: (prompt: string) => void;
}) {
  const [mode, setMode] = useState<WikiMode>("wiki");
  const [refreshKey, setRefreshKey] = useState(0);
  const [search, setSearch] = useState("");
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});

  // Data states
  const [wiki, setWiki] = useState<KbBuiltInWiki | null>(null);
  const [graph, setGraph] = useState<KbGraph | null>(null);
  const [sources, setSources] = useState<KbSourceSummary[]>([]);
  const [growth, setGrowth] = useState<KbGrowthDashboard | null>(null);
  const [conflicts, setConflicts] = useState<KbConflictRow[]>([]);
  const [patches, setPatches] = useState<KbWikiCandidatePatch[]>([]);

  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [entryDetail, setEntryDetail] = useState<KbEntryDetail | null>(null);
  const [entryLoading, setEntryLoading] = useState(false);

  // Graph view state
  const [graphFilter, setGraphFilter] = useState<
    "all" | "entry" | "paper" | "attention"
  >("all");
  const [drawer, setDrawer] = useState<DrawerSelection | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningGrowth, setRunningGrowth] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.allSettled([
      fetchKbBuiltInWiki(),
      fetchKbGraph(220),
      fetchKbSources({ limit: 150 }),
      fetchKbGrowth(),
      fetchKbConflicts(50),
      fetchKbWikiPatches({ status: "pending", limit: 50 }),
    ])
      .then((results) => {
        if (cancelled) return;
        const [
          wikiRes,
          graphRes,
          sourcesRes,
          growthRes,
          conflictsRes,
          patchesRes,
        ] = results;

        if (wikiRes.status === "fulfilled") {
          setWiki(wikiRes.value);
          const live = wikiRes.value.catalog_entries.filter((e) => e.live !== null);
          setSelectedEntryId((curr) =>
            curr && live.some((e) => e.id === curr) ? curr : live[0]?.id ?? null
          );
          if (!wikiRes.value.available) {
            setError(wikiRes.value.error || "太阳活动 Wiki 暂时不可用。");
          }
        } else {
          setError("无法连接太阳活动 Wiki，请检查后端服务。");
        }

        if (graphRes.status === "fulfilled") setGraph(graphRes.value);
        if (sourcesRes.status === "fulfilled") setSources(sourcesRes.value);
        if (growthRes.status === "fulfilled") setGrowth(growthRes.value);
        if (conflictsRes.status === "fulfilled")
          setConflicts(conflictsRes.value.conflicts);
        if (patchesRes.status === "fulfilled") setPatches(patchesRes.value);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, refreshSignal]);

  // Fetch active wiki entry detail when in wiki mode
  useEffect(() => {
    if (!selectedEntryId) {
      setEntryDetail(null);
      return;
    }
    let cancelled = false;
    setEntryLoading(true);
    fetchKbEntry(selectedEntryId)
      .then((data) => {
        if (!cancelled) setEntryDetail(data);
      })
      .catch(() => {
        if (!cancelled) setEntryDetail(null);
      })
      .finally(() => {
        if (!cancelled) setEntryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedEntryId, refreshKey]);

  const allLiveEntries = useMemo(
    () => wiki?.catalog_entries.filter((e) => e.live !== null) ?? [],
    [wiki]
  );

  const entryById = useMemo(
    () => new Map(allLiveEntries.map((e) => [e.id, e])),
    [allLiveEntries]
  );

  const titleById = useMemo(
    () => new Map(allLiveEntries.map((e) => [e.id, e.title_zh])),
    [allLiveEntries]
  );

  const attentionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conflicts) {
      if (c.canonical_id) ids.add(c.canonical_id);
      if (c.candidate_id) ids.add(c.candidate_id);
    }
    for (const p of patches) {
      if (p.target_entry_id) ids.add(p.target_entry_id);
    }
    return ids;
  }, [conflicts, patches]);

  const groupedEntries = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const matched = q
      ? allLiveEntries.filter((e) =>
          `${e.title_zh} ${e.id} ${MODULE_LABELS[e.module] ?? e.module}`
            .toLocaleLowerCase()
            .includes(q)
        )
      : allLiveEntries;
    const groups = new Map<string, KbBuiltInCatalogEntry[]>();
    for (const entry of matched) {
      const arr = groups.get(entry.module) ?? [];
      arr.push(entry);
      groups.set(entry.module, arr);
    }
    return [...groups.entries()].sort(
      ([a], [b]) => MODULE_ORDER.indexOf(a) - MODULE_ORDER.indexOf(b)
    );
  }, [allLiveEntries, search]);

  const selectedEntry = selectedEntryId ? entryById.get(selectedEntryId) ?? null : null;

  // Build pure Wiki knowledge graph (entries + KB sources, no daily papers)
  const { unifiedNodes, unifiedEdges } = useMemo(() => {
    const nodeMap = new Map<string, UnifiedGraphNode>();
    const edgeList: UnifiedGraphEdge[] = [];
    const edgeKeys = new Set<string>();

    function addEdge(source: string, target: string, relation: string) {
      if (!source || !target || source === target) return;
      const key = `${source}->${target}:${relation}`;
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key);
      edgeList.push({ source, target, relation });
    }

    for (const entry of allLiveEntries) {
      nodeMap.set(entry.id, {
        id: entry.id,
        label: entry.title_zh,
        kind: "entry",
        subType: entry.type,
        module: entry.module,
        status: entry.live?.status,
        hasAttention: attentionIds.has(entry.id),
      });
    }

    if (graph) {
      for (const n of graph.nodes) {
        if (!nodeMap.has(n.id)) {
          const isSource = n.kind === "source" || n.type === "source";
          nodeMap.set(n.id, {
            id: n.id,
            label: titleById.get(n.id) ?? n.title ?? n.id,
            kind: isSource ? "source" : "entry",
            subType: isSource ? "source" : n.type,
            status: n.status,
            hasAttention: attentionIds.has(n.id),
          });
        }
      }
      for (const e of graph.edges) {
        if (nodeMap.has(e.source) && nodeMap.has(e.target)) {
          addEdge(e.source, e.target, e.relation || "related");
        }
      }
    }

    return {
      unifiedNodes: Array.from(nodeMap.values()),
      unifiedEdges: edgeList,
    };
  }, [allLiveEntries, graph, attentionIds, titleById]);

  function openInWiki(entryId: string) {
    setSelectedEntryId(entryId);
    setMode("wiki");
  }

  function locateInGraph(entryId: string) {
    const entry = entryById.get(entryId);
    setMode("graph");
    setDrawer({
      kind: "entry",
      id: entryId,
      title: entry?.title_zh ?? titleById.get(entryId) ?? entryId,
      module: entry?.module,
      type: entry?.type,
    });
  }

  function handleSelectGraphNode(node: UnifiedGraphNode) {
    if (node.kind === "entry") {
      const entry = entryById.get(node.id);
      setDrawer({
        kind: "entry",
        id: node.id,
        title: entry?.title_zh ?? node.label,
        module: entry?.module,
        type: entry?.type,
      });
    } else {
      setDrawer({
        kind: "source",
        id: node.id,
        title: node.label,
      });
    }
  }

  async function handleUploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setNotice(null);
    try {
      const res = await uploadKbDocuments(files);
      setNotice(
        res.message ||
          `已接收 ${res.files.length} 个文件，正在后台异步加入 LLM Wiki，完成后将在工作台消息页面通知。`
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "上传失败，请重试");
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  async function handleRunGrowth() {
    setRunningGrowth(true);
    setNotice(null);
    try {
      const res = await runKbGrowth();
      if (res.dashboard) setGrowth(res.dashboard);
      setNotice(
        res.status === "ok"
          ? "已完成一轮 Wiki 自动成长进化"
          : res.error || "成长周期未执行"
      );
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "触发成长失败");
    } finally {
      setRunningGrowth(false);
    }
  }

  async function handleAdjudicate(
    row: KbConflictRow,
    decision: "uphold_canonical" | "overturn_canonical" | "defer"
  ) {
    const rationale =
      typeof window === "undefined"
        ? ""
        : (window.prompt("请写下裁决依据（会记入审计）：") ?? "").trim();
    if (!rationale) return;
    try {
      await adjudicateKbConflict({
        candidate_id: row.candidate_id,
        canonical_id: row.canonical_id,
        decision,
        rationale,
      });
      setNotice("已记录冲突裁决");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "裁决提交失败");
    }
  }

  const contentSections = useMemo(() => {
    if (!entryDetail) return [];
    return Object.entries(entryDetail.content).filter(
      ([, v]) => valueAsMarkdown(v).trim().length > 0
    );
  }, [entryDetail]);

  const definitionSection = contentSections.find(([k]) => k === "definition");
  const bodySections = contentSections.filter(([k]) => k !== "definition");

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-foreground">
      {/* Wiki Masthead */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-background/95 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-muted/40 text-[var(--brand)]">
            <Library className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight">
                太阳活动研究百科
              </h1>
              <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                LLM Wiki
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {allLiveEntries.length} 篇词条 · {sources.length} 篇溯源文献
            </p>
          </div>
        </div>

        {/* Center Wiki Search */}
        <div className="relative w-full max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              if (mode !== "wiki") setMode("wiki");
            }}
            placeholder="搜索百科词条、物理概念、机制或模块…"
            className="h-8 w-full rounded-full border border-border bg-muted/30 pl-8 pr-3 text-xs outline-none transition-colors focus:border-[var(--brand)] focus:bg-background"
          />
        </div>

        {/* Clean separated mode switcher */}
        <div className="flex items-center gap-2">
          <div
            role="tablist"
            aria-label="Wiki 功能视图"
            className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5"
          >
            {(
              [
                ["wiki", "百科词条", BookOpen],
                ["graph", "知识图谱", Network],
                ["evolution", "成长进化", Sparkles],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                onClick={() => setMode(key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  mode === key
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="size-3.5" />
                {label}
                {key === "evolution" && patches.length + conflicts.length > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                    {patches.length + conflicts.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            multiple
            accept=".md,.markdown,.txt,.docx,.pdf,.zip"
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => uploadInputRef.current?.click()}
            title="上传 md / txt / word / pdf 文档或 zip 压缩包，后台异步加入 LLM Wiki"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5 text-[var(--brand)]" />
            )}
            上传资料
          </button>

          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            title="刷新 Wiki"
            aria-label="刷新 Wiki"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className="size-4" />
          </button>
        </div>
      </header>

      {error && (
        <div className="border-b border-destructive/30 bg-destructive/10 px-5 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between border-b border-border bg-accent/50 px-5 py-1.5 text-xs">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-muted-foreground hover:text-foreground"
          >
            关闭
          </button>
        </div>
      )}

      {/* MODE 1: WIKI ENCYCLOPEDIA */}
      {mode === "wiki" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left: Collapsible Encyclopedia Directory Tree */}
          <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-muted/10">
            <div className="border-b border-border/70 px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              百科目录
            </div>
            <nav className="min-h-0 flex-1 overflow-y-auto p-2">
              {loading && allLiveEntries.length === 0 ? (
                <div className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  正在加载目录…
                </div>
              ) : groupedEntries.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  没有匹配的词条
                </p>
              ) : (
                <div className="space-y-1">
                  {groupedEntries.map(([module, entries]) => {
                    const collapsed = !!collapsedModules[module] && !search.trim();
                    return (
                      <div key={module}>
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedModules((prev) => ({
                              ...prev,
                              [module]: !prev[module],
                            }))
                          }
                          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground/85 hover:bg-accent/60"
                        >
                          {collapsed ? (
                            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0 flex-1 truncate">
                            {MODULE_LABELS[module] ?? module}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {entries.length}
                          </span>
                        </button>

                        {!collapsed && (
                          <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-border/70 pl-2">
                            {entries.map((entry) => {
                              const active = entry.id === selectedEntryId;
                              return (
                                <button
                                  key={entry.id}
                                  type="button"
                                  onClick={() => setSelectedEntryId(entry.id)}
                                  className={cn(
                                    "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                                    active
                                      ? "bg-accent font-medium text-foreground"
                                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                                  )}
                                >
                                  <span className="min-w-0 flex-1 truncate">
                                    {entry.title_zh}
                                  </span>
                                  {attentionIds.has(entry.id) && (
                                    <span
                                      title="有待审补丁或冲突"
                                      className="size-1.5 shrink-0 rounded-full bg-amber-500"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </nav>
          </aside>

          {/* Center: Classic Encyclopedia Article Canvas */}
          <main className="min-w-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10 lg:px-14">
            {entryLoading ? (
              <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                正在打开词条…
              </div>
            ) : !selectedEntry || !entryDetail ? (
              <div className="mx-auto max-w-xl py-20 text-center">
                <BookOpen className="mx-auto size-10 text-muted-foreground/40" />
                <p className="mt-3 text-sm text-muted-foreground">
                  从左侧百科目录选择一个词条开始阅读
                </p>
              </div>
            ) : (
              <article className="mx-auto max-w-3xl pb-16">
                {/* Breadcrumb */}
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{MODULE_LABELS[selectedEntry.module] ?? selectedEntry.module}</span>
                  <ChevronRight className="size-3" />
                  <span>{TYPE_LABELS[entryDetail.type] ?? entryDetail.type}</span>
                </div>

                {/* Title */}
                <h1 className="mt-2 border-b border-border pb-4 font-serif text-3xl font-semibold tracking-tight">
                  {selectedEntry.title_zh}
                </h1>

                {/* Lead / Definition callout */}
                {definitionSection && (
                  <div className="mt-6 rounded-lg border-l-4 border-[var(--brand)] bg-muted/25 px-5 py-4">
                    <MarkdownContent
                      content={valueAsMarkdown(definitionSection[1])}
                      className="text-[15px] leading-7"
                    />
                  </div>
                )}

                {/* Body sections */}
                <div className="mt-8 space-y-8">
                  {bodySections.map(([key, value]) => (
                    <section key={key} id={`wiki-sec-${key}`}>
                      <h2 className="mb-3 border-b border-border/60 pb-1.5 text-lg font-semibold tracking-tight">
                        {FIELD_LABELS[key] ?? key}
                      </h2>
                      <MarkdownContent
                        content={valueAsMarkdown(value)}
                        className="text-[15px] leading-7"
                      />
                    </section>
                  ))}
                </div>

                {/* Bidirectional Links: Outgoing + Backlinks */}
                {(entryDetail.related_entries.length > 0 ||
                  (entryDetail.backlinks?.length ?? 0) > 0) && (
                  <section className="mt-12 grid gap-6 border-t border-border pt-6 sm:grid-cols-2">
                    <div>
                      <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <ArrowUpRight className="size-3.5 text-[var(--brand)]" />
                        正向链接 · 引用词条 ({entryDetail.related_entries.length})
                      </h2>
                      {entryDetail.related_entries.length === 0 ? (
                        <p className="text-xs text-muted-foreground">暂无出链词条</p>
                      ) : (
                        <div className="space-y-2">
                          {entryDetail.related_entries.map((rel) => (
                            <button
                              key={rel.id}
                              type="button"
                              onClick={() => setSelectedEntryId(rel.id)}
                              className="group flex w-full items-center justify-between rounded-lg border border-border bg-muted/15 px-3 py-2 text-left transition-colors hover:border-[var(--brand)]/50 hover:bg-accent/50"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium group-hover:text-[var(--brand)]">
                                  {titleById.get(rel.id) ?? rel.title ?? rel.id}
                                </div>
                                <div className="text-[11px] text-muted-foreground">
                                  {TYPE_LABELS[rel.type] ?? rel.type}
                                </div>
                              </div>
                              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <h2 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <ArrowDownLeft className="size-3.5 text-emerald-500" />
                        反向链接 · 链入本页 ({entryDetail.backlinks?.length ?? 0})
                      </h2>
                      {(entryDetail.backlinks?.length ?? 0) === 0 ? (
                        <p className="text-xs text-muted-foreground">暂无其他词条链入本页</p>
                      ) : (
                        <div className="space-y-2">
                          {(entryDetail.backlinks ?? []).map((back) => (
                            <button
                              key={back.id}
                              type="button"
                              onClick={() => setSelectedEntryId(back.id)}
                              className="group flex w-full items-center justify-between rounded-lg border border-border bg-muted/15 px-3 py-2 text-left transition-colors hover:border-emerald-500/50 hover:bg-accent/50"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                                  {titleById.get(back.id) ?? back.title ?? back.id}
                                </div>
                                <div className="text-[11px] text-muted-foreground">
                                  {TYPE_LABELS[back.type] ?? back.type}
                                </div>
                              </div>
                              <ArrowDownLeft className="size-3.5 shrink-0 text-muted-foreground" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </article>
            )}
          </main>

          {/* Right: Classic Wiki Infobox & Outline */}
          {selectedEntry && entryDetail && (
            <aside className="hidden w-72 shrink-0 flex-col border-l border-border bg-muted/10 xl:flex">
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-xs">
                {/* Infobox card */}
                <div className="rounded-lg border border-border bg-background p-3.5 shadow-xs">
                  <div className="border-b border-border pb-2 text-xs font-semibold">
                    词条信息栏
                  </div>
                  <dl className="mt-2.5 space-y-2">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">类型</dt>
                      <dd className="font-medium">
                        {TYPE_LABELS[entryDetail.type] ?? entryDetail.type}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">状态</dt>
                      <dd className="font-medium">{entryDetail.status || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">置信度</dt>
                      <dd className="font-medium">{entryDetail.confidence || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">修订版本</dt>
                      <dd className="font-medium">v{entryDetail.version}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="flex items-center gap-1 text-muted-foreground">
                        <Link2 className="size-3" />
                        双向链接
                      </dt>
                      <dd className="font-medium">
                        {entryDetail.related_entries.length} 出 /{" "}
                        {entryDetail.backlinks?.length ?? 0} 入
                      </dd>
                    </div>
                    {entryDetail.valid_range && (
                      <div className="border-t border-border/60 pt-2">
                        <dt className="text-muted-foreground">适用范围</dt>
                        <dd className="mt-0.5 leading-5">{entryDetail.valid_range}</dd>
                      </div>
                    )}
                    {entryDetail.source_ref && (
                      <div className="border-t border-border/60 pt-2">
                        <dt className="text-muted-foreground">参考来源</dt>
                        <dd className="mt-0.5 break-words leading-5">
                          {entryDetail.source_ref}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <button
                    type="button"
                    onClick={() => locateInGraph(selectedEntry.id)}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-muted/40 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <Network className="size-3.5 text-[var(--brand)]" />
                    在知识图谱中查看关联
                  </button>
                </div>

                {/* Page Table of Contents */}
                {bodySections.length > 0 && (
                  <div>
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      本页目录
                    </div>
                    <ul className="space-y-1 border-l border-border pl-3">
                      {bodySections.map(([key]) => (
                        <li key={key}>
                          <a
                            href={`#wiki-sec-${key}`}
                            className="block py-0.5 text-muted-foreground hover:text-foreground"
                          >
                            {FIELD_LABELS[key] ?? key}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Version history */}
                {entryDetail.versions.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <History className="size-3" />
                      修订记录
                    </div>
                    <div className="space-y-1.5">
                      {entryDetail.versions.slice(0, 4).map((v) => (
                        <div
                          key={v.version}
                          className="rounded border border-border/70 bg-background px-2.5 py-1.5"
                        >
                          <div className="flex items-center justify-between font-medium">
                            <span>v{v.version}</span>
                            <span className="text-[10px] text-muted-foreground">
                              {v.changed_by}
                            </span>
                          </div>
                          {v.reason && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                              {v.reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* MODE 2: DEDICATED KNOWLEDGE GRAPH VIEW */}
      {mode === "graph" && (
        <main className="relative min-h-0 flex-1">
          <KnowledgeGraphCanvas
            nodes={unifiedNodes}
            edges={unifiedEdges}
            selectedId={drawer?.id ?? null}
            filterKind={graphFilter}
            onFilterKindChange={setGraphFilter}
            onSelectNode={handleSelectGraphNode}
            loading={loading}
          />
          <KnowledgeDetailDrawer
            selection={drawer}
            titleById={titleById}
            refreshKey={refreshKey}
            onClose={() => setDrawer(null)}
            onSelectEntryId={(id) => locateInGraph(id)}
            onOpenInWiki={openInWiki}
            onAskJinwu={onAskJinwu}
            onIngested={() => setRefreshKey((k) => k + 1)}
          />
        </main>
      )}

      {/* MODE 3: DEDICATED EVOLUTION & GOVERNANCE VIEW */}
      {mode === "evolution" && (
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-7 sm:px-10">
          <div className="mx-auto max-w-5xl space-y-6 pb-16">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">
                  Wiki 自动成长与进化
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  追踪文献蒸馏、待审词条补丁、证据冲突裁决与后台成长任务。
                </p>
              </div>
              <button
                type="button"
                disabled={runningGrowth}
                onClick={handleRunGrowth}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--brand)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {runningGrowth ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5" />
                )}
                立即执行一轮成长进化
              </button>
            </div>

            {/* KPI Row */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted/15 p-4">
                <div className="text-xs text-muted-foreground">百科词条总数</div>
                <div className="mt-1 text-2xl font-semibold">
                  {allLiveEntries.length}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/15 p-4">
                <div className="text-xs text-muted-foreground">已入库文献来源</div>
                <div className="mt-1 text-2xl font-semibold">{sources.length}</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/15 p-4">
                <div className="text-xs text-muted-foreground">蒸馏转化率</div>
                <div className="mt-1 text-2xl font-semibold">
                  {formatRate(growth?.metrics?.distillation_conversion)}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/15 p-4">
                <div className="text-xs text-muted-foreground">知识复用率</div>
                <div className="mt-1 text-2xl font-semibold">
                  {formatRate(growth?.metrics?.reuse_rate)}
                </div>
              </div>
            </div>

            {/* Two-column governance queues */}
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-3 rounded-lg border border-border p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <GitBranch className="size-4 text-amber-500" />
                  待审词条补丁 ({patches.length})
                </h3>
                {patches.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    暂无待审补丁。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {patches.map((p) => (
                      <button
                        key={p.patch_id}
                        type="button"
                        onClick={() => p.target_entry_id && openInWiki(p.target_entry_id)}
                        className="block w-full rounded-md border border-border bg-muted/10 p-3 text-left text-xs hover:bg-accent/50"
                      >
                        <div className="font-medium">
                          {p.entry_title || p.target_entry_id || p.patch_id}
                        </div>
                        <div className="mt-1 line-clamp-2 text-muted-foreground">
                          {p.patch?.rationale || p.source_title || p.relation}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="space-y-3 rounded-lg border border-border p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <AlertTriangle className="size-4 text-rose-500" />
                  证据冲突裁决 ({conflicts.length})
                </h3>
                {conflicts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    当前知识库无未决冲突。
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {conflicts.map((c) => (
                      <div
                        key={`${c.candidate_id}-${c.canonical_id}`}
                        className="rounded-md border border-border bg-muted/10 p-3 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => openInWiki(c.canonical_id)}
                          className="font-medium hover:underline"
                        >
                          {c.canonical_title || c.canonical_id}
                        </button>
                        <p className="mt-0.5 text-muted-foreground">
                          候选：{c.candidate_title || c.candidate_id}
                        </p>
                        <div className="mt-2.5 flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleAdjudicate(c, "uphold_canonical")}
                            className="rounded border border-border bg-background px-2.5 py-1 text-[11px] hover:bg-accent"
                          >
                            维持原词条
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjudicate(c, "overturn_canonical")}
                            className="rounded border border-border bg-background px-2.5 py-1 text-[11px] hover:bg-accent"
                          >
                            采纳新候选
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Recent growth jobs */}
            <section className="space-y-3 rounded-lg border border-border p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <Clock className="size-4 text-muted-foreground" />
                近期成长任务记录 ({growth?.jobs?.length ?? 0})
              </h3>
              {(growth?.jobs?.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  暂无后台成长记录。
                </p>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {growth?.jobs.slice(0, 10).map((job) => (
                    <div
                      key={job.job_id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{job.job_type}</span>
                        <span className="rounded bg-accent px-1.5 py-0.5 text-[10px]">
                          {job.status}
                        </span>
                      </div>
                      <span className="text-[11px] text-muted-foreground">
                        {job.updated_at}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
