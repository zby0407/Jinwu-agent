"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, BookOpen, ChevronDown, ChevronRight, Clock, GitBranch, History, Library, Link2, LoaderCircle as Loader2, Network, PanelLeftClose, PanelLeftOpen, Play, RotateCw as RefreshCw, Search, Sparkles, TriangleAlert as AlertTriangle, Upload } from "@/components/kubai-icons";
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
  adjudicateKbCandidateEntry,
  adjudicateKbConflict,
  fetchKbBuiltInWiki,
  fetchKbConflicts,
  fetchKbEntries,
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
  type KbEntrySummary,
  type KbGraph,
  type KbGrowthDashboard,
  type KbSourceSummary,
  type KbWikiCandidatePatch,
} from "@/lib/knowledgeBase";

const MODULE_LABELS: Record<string, string> = {
  chat_synthesis: "对话沉淀",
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
  "chat_synthesis",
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

const TYPE_BADGE_STYLES: Record<string, string> = {
  concept: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
  mechanism: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
  data_source: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20",
  experiment_paradigm: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  hypothesis_template: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  finding: "bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-500/20",
  counterexample: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  lesson: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20",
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
  const [focusReading, setFocusReading] = useState(false);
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
  const [candidateEntries, setCandidateEntries] = useState<KbEntrySummary[]>([]);
  const [canonicalEntries, setCanonicalEntries] = useState<KbEntrySummary[]>([]);
  const [previewCandidateId, setPreviewCandidateId] = useState<string | null>(null);
  const [previewCandidateDetail, setPreviewCandidateDetail] = useState<KbEntryDetail | null>(null);
  const [previewCandidateLoading, setPreviewCandidateLoading] = useState(false);
  const [adjudicatingCandidateId, setAdjudicatingCandidateId] = useState<string | null>(null);
  const [openCandidateMenuId, setOpenCandidateMenuId] = useState<string | null>(null);
  const [supplementCandidate, setSupplementCandidate] = useState<KbEntrySummary | null>(null);
  const [supplementNote, setSupplementNote] = useState("");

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
      fetchKbEntries({ status: "candidate", limit: 50 }),
      fetchKbEntries({ status: "canonical", limit: 200 }),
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
          candidateRes,
          canonicalRes,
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
        if (candidateRes.status === "fulfilled") setCandidateEntries(candidateRes.value);
        if (canonicalRes.status === "fulfilled") setCanonicalEntries(canonicalRes.value);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey, refreshSignal]);

  useEffect(() => {
    if (!previewCandidateId) {
      setPreviewCandidateDetail(null);
      return;
    }
    let cancelled = false;
    setPreviewCandidateLoading(true);
    fetchKbEntry(previewCandidateId)
      .then((data) => {
        if (!cancelled) setPreviewCandidateDetail(data);
      })
      .catch(() => {
        if (!cancelled) setPreviewCandidateDetail(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewCandidateLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewCandidateId]);

  const handleAdjudicateCandidate = async (
    entry: KbEntrySummary,
    decision: "approve" | "reject",
    reason?: string,
  ) => {
    setAdjudicatingCandidateId(entry.id);
    setOpenCandidateMenuId(null);
    setNotice(null);
    try {
      await adjudicateKbCandidateEntry(entry.id, decision, reason);
      setNotice(
        decision === "approve"
          ? `已同意并合并为正式词条：${entry.title}`
          : `已拒绝候选词条：${entry.title}`,
      );
      if (previewCandidateId === entry.id) {
        setPreviewCandidateId(null);
        setPreviewCandidateDetail(null);
      }
      if (supplementCandidate?.id === entry.id) {
        setSupplementCandidate(null);
        setSupplementNote("");
      }
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setNotice(
        `裁决失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setAdjudicatingCandidateId(null);
    }
  };

  useEffect(() => {
    const onKbUpdated = () => setRefreshKey((k) => k + 1);
    window.addEventListener("jw:kb-updated", onKbUpdated);
    return () => window.removeEventListener("jw:kb-updated", onKbUpdated);
  }, []);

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

  const allLiveEntries = useMemo(() => {
    const builtin = wiki?.catalog_entries.filter((e) => e.live !== null) ?? [];
    const seen = new Set(builtin.map((e) => e.id));
    const extras: KbBuiltInCatalogEntry[] = canonicalEntries
      .filter((e) => !seen.has(e.id))
      .map((e) => ({
        id: e.id,
        type: e.type,
        module: "chat_synthesis",
        title_zh: e.title,
        seeded: false,
        state: "live",
        priority: "P0",
        path: "",
        live: e,
      }));
    return [...extras, ...builtin];
  }, [wiki, canonicalEntries]);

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
      {/* Frosted glass modern header */}
      <header className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/50 bg-background/80 px-5 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-3">
          {mode === "wiki" && (
            <button
              type="button"
              onClick={() => setFocusReading((v) => !v)}
              title={focusReading ? "展开目录" : "专注阅读模式"}
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {focusReading ? (
                <PanelLeftOpen className="size-4" />
              ) : (
                <PanelLeftClose className="size-4" />
              )}
            </button>
          )}
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--brand)]/18 to-violet-500/15 text-[var(--brand)] shadow-xs ring-1 ring-[var(--brand)]/20">
              <Library className="size-4" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">
                太阳活动研究百科
              </h1>
              <p className="text-[11px] text-muted-foreground">
                {allLiveEntries.length} 词条 · {sources.length} 文献溯源
              </p>
            </div>
          </div>
        </div>

        {/* Center pill mode switcher */}
        <div
          role="tablist"
          aria-label="Wiki 功能视图"
          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 p-1 shadow-xs"
        >
          {(
            [
              ["wiki", "百科", BookOpen],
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
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium transition-all duration-200",
                mode === key
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border/60"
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

        {/* Right utility actions */}
        <div className="flex items-center gap-2">
          <div className="relative hidden w-48 sm:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (mode !== "wiki") setMode("wiki");
                if (focusReading) setFocusReading(false);
              }}
              placeholder="搜索词条…"
              className="h-8 w-full rounded-full border border-border/70 bg-muted/30 pl-8 pr-3 text-xs outline-none transition-all placeholder:text-muted-foreground focus:w-60 focus:border-[var(--brand)] focus:bg-background"
            />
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
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-solid)] px-3.5 py-1.5 text-xs font-medium text-[var(--brand-foreground)] shadow-xs transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            上传资料
          </button>

          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            title="刷新 Wiki"
            aria-label="刷新 Wiki"
            className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className="size-4" />
          </button>
        </div>
      </header>

      {error && (
        <div className="border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between border-b border-[var(--brand)]/20 bg-[var(--brand)]/8 px-5 py-2 text-xs">
          <span className="flex items-center gap-2 font-medium">
            <Sparkles className="size-3.5 text-[var(--brand)]" />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-md px-2 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            知道了
          </button>
        </div>
      )}

      {/* MODE 1: MODERN, AIRY WIKI READING EXPERIENCE */}
      {mode === "wiki" && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left: Light, airy directory sidebar */}
          {!focusReading && (
            <aside className="flex w-64 shrink-0 flex-col border-r border-border/50 bg-muted/15">
              <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
                {loading && allLiveEntries.length === 0 ? (
                  <div className="flex items-center gap-2 px-3 py-8 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    正在加载百科目录…
                  </div>
                ) : groupedEntries.length === 0 ? (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                    没有匹配的词条
                  </p>
                ) : (
                  <div className="space-y-3">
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
                            className="group flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] font-semibold tracking-wide text-muted-foreground transition-colors hover:text-foreground"
                          >
                            {collapsed ? (
                              <ChevronRight className="size-3.5 shrink-0 opacity-60" />
                            ) : (
                              <ChevronDown className="size-3.5 shrink-0 opacity-60" />
                            )}
                            <span className="min-w-0 flex-1 truncate">
                              {MODULE_LABELS[module] ?? module}
                            </span>
                            <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-normal">
                              {entries.length}
                            </span>
                          </button>

                          {!collapsed && (
                            <div className="mt-1 space-y-0.5 pl-2">
                              {entries.map((entry) => {
                                const active = entry.id === selectedEntryId;
                                return (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    onClick={() => setSelectedEntryId(entry.id)}
                                    className={cn(
                                      "relative flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-all",
                                      active
                                        ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/70"
                                        : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
                                    )}
                                  >
                                    {active && (
                                      <span className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-[var(--brand)]" />
                                    )}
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
          )}

          {/* Center: Spacious editorial reading canvas */}
          <main className="relative min-w-0 flex-1 overflow-y-auto scroll-smooth">
            {/* Subtle ambient gradient wash at top */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-[var(--brand)]/[0.045] via-transparent to-transparent" />

            <div className="relative mx-auto max-w-[740px] px-6 py-10 sm:px-10 sm:py-12">
              {entryLoading ? (
                <div className="flex items-center gap-2.5 py-16 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-[var(--brand)]" />
                  正在打开词条…
                </div>
              ) : !selectedEntry || !entryDetail ? (
                <div className="py-24 text-center">
                  <BookOpen className="mx-auto size-10 text-muted-foreground/30" />
                  <p className="mt-3 text-sm text-muted-foreground">
                    从左侧百科目录选择一个词条开始阅读
                  </p>
                </div>
              ) : (
                <article className="pb-20">
                  {/* Editorial header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-muted/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {MODULE_LABELS[selectedEntry.module] ?? selectedEntry.module}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                          TYPE_BADGE_STYLES[entryDetail.type] ??
                            "border-border bg-muted/50 text-muted-foreground"
                        )}
                      >
                        {TYPE_LABELS[entryDetail.type] ?? entryDetail.type}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        v{entryDetail.version}
                        {entryDetail.confidence ? ` · 置信度 ${entryDetail.confidence}` : ""}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => locateInGraph(selectedEntry.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/80 px-3 py-1 text-[11px] font-medium text-muted-foreground transition-all hover:border-[var(--brand)]/40 hover:text-foreground"
                    >
                      <Network className="size-3 text-[var(--brand)]" />
                      图谱关联
                    </button>
                  </div>

                  <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-[34px] sm:leading-[1.2]">
                    {selectedEntry.title_zh}
                  </h1>

                  {/* Lead definition card */}
                  {definitionSection && (
                    <div className="mt-7 rounded-2xl border border-[var(--brand)]/15 bg-gradient-to-br from-[var(--brand)]/[0.06] via-muted/20 to-transparent p-6 shadow-xs">
                      <MarkdownContent
                        content={valueAsMarkdown(definitionSection[1])}
                        className="text-[15.5px] leading-[1.85] text-foreground/95"
                      />
                    </div>
                  )}

                  {/* Body sections with generous reading rhythm */}
                  <div className="mt-10 space-y-10">
                    {bodySections.map(([key, value]) => (
                      <section key={key} id={`wiki-sec-${key}`} className="scroll-mt-20">
                        <h2 className="mb-3.5 flex items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
                          <span className="h-4 w-1 rounded-full bg-[var(--brand)]/70" />
                          {FIELD_LABELS[key] ?? key}
                        </h2>
                        <MarkdownContent
                          content={valueAsMarkdown(value)}
                          className="text-[15.5px] leading-[1.85] text-foreground/90"
                        />
                      </section>
                    ))}
                  </div>

                  {/* Bidirectional Links cards */}
                  {(entryDetail.related_entries.length > 0 ||
                    (entryDetail.backlinks?.length ?? 0) > 0) && (
                    <section className="mt-14 border-t border-border/60 pt-8">
                      <div className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        <Link2 className="size-3.5 text-[var(--brand)]" />
                        双向知识网络
                      </div>
                      <div className="grid gap-5 sm:grid-cols-2">
                        <div className="space-y-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <ArrowUpRight className="size-3.5 text-[var(--brand)]" />
                            正向链接 · 引用 ({entryDetail.related_entries.length})
                          </div>
                          {entryDetail.related_entries.length === 0 ? (
                            <p className="rounded-xl border border-dashed border-border/70 px-3.5 py-4 text-xs text-muted-foreground">
                              暂无出链词条
                            </p>
                          ) : (
                            entryDetail.related_entries.map((rel) => (
                              <button
                                key={rel.id}
                                type="button"
                                onClick={() => setSelectedEntryId(rel.id)}
                                className="group flex w-full items-center justify-between rounded-xl border border-border/70 bg-background px-4 py-3 text-left shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--brand)]/50 hover:shadow-sm"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-medium group-hover:text-[var(--brand)]">
                                    {titleById.get(rel.id) ?? rel.title ?? rel.id}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    {TYPE_LABELS[rel.type] ?? rel.type}
                                  </div>
                                </div>
                                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--brand)]" />
                              </button>
                            ))
                          )}
                        </div>

                        <div className="space-y-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <ArrowDownLeft className="size-3.5 text-emerald-500" />
                            反向链接 · 链入 ({entryDetail.backlinks?.length ?? 0})
                          </div>
                          {(entryDetail.backlinks?.length ?? 0) === 0 ? (
                            <p className="rounded-xl border border-dashed border-border/70 px-3.5 py-4 text-xs text-muted-foreground">
                              暂无其他词条链入本页
                            </p>
                          ) : (
                            (entryDetail.backlinks ?? []).map((back) => (
                              <button
                                key={back.id}
                                type="button"
                                onClick={() => setSelectedEntryId(back.id)}
                                className="group flex w-full items-center justify-between rounded-xl border border-border/70 bg-background px-4 py-3 text-left shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/50 hover:shadow-sm"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-medium group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                                    {titleById.get(back.id) ?? back.title ?? back.id}
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                                    {TYPE_LABELS[back.type] ?? back.type}
                                  </div>
                                </div>
                                <ArrowDownLeft className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:-translate-x-0.5 group-hover:translate-y-0.5 group-hover:text-emerald-500" />
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    </section>
                  )}
                </article>
              )}
            </div>
          </main>

          {/* Right: Lightweight floating outline & metadata companion */}
          {!focusReading && selectedEntry && entryDetail && (
            <aside className="hidden w-64 shrink-0 flex-col border-l border-border/40 bg-background/50 xl:flex">
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-8 text-xs">
                {/* Outline */}
                {bodySections.length > 0 && (
                  <div>
                    <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      本页大纲
                    </div>
                    <ul className="space-y-1.5 border-l border-border/60 pl-3">
                      {bodySections.map(([key]) => (
                        <li key={key}>
                          <a
                            href={`#wiki-sec-${key}`}
                            className="block py-0.5 text-muted-foreground transition-colors hover:text-foreground"
                          >
                            {FIELD_LABELS[key] ?? key}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Compact metadata */}
                <div className="space-y-3 rounded-2xl border border-border/60 bg-muted/20 p-4">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground">双向链接</span>
                    <span className="font-medium">
                      {entryDetail.related_entries.length} 出 ·{" "}
                      {entryDetail.backlinks?.length ?? 0} 入
                    </span>
                  </div>
                  {entryDetail.valid_range && (
                    <div className="border-t border-border/50 pt-2.5">
                      <div className="text-[11px] text-muted-foreground">适用范围</div>
                      <p className="mt-1 leading-5 text-foreground/85">
                        {entryDetail.valid_range}
                      </p>
                    </div>
                  )}
                  {entryDetail.source_ref && (
                    <div className="border-t border-border/50 pt-2.5">
                      <div className="text-[11px] text-muted-foreground">参考来源</div>
                      <p className="mt-1 break-words leading-5 text-foreground/85">
                        {entryDetail.source_ref}
                      </p>
                    </div>
                  )}
                </div>

                {/* Version history */}
                {entryDetail.versions.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <History className="size-3" />
                      修订记录
                    </div>
                    <div className="space-y-2">
                      {entryDetail.versions.slice(0, 3).map((v) => (
                        <div
                          key={v.version}
                          className="rounded-xl border border-border/50 bg-muted/15 px-3 py-2"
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

      {/* MODE 2: IMMERSIVE KNOWLEDGE GRAPH */}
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

      {/* MODE 3: EVOLUTION & GOVERNANCE */}
      {mode === "evolution" && (
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-8 sm:px-10">
          <div className="mx-auto max-w-5xl space-y-6 pb-16">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold tracking-tight">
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
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--brand-solid)] px-4 py-2 text-xs font-medium text-[var(--brand-foreground)] shadow-xs transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
              >
                {runningGrowth ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5" />
                )}
                立即执行一轮成长进化
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              {[
                ["百科词条总数", String(allLiveEntries.length)],
                ["已入库文献来源", String(sources.length)],
                ["蒸馏转化率", formatRate(growth?.metrics?.distillation_conversion)],
                ["知识复用率", formatRate(growth?.metrics?.reuse_rate)],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="rounded-2xl border border-border/60 bg-muted/15 p-4 shadow-2xs"
                >
                  <div className="text-xs text-muted-foreground">{label}</div>
                  <div className="mt-1.5 text-2xl font-bold tracking-tight">{val}</div>
                </div>
              ))}
            </div>

            <section className="space-y-3 rounded-2xl border border-border/60 bg-background p-5 shadow-2xs">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="size-4 text-[var(--brand-solid)]" />
                候选沉淀词条 ({candidateEntries.length})
              </h3>
              {candidateEntries.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  暂无候选沉淀词条。在对话解释结束后点击“汇入 LLM-Wiki”即可沉淀到此处。
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {candidateEntries.map((entry) => {
                      const isPreviewing = previewCandidateId === entry.id;
                      const isBusy = adjudicatingCandidateId === entry.id;
                      const isMenuOpen = openCandidateMenuId === entry.id;
                      return (
                        <div
                          key={entry.id}
                          onClick={() =>
                            setPreviewCandidateId(isPreviewing ? null : entry.id)
                          }
                          className={cn(
                            "group relative cursor-pointer rounded-xl border p-3.5 text-xs transition-all hover:bg-accent/40",
                            isPreviewing
                              ? "border-[var(--brand-solid)] bg-accent/40"
                              : "border-border/60 bg-muted/15",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-foreground">
                                  {entry.title}
                                </span>
                                <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                                  {entry.type}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                                <span className="truncate">{entry.id}</span>
                                {entry.source_ref?.startsWith("chat:") && (
                                  <span className="shrink-0 text-emerald-600 dark:text-emerald-400">
                                    · 来自对话沉淀
                                  </span>
                                )}
                              </div>
                            </div>

                            <div
                              className="relative shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={isBusy}
                                title="裁决选项"
                                aria-label="裁决选项"
                                onClick={() =>
                                  setOpenCandidateMenuId(isMenuOpen ? null : entry.id)
                                }
                                className={cn(
                                  "flex size-7 items-center justify-center rounded-lg text-sm font-bold leading-none text-muted-foreground transition-all hover:bg-accent hover:text-foreground",
                                  isMenuOpen
                                    ? "opacity-100 bg-accent text-foreground"
                                    : "opacity-0 group-hover:opacity-100 focus:opacity-100",
                                )}
                              >
                                {isBusy ? (
                                  <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                  "⋯"
                                )}
                              </button>

                              {isMenuOpen && (
                                <div className="absolute right-0 top-8 z-30 w-32 rounded-xl border border-border bg-popover p-1 text-xs shadow-lg">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjudicateCandidate(entry, "approve")
                                    }
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left font-medium text-emerald-600 transition-colors hover:bg-accent dark:text-emerald-400"
                                  >
                                    同意合并
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSupplementCandidate(entry);
                                      setSupplementNote("");
                                      setOpenCandidateMenuId(null);
                                    }}
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
                                  >
                                    补充说明
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdjudicateCandidate(entry, "reject")
                                    }
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-rose-600 transition-colors hover:bg-accent dark:text-rose-400"
                                  >
                                    拒绝驳回
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {supplementCandidate && (
                    <div className="rounded-xl border border-border/70 bg-muted/15 p-3.5 text-xs">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          补充裁决说明：{supplementCandidate.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSupplementCandidate(null);
                            setSupplementNote("");
                          }}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          取消
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={supplementNote}
                        onChange={(e) => setSupplementNote(e.target.value)}
                        placeholder="输入补充说明、适用边界或驳回理由…"
                        className="w-full rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-[var(--brand-solid)]"
                      />
                      <div className="mt-2 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={adjudicatingCandidateId === supplementCandidate.id}
                          onClick={() =>
                            handleAdjudicateCandidate(
                              supplementCandidate,
                              "approve",
                              supplementNote.trim() || undefined,
                            )
                          }
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          带说明同意合并
                        </button>
                        <button
                          type="button"
                          disabled={adjudicatingCandidateId === supplementCandidate.id}
                          onClick={() =>
                            handleAdjudicateCandidate(
                              supplementCandidate,
                              "reject",
                              supplementNote.trim() || undefined,
                            )
                          }
                          className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
                        >
                          带说明拒绝
                        </button>
                      </div>
                    </div>
                  )}

                  {previewCandidateId && (
                    <div
                      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
                      onClick={() => setPreviewCandidateId(null)}
                    >
                      <div
                        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-foreground">
                              {previewCandidateDetail?.title ||
                                candidateEntries.find((e) => e.id === previewCandidateId)?.title ||
                                "候选词条预览"}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {previewCandidateId}
                              {previewCandidateDetail?.type ? ` · ${previewCandidateDetail.type}` : ""}
                              {previewCandidateDetail?.status ? ` · ${previewCandidateDetail.status}` : ""}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewCandidateId(null)}
                            className="rounded-lg px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            关闭
                          </button>
                        </div>

                        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                          {previewCandidateLoading ? (
                            <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                              <Loader2 className="size-4 animate-spin" />
                              正在加载候选词条内容…
                            </div>
                          ) : previewCandidateDetail ? (
                            typeof previewCandidateDetail.content?.physical_notes === "string" &&
                            previewCandidateDetail.content.physical_notes.trim() ? (
                              <MarkdownContent
                                content={previewCandidateDetail.content.physical_notes}
                                className="prose-sm max-w-none text-sm leading-6"
                              />
                            ) : typeof previewCandidateDetail.content?.definition === "string" ? (
                              <MarkdownContent
                                content={previewCandidateDetail.content.definition}
                                className="prose-sm max-w-none text-sm leading-6"
                              />
                            ) : (
                              <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted/30 p-3 text-xs text-foreground">
                                {JSON.stringify(previewCandidateDetail.content, null, 2)}
                              </pre>
                            )
                          ) : (
                            <div className="py-12 text-center text-xs text-muted-foreground">
                              无法加载该词条内容。
                            </div>
                          )}
                        </div>

                        {previewCandidateDetail && (
                          <div className="flex items-center justify-end gap-2 border-t border-border/60 bg-muted/15 px-5 py-3">
                            <button
                              type="button"
                              disabled={adjudicatingCandidateId === previewCandidateDetail.id}
                              onClick={() => {
                                const target = candidateEntries.find(
                                  (e) => e.id === previewCandidateDetail.id,
                                );
                                if (target) handleAdjudicateCandidate(target, "reject");
                              }}
                              className="rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-400"
                            >
                              拒绝驳回
                            </button>
                            <button
                              type="button"
                              disabled={adjudicatingCandidateId === previewCandidateDetail.id}
                              onClick={() => {
                                const target = candidateEntries.find(
                                  (e) => e.id === previewCandidateDetail.id,
                                );
                                if (target) handleAdjudicateCandidate(target, "approve");
                              }}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              同意合并
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-3 rounded-2xl border border-border/60 bg-background p-5 shadow-2xs">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <GitBranch className="size-4 text-amber-500" />
                  待审词条补丁 ({patches.length})
                </h3>
                {patches.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    暂无待审补丁。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {patches.map((p) => (
                      <button
                        key={p.patch_id}
                        type="button"
                        onClick={() => p.target_entry_id && openInWiki(p.target_entry_id)}
                        className="block w-full rounded-xl border border-border/60 bg-muted/15 p-3.5 text-left text-xs transition-all hover:-translate-y-0.5 hover:bg-accent/50"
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

              <section className="space-y-3 rounded-2xl border border-border/60 bg-background p-5 shadow-2xs">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="size-4 text-rose-500" />
                  证据冲突裁决 ({conflicts.length})
                </h3>
                {conflicts.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    当前知识库无未决冲突。
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {conflicts.map((c) => (
                      <div
                        key={`${c.candidate_id}-${c.canonical_id}`}
                        className="rounded-xl border border-border/60 bg-muted/15 p-3.5 text-xs"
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
                            className="rounded-full border border-border bg-background px-3 py-1 text-[11px] hover:bg-accent"
                          >
                            维持原词条
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjudicate(c, "overturn_canonical")}
                            className="rounded-full border border-border bg-background px-3 py-1 text-[11px] hover:bg-accent"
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

            <section className="space-y-3 rounded-2xl border border-border/60 bg-background p-5 shadow-2xs">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Clock className="size-4 text-muted-foreground" />
                近期成长任务记录 ({growth?.jobs?.length ?? 0})
              </h3>
              {(growth?.jobs?.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  暂无后台成长记录。
                </p>
              ) : (
                <div className="divide-y divide-border/60 text-xs">
                  {growth?.jobs.slice(0, 10).map((job) => (
                    <div
                      key={job.job_id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{job.job_type}</span>
                        <span className="rounded-full bg-accent px-2 py-0.5 text-[10px]">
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
