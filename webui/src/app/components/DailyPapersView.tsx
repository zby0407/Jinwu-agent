"use client";

import React, { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { BookMarked, BookOpen, Bot, Calendar, Check, ChevronDown, ChevronRight, CircleCheck as CheckCircle2, ExternalLink, FileText, Languages, Library, LoaderCircle as Loader2, Newspaper, Plus, RotateCw as RefreshCw, Search, Sliders as SlidersHorizontal, Sparkles, Star, X } from "@/components/kubai-icons";
import {
  fetchDailyPapers,
  refreshDailyPapers,
  fetchDailyPaperBrief,
  type DailyPaperIssue,
  translateDailyPaper,
  type DailyPaper,
} from "@/lib/dailyPapers";
import {
  addKbSource,
  fetchKbEntries,
  fetchKbSources,
  proposeKbEntry,
  type ProposeKbEntryInput,
} from "@/lib/knowledgeBase";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import { DailyPaperPushSettings } from "./DailyPaperPushSettings";

const READ_STATE_KEY = "jw:daily-papers:read:v2";
const STAR_STATE_KEY = "jw:daily-papers:star:v2";
const STAR_PAPERS_KEY = "jw:daily-papers:star-papers:v1";

type WikiEntryType = ProposeKbEntryInput["entry_type"];

const WIKI_TYPE_OPTIONS: Array<{
  value: WikiEntryType;
  label: string;
  field: string;
  fieldLabel: string;
}> = [
  { value: "mechanism", label: "物理机制 / 方法论 (mechanism)", field: "claim", fieldLabel: "核心论断 (claim)" },
  { value: "concept", label: "概念定义 (concept)", field: "definition", fieldLabel: "核心定义 (definition)" },
  { value: "experiment_paradigm", label: "实验范式 (experiment_paradigm)", field: "design", fieldLabel: "范式设计 (design)" },
  { value: "finding", label: "实证发现 (finding)", field: "statement", fieldLabel: "核心发现 (statement)" },
  { value: "lesson", label: "经验教训 (lesson)", field: "statement", fieldLabel: "教训总结 (statement)" },
];

function loadStringSet(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveStringSet(key: string, values: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(values)));
  } catch {
    // ignore
  }
}

function loadStarredPaperMap(): Record<string, DailyPaper> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STAR_PAPERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, DailyPaper>)
      : {};
  } catch {
    return {};
  }
}

function saveStarredPaperMap(map: Record<string, DailyPaper>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAR_PAPERS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function DailyPapersView({
  onAskJinwu,
  onOpenWiki,
}: {
  onAskJinwu: (prompt: string) => void;
  onOpenWiki: () => void;
}) {
  const { backendReady: connected } = useRuntimeStatus();

  const {
    data: state,
    isLoading,
    mutate: mutateDaily,
  } = useSWR(connected ? "/api/daily-papers" : null, fetchDailyPapers, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });

  const issues = state?.issues ?? [];
  const preferences = state?.preferences;

  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const activeIssue = useMemo(() => {
    if (issues.length === 0) return null;
    if (selectedIssueId) {
      const found = issues.find(i => i.id === selectedIssueId);
      if (found) return found;
    }
    return issues[0];
  }, [issues, selectedIssueId]);

  // Live KB state
  const { data: kbSources, mutate: mutateSources } = useSWR(
    connected ? "kb:sources:daily-papers" : null,
    () => fetchKbSources({ limit: 200 }),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const { data: kbEntries, mutate: mutateEntries } = useSWR(
    connected ? "kb:entries:daily-papers" : null,
    () => fetchKbEntries({ limit: 200 }),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  const savedSourceMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of kbSources ?? []) {
      if (s.source_id) map.set(s.source_id.toLowerCase(), s.source_id);
      if (s.doi) map.set(`doi:${s.doi.toLowerCase()}`, s.source_id);
      if (s.title) map.set(`title:${s.title.trim().toLowerCase()}`, s.source_id);
    }
    return map;
  }, [kbSources]);

  const savedWikiRefs = useMemo(() => {
    const set = new Set<string>();
    for (const e of kbEntries ?? []) {
      if (e.source_ref) set.add(e.source_ref.toLowerCase());
      if (e.title) set.add(`title:${e.title.trim().toLowerCase()}`);
    }
    return set;
  }, [kbEntries]);

  const isInLibrary = (paper: DailyPaper): string | null =>
    savedSourceMap.get(paper.source_id.toLowerCase()) ??
    (paper.doi ? savedSourceMap.get(`doi:${paper.doi.toLowerCase()}`) : undefined) ??
    savedSourceMap.get(`title:${paper.title.trim().toLowerCase()}`) ??
    null;

  const isInWiki = (paper: DailyPaper): boolean => {
    const candidates = [
      paper.source_id,
      paper.doi,
      paper.url,
      `title:${paper.title.trim()}`,
    ].filter(Boolean);
    return candidates.some(c => savedWikiRefs.has(c.toLowerCase()));
  };

  // UI state
  const [viewMode, setViewMode] = useState<"issue" | "favorites">("issue");
  const [mobilePanel, setMobilePanel] = useState<"toc" | "inspector" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [readSet, setReadSet] = useState<Set<string>>(() => loadStringSet(READ_STATE_KEY));
  const [starSet, setStarSet] = useState<Set<string>>(() => loadStringSet(STAR_STATE_KEY));
  const [starredPaperMap, setStarredPaperMap] = useState<Record<string, DailyPaper>>(() =>
    loadStarredPaperMap(),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [topicInput, setTopicInput] = useState("");
  const [draftTopics, setDraftTopics] = useState<string[]>([]);
  const [draftLimit, setDraftLimit] = useState(10);

  // Action state
  const [savingSourceId, setSavingSourceId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  // Translation state
  const [translations, setTranslations] = useState<
    Record<string, { title_zh: string; abstract_zh: string }>
  >({});
  const [showZhIds, setShowZhIds] = useState<Set<string>>(new Set());
  const [translatingIds, setTranslatingIds] = useState<Set<string>>(new Set());
  const [translatingAll, setTranslatingAll] = useState(false);

  // Wiki form state
  const [wikiFormOpen, setWikiFormOpen] = useState(false);
  const [wikiType, setWikiType] = useState<WikiEntryType>("mechanism");
  const [wikiTitle, setWikiTitle] = useState("");
  const [wikiBody, setWikiBody] = useState("");
  const [wikiConfidence, setWikiConfidence] = useState<"high" | "medium" | "low">("medium");
  const [alsoAddSource, setAlsoAddSource] = useState(true);
  const [submittingWiki, setSubmittingWiki] = useState(false);

  useEffect(() => {
    if (preferences) {
      setDraftTopics(preferences.topics);
      setDraftLimit(preferences.limit);
    }
  }, [preferences]);

  const starredPapers = useMemo(() => {
    const byId = new Map<string, DailyPaper>();
    for (const issue of issues) {
      for (const paper of issue.papers) {
        if (starSet.has(paper.id) && !byId.has(paper.id)) {
          byId.set(paper.id, paper);
        }
      }
    }
    for (const id of starSet) {
      if (!byId.has(id) && starredPaperMap[id]) {
        byId.set(id, starredPaperMap[id]);
      }
    }
    return Array.from(byId.values());
  }, [issues, starSet, starredPaperMap]);

  const filteredPapers = useMemo(() => {
    const papers =
      viewMode === "favorites" ? starredPapers : (activeIssue?.papers ?? []);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return papers;
    return papers.filter(
      p =>
        p.title.toLowerCase().includes(q) ||
        (p.title_zh ?? "").toLowerCase().includes(q) ||
        p.authors.join(" ").toLowerCase().includes(q) ||
        p.abstract.toLowerCase().includes(q) ||
        (p.abstract_zh ?? "").toLowerCase().includes(q) ||
        p.categories.join(" ").toLowerCase().includes(q),
    );
  }, [viewMode, starredPapers, activeIssue, searchQuery]);

  const activePaper = useMemo(() => {
    if (filteredPapers.length === 0) return null;
    if (selectedPaperId) {
      const found = filteredPapers.find(p => p.id === selectedPaperId);
      if (found) return found;
    }
    return filteredPapers[0];
  }, [filteredPapers, selectedPaperId]);

  useEffect(() => {
    if (!activePaper) return;
    setWikiTitle(activePaper.title);
    setWikiBody(activePaper.abstract);
    setWikiFormOpen(false);
  }, [activePaper?.id, activeIssue?.id]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleRead = (paper: DailyPaper) => {
    const next = new Set(readSet);
    if (next.has(paper.id)) next.delete(paper.id);
    else next.add(paper.id);
    setReadSet(next);
    saveStringSet(READ_STATE_KEY, next);
  };

  const toggleStar = (paper: DailyPaper) => {
    const next = new Set(starSet);
    const nextMap = { ...starredPaperMap };
    const adding = !next.has(paper.id);
    if (adding) {
      next.add(paper.id);
      nextMap[paper.id] = paper;
    } else {
      next.delete(paper.id);
      delete nextMap[paper.id];
    }
    setStarSet(next);
    setStarredPaperMap(nextMap);
    saveStringSet(STAR_STATE_KEY, next);
    saveStarredPaperMap(nextMap);
    setToast({
      type: "ok",
      text: adding ? "已加入收藏夹" : "已移出收藏夹",
    });
  };

  const handleRefresh = async (overrideTopics?: string[], overrideLimit?: number) => {
    setRefreshing(true);
    try {
      const res = await refreshDailyPapers({
        topics: overrideTopics ?? (draftTopics.length > 0 ? draftTopics : undefined),
        limit: overrideLimit ?? draftLimit,
      });
      await mutateDaily(res, false);
      if (res.issue) setSelectedIssueId(res.issue.id);
      setShowPrefs(false);
      const count = res.record?.count ?? res.issue?.papers.length ?? 0;
      const error = res.record?.errors[0];
      setToast({
        type: error ? "error" : "ok",
        text: error || (count ? `已拉取今日最新 ${count} 篇论文` : "暂无新增论文"),
      });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "拉取论文失败",
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddTopic = () => {
    const val = topicInput.trim();
    if (!val || draftTopics.includes(val)) return;
    setDraftTopics(prev => [...prev, val]);
    setTopicInput("");
  };

  const handleAddToLibrary = async (paper: DailyPaper) => {
    setSavingSourceId(paper.id);
    try {
      await addKbSource({
        source_id: paper.source_id,
        title: paper.title,
        authors: paper.authors,
        year: paper.year,
        publication_date: paper.published,
        doi: paper.doi,
        url: paper.url,
        abstract: paper.abstract,
        provider: paper.provider || "arxiv",
      });
      await mutateSources();
      setToast({ type: "ok", text: `已加入文献库：${paper.title.slice(0, 36)}…` });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "加入文献库失败",
      });
    } finally {
      setSavingSourceId(null);
    }
  };

  const handleProposeWiki = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePaper) return;
    const typeMeta = WIKI_TYPE_OPTIONS.find(o => o.value === wikiType) ?? WIKI_TYPE_OPTIONS[0];
    const trimmedTitle = wikiTitle.trim();
    const trimmedBody = wikiBody.trim();
    if (!trimmedTitle || !trimmedBody) {
      setToast({ type: "error", text: "请填写条目标题与核心内容" });
      return;
    }

    setSubmittingWiki(true);
    try {
      let sourceId = isInLibrary(activePaper) ?? activePaper.source_id;
      if (alsoAddSource && !isInLibrary(activePaper)) {
        const res = await addKbSource({
          source_id: activePaper.source_id,
          title: activePaper.title,
          authors: activePaper.authors,
          year: activePaper.year,
          publication_date: activePaper.published,
          doi: activePaper.doi,
          url: activePaper.url,
          abstract: activePaper.abstract,
          provider: activePaper.provider || "arxiv",
        });
        sourceId = res.source.source_id || sourceId;
        await mutateSources();
      }

      const content: Record<string, unknown> = {
        [typeMeta.field]: trimmedBody,
      };
      if (wikiType === "finding" || wikiType === "lesson") {
        content.run_id = `daily-papers:${activeIssue?.id ?? "today"}`;
      }

      const res = await proposeKbEntry({
        entry_type: wikiType,
        title: trimmedTitle,
        content,
        source_type: "literature",
        source_ref: activePaper.url || activePaper.doi || sourceId,
        confidence: wikiConfidence,
        run_id: `daily-papers:${activeIssue?.id ?? "today"}`,
        source_id: sourceId,
      });
      await mutateEntries();
      setWikiFormOpen(false);
      setToast({
        type: "ok",
        text: `已沉淀到 LLM Wiki（候选条目 ${res.entry.id}）`,
      });
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "沉淀到 LLM Wiki 失败",
      });
    } finally {
      setSubmittingWiki(false);
    }
  };

  const handleAskPaper = (paper: DailyPaper) => {
    const prompt = [
      `请帮我精读并拆解这篇论文，结合我们当前研究给出可执行的验证思路：`,
      `- 标题：${paper.title}`,
      paper.authors.length ? `- 作者：${paper.authors.join(", ")}` : "",
      paper.published ? `- 日期：${paper.published}` : "",
      paper.url ? `- 链接：${paper.url}` : "",
      ``,
      `摘要：`,
      paper.abstract,
    ]
      .filter(Boolean)
      .join("\n");
    onAskJinwu(prompt);
  };

  const handleToggleTranslate = async (paper: DailyPaper) => {
    const hasCached = Boolean(
      translations[paper.id]?.abstract_zh ||
        translations[paper.id]?.title_zh ||
        paper.abstract_zh ||
        paper.title_zh,
    );
    if (showZhIds.has(paper.id)) {
      const next = new Set(showZhIds);
      next.delete(paper.id);
      setShowZhIds(next);
      return;
    }
    if (hasCached) {
      const next = new Set(showZhIds);
      next.add(paper.id);
      setShowZhIds(next);
      return;
    }
    setTranslatingIds(prev => new Set(prev).add(paper.id));
    try {
      const res = await translateDailyPaper({
        issue_id: activeIssue?.id ?? "",
        paper_id: paper.id,
        title: paper.title,
        abstract: paper.abstract,
      });
      setTranslations(prev => ({
        ...prev,
        [paper.id]: { title_zh: res.title_zh, abstract_zh: res.abstract_zh },
      }));
      setShowZhIds(prev => new Set(prev).add(paper.id));
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "翻译失败",
      });
    } finally {
      setTranslatingIds(prev => {
        const next = new Set(prev);
        next.delete(paper.id);
        return next;
      });
    }
  };

  const allTranslated =
    filteredPapers.length > 0 && filteredPapers.every(p => showZhIds.has(p.id));

  const handleToggleTranslateAll = async () => {
    if (allTranslated) {
      setShowZhIds(new Set());
      return;
    }
    setTranslatingAll(true);
    try {
      const nextShow = new Set(showZhIds);
      for (const paper of filteredPapers) {
        const hasCached = Boolean(
          translations[paper.id]?.abstract_zh ||
            translations[paper.id]?.title_zh ||
            paper.abstract_zh ||
            paper.title_zh,
        );
        if (!hasCached) {
          const res = await translateDailyPaper({
            issue_id: activeIssue?.id ?? "",
            paper_id: paper.id,
            title: paper.title,
            abstract: paper.abstract,
          });
          setTranslations(prev => ({
            ...prev,
            [paper.id]: { title_zh: res.title_zh, abstract_zh: res.abstract_zh },
          }));
        }
        nextShow.add(paper.id);
      }
      setShowZhIds(nextShow);
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "批量翻译失败",
      });
    } finally {
      setTranslatingAll(false);
    }
  };

  const scrollToPaper = (paperId: string) => {
    setSelectedPaperId(paperId);
    setMobilePanel(null);
    // A guide link can restore a paper that the current search has hidden.
    requestAnimationFrame(() => {
      const el = document.getElementById(`daily-paper-${paperId}`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  return (
    <main
      className="daily-papers-view flex h-full w-full min-w-0 flex-col overflow-hidden bg-[var(--color-background,#f6f8fa)] text-[var(--color-text-primary,#0f172a)]"
      aria-label="每日论文"
    >
      {/* Top Editorial Bar */}
      <header className="flex h-[54px] shrink-0 items-center justify-between gap-4 border-b border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-5 max-sm:overflow-x-auto max-sm:px-3">
        <div className="flex min-w-0 items-center gap-3 max-sm:sr-only">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)]/10 text-[var(--papers-accent,#1d4ed8)]">
            <Newspaper className="size-4" aria-hidden="true" />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-tight">
              {viewMode === "favorites"
                ? "我的收藏夹"
                : activeIssue?.title || "每日论文"}
            </h1>
            {(viewMode === "favorites" || activeIssue) && (
              <span className="shrink-0 rounded-full bg-[var(--papers-muted,#f1f5f9)] px-2 py-0.5 font-mono text-[11px] text-[var(--color-text-secondary,#475569)]">
                {viewMode === "favorites"
                  ? starredPapers.length
                  : activeIssue?.papers.length ?? 0}{" "}
                篇
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between max-sm:gap-1 max-sm:[&>button]:px-1.5 max-sm:[&>button>svg]:hidden">
          {filteredPapers.length > 0 && (
            <button
              type="button"
              disabled={translatingAll}
              onClick={handleToggleTranslateAll}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                allTranslated
                  ? "border-[var(--papers-accent,#1d4ed8)] bg-[var(--papers-accent-solid,#1d4ed8)]/10 text-[var(--papers-accent,#1d4ed8)]"
                  : "border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] text-[var(--color-text-secondary,#475569)] hover:bg-[var(--papers-muted,#f1f5f9)]"
              }`}
            >
              {translatingAll ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Languages className="size-3.5" aria-hidden="true" />
              )}
              {translatingAll ? "翻译中…" : allTranslated ? "显示原文" : "全部译为中文"}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPrefs(v => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              showPrefs
                ? "border-[var(--papers-accent,#1d4ed8)] bg-[var(--papers-accent-solid,#1d4ed8)]/10 text-[var(--papers-accent,#1d4ed8)]"
                : "border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] text-[var(--color-text-secondary,#475569)] hover:bg-[var(--papers-muted,#f1f5f9)]"
            }`}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            研究主题
          </button>

          <button
            type="button"
            disabled={!connected || refreshing}
            onClick={() => handleRefresh()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            {refreshing ? "拉取中…" : "拉取今日论文"}
          </button>

          <button
            type="button"
            onClick={onOpenWiki}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-secondary,#475569)] transition-colors hover:bg-[var(--papers-muted,#f1f5f9)] hover:text-[var(--color-text-primary,#0f172a)]"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            知识库 / 文献库
          </button>
        </div>
      </header>

      {/* Topic Preferences Drawer */}
      {showPrefs && (
        <div className="border-b border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-5 py-3.5">
          <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs font-medium text-[var(--color-text-secondary,#64748b)]">
                关注关键词：
              </span>
              {draftTopics.map(topic => (
                <span
                  key={topic}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--papers-accent-solid,#1d4ed8)]/10 px-2.5 py-0.5 text-xs font-medium text-[var(--papers-accent,#1d4ed8)]"
                >
                  {topic}
                  <button
                    type="button"
                    onClick={() => setDraftTopics(prev => prev.filter(t => t !== topic))}
                    aria-label={`移除 ${topic}`}
                    className="hover:opacity-70"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={topicInput}
                  onChange={e => setTopicInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTopic();
                    }
                  }}
                  placeholder="添加关键词后回车…"
                  className="w-36 rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-background,#f8fafc)] px-2.5 py-1 text-xs outline-none placeholder:text-muted-foreground focus:border-[var(--papers-accent,#1d4ed8)]"
                />
                <button
                  type="button"
                  onClick={handleAddTopic}
                  className="rounded-lg border border-[var(--color-border,#e2e8f0)] px-2 py-1 text-xs hover:bg-[var(--papers-muted,#f1f5f9)]"
                >
                  添加
                </button>
              </div>
              {state?.records && (
                <DailyPaperPushSettings
                  topics={draftTopics}
                  limit={draftLimit}
                  disabled={refreshing}
                  onIssue={id => {
                    setSelectedIssueId(id);
                    setViewMode("issue");
                    setSearchQuery("");
                    setShowPrefs(false);
                  }}
                />
              )}
            </div>

            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-secondary,#64748b)]">
                每次拉取
                <select
                  value={draftLimit}
                  onChange={e => setDraftLimit(Number(e.target.value))}
                  className="rounded-md border border-[var(--color-border,#e2e8f0)] bg-[var(--color-background,#f8fafc)] px-2 py-1 text-xs text-[var(--color-text-primary,#0f172a)]"
                >
                  <option value={6}>6 篇</option>
                  <option value={10}>10 篇</option>
                  <option value={15}>15 篇</option>
                  <option value={20}>20 篇</option>
                </select>
              </label>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => handleRefresh(draftTopics, draftLimit)}
                className="rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                保存并立即拉取
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed right-6 bottom-6 z-50 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
          }`}
        >
          {toast.type === "ok" ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : null}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Main 3-Column Body */}
      {!connected ? (
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-[var(--color-text-secondary,#64748b)]">
          后端未连接，暂时无法加载每日论文。
        </div>
      ) : isLoading ? (
        <div className="flex flex-1 items-center justify-center gap-2 p-8 text-sm text-[var(--color-text-secondary,#64748b)]">
          <Loader2 className="size-4 animate-spin" />
          正在加载每日论文…
        </div>
      ) : issues.length === 0 && viewMode === "issue" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <Newspaper className="size-10 text-[var(--color-text-secondary,#94a3b8)]" />
          <p className="text-sm font-medium">还没有拉取过每日论文</p>
          <p className="max-w-md text-xs text-[var(--color-text-secondary,#64748b)]">
            直接从 arXiv 按你的研究主题拉取结构化最新论文，并一键沉淀到文献库与 LLM Wiki。
          </p>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => handleRefresh()}
            className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "正在从 arXiv 拉取…" : "立即拉取今日论文"}
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[270px_minmax(0,1fr)_340px]">
          {/* Left Column: Mode Switch, Issue Switcher & Paper TOC */}
          <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] max-lg:max-h-[45%] max-lg:shrink-0 max-lg:border-b">
            <div className="border-b border-[var(--color-border,#e2e8f0)] p-3">
              <div className="mb-2.5 grid grid-cols-2 gap-1 rounded-lg bg-[var(--papers-muted,#f1f5f9)] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode("issue")}
                  className={`flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    viewMode === "issue"
                      ? "bg-[var(--color-surface,#ffffff)] text-[var(--color-text-primary,#0f172a)] shadow-xs"
                      : "text-[var(--color-text-secondary,#64748b)] hover:text-[var(--color-text-primary,#0f172a)]"
                  }`}
                >
                  <Newspaper className="size-3" aria-hidden="true" />
                  每日期刊
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("favorites")}
                  className={`flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    viewMode === "favorites"
                      ? "bg-[var(--color-surface,#ffffff)] text-amber-700 shadow-xs dark:text-amber-300"
                      : "text-[var(--color-text-secondary,#64748b)] hover:text-[var(--color-text-primary,#0f172a)]"
                  }`}
                >
                  <Star
                    className={`size-3 ${
                      viewMode === "favorites" || starredPapers.length > 0
                        ? "fill-amber-400 text-amber-400"
                        : ""
                    }`}
                    aria-hidden="true"
                  />
                  收藏夹 ({starredPapers.length})
                </button>
              </div>

              {viewMode === "issue" && (
                <>
                  <div className="mb-1.5 text-[11px] font-medium text-[var(--color-text-secondary,#64748b)]">
                    历史期数 ({issues.length})
                  </div>
                  <select
                    aria-label="选择每日论文期数"
                    value={activeIssue?.id ?? ""}
                    onChange={e => setSelectedIssueId(e.target.value)}
                    className="w-full rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-background,#f8fafc)] px-2.5 py-1.5 text-xs text-[var(--color-text-primary,#0f172a)] outline-none focus:border-[var(--papers-accent,#1d4ed8)]"
                  >
                    {issues.map(issue => (
                      <option key={issue.id} value={issue.id}>
                        {issue.date} · {issue.papers.length} 篇
                      </option>
                    ))}
                  </select>
                </>
              )}

              <div className={`relative ${viewMode === "issue" ? "mt-2.5" : ""}`}>
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--color-text-secondary,#94a3b8)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={
                    viewMode === "favorites"
                      ? "在收藏夹中搜索…"
                      : "筛选标题、作者、摘要…"
                  }
                  className="w-full rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-background,#f8fafc)] py-1.5 pr-2.5 pl-8 text-xs outline-none placeholder:text-muted-foreground focus:border-[var(--papers-accent,#1d4ed8)]"
                />
              </div>
            </div>

            <div className="relative flex shrink-0 items-center justify-between px-4 py-2 text-xs lg:pt-3 lg:pb-1 lg:text-[11px] lg:text-[var(--color-text-secondary)]">
              {viewMode === "favorites" ? "收藏目录" : "本期目录"} ({filteredPapers.length})
              <button
                type="button"
                aria-label="论文目录"
                aria-expanded={mobilePanel === "toc"}
                onClick={() => setMobilePanel(mobilePanel === "toc" ? null : "toc")}
                className="after:absolute after:inset-0 lg:hidden"
              >
                <ChevronDown className={`size-4 ${mobilePanel === "toc" ? "rotate-180" : ""}`} />
              </button>
            </div>
            <div className={`min-h-0 overflow-y-auto p-2 lg:flex-1 ${mobilePanel === "toc" ? "" : "max-lg:hidden"}`}>
              <ul className="space-y-1">
                {filteredPapers.map((paper, idx) => {
                  const selected = activePaper?.id === paper.id;
                  const inLib = Boolean(isInLibrary(paper));
                  const inWiki = isInWiki(paper);
                  const isRead = readSet.has(paper.id);
                  const isStarred = starSet.has(paper.id);
                  return (
                    <li key={paper.id}>
                      <button
                        type="button"
                        onClick={() => scrollToPaper(paper.id)}
                        className={`flex w-full flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors ${
                          selected
                            ? "bg-[var(--papers-accent-solid,#1d4ed8)]/10 text-[var(--papers-accent,#1d4ed8)]"
                            : "hover:bg-[var(--papers-muted,#f1f5f9)]"
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold ${
                              selected
                                ? "bg-[var(--papers-accent-solid,#1d4ed8)] text-white"
                                : "bg-[var(--papers-muted-strong,#e2e8f0)] text-[var(--color-text-secondary,#475569)]"
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span
                            className={`line-clamp-2 text-xs leading-snug font-medium ${
                              isRead && !selected ? "opacity-65" : ""
                            }`}
                          >
                            {paper.title}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pl-6">
                          {paper.published && (
                            <span className="font-mono text-[10px] text-[var(--color-text-secondary,#64748b)]">
                              {paper.published}
                            </span>
                          )}
                          {isStarred && <Star className="size-3 fill-amber-400 text-amber-400" />}
                          {inLib && (
                            <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                              文献库
                            </span>
                          )}
                          {inWiki && (
                            <span className="rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                              Wiki
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>

          {/* Center Column: Structured Paper Cards */}
          <section
            key={viewMode === "issue" ? activeIssue?.brief?.key ?? activeIssue?.id : "favorites"}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 xl:px-6"
          >
            <div className="mx-auto max-w-[820px] space-y-4 pb-16">
              {viewMode === "issue" && activeIssue && (
                <DailyPaperBrief
                  issue={activeIssue}
                  onReload={() => void mutateDaily()}
                  onPaper={id => {
                    setSearchQuery("");
                    scrollToPaper(id);
                  }}
                />
              )}

              {/* Favorites Empty State */}
              {viewMode === "favorites" && filteredPapers.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-[var(--color-border,#cbd5e1)] bg-[var(--color-surface,#ffffff)] px-6 py-14 text-center">
                  <Star className="size-9 text-amber-400/70" aria-hidden="true" />
                  <p className="text-sm font-medium">
                    {starredPapers.length === 0
                      ? "收藏夹还是空的"
                      : "没有匹配的收藏论文"}
                  </p>
                  <p className="max-w-sm text-xs text-[var(--color-text-secondary,#64748b)]">
                    {starredPapers.length === 0
                      ? "在每日期刊中点击论文卡片右上角的星标，即可跨期收藏到这里随时精读或沉淀。"
                      : "换个关键词试试，或清空左侧搜索框查看全部收藏。"}
                  </p>
                  {starredPapers.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setViewMode("issue")}
                      className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
                    >
                      去逛逛每日期刊
                    </button>
                  )}
                </div>
              )}

              {filteredPapers.map((paper, idx) => {
                const selected = activePaper?.id === paper.id;
                const inLib = Boolean(isInLibrary(paper));
                const inWiki = isInWiki(paper);
                const isRead = readSet.has(paper.id);
                const isStarred = starSet.has(paper.id);
                const showZh = showZhIds.has(paper.id);
                const isTranslating = translatingIds.has(paper.id);
                const zhTitle = translations[paper.id]?.title_zh || paper.title_zh || "";
                const zhAbstract = translations[paper.id]?.abstract_zh || paper.abstract_zh || "";

                return (
                  <article
                    key={paper.id}
                    id={`daily-paper-${paper.id}`}
                    tabIndex={-1}
                    onClick={() => setSelectedPaperId(paper.id)}
                    className={`cursor-pointer rounded-2xl border bg-[var(--color-surface,#ffffff)] p-6 transition-all ${
                      selected
                        ? "border-[var(--papers-accent,#1d4ed8)] ring-2 ring-[var(--papers-accent,#1d4ed8)]/15"
                        : "border-[var(--color-border,#e2e8f0)] hover:border-[var(--papers-accent,#1d4ed8)]/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-[var(--papers-accent-solid,#1d4ed8)]/10 font-mono text-xs font-semibold text-[var(--papers-accent,#1d4ed8)]">
                          {idx + 1}
                        </span>
                        <div>
                          <h2 className="text-[16px] leading-snug font-semibold tracking-tight text-[var(--color-text-primary,#0f172a)]">
                            {showZh && zhTitle ? zhTitle : paper.title}
                          </h2>
                          {showZh && zhTitle && (
                            <p className="mt-0.5 text-xs text-[var(--color-text-secondary,#64748b)]">
                              {paper.title}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-text-secondary,#64748b)]">
                            {paper.authors.length > 0 && (
                              <span>
                                {paper.authors.slice(0, 5).join(", ")}
                                {paper.authors.length > 5 ? ` 等 ${paper.authors.length} 人` : ""}
                              </span>
                            )}
                            {paper.published && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Calendar className="size-3" />
                                {paper.published}
                              </span>
                            )}
                            {paper.url && (
                              <a
                                href={paper.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={e => e.stopPropagation()}
                                className="inline-flex items-center gap-1 font-medium text-[var(--papers-accent,#1d4ed8)] hover:underline"
                              >
                                arXiv
                                <ExternalLink className="size-3" />
                              </a>
                            )}
                            {paper.pdf_url && (
                              <a
                                href={paper.pdf_url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={e => e.stopPropagation()}
                                className="inline-flex items-center gap-1 font-medium text-[var(--papers-accent,#1d4ed8)] hover:underline"
                              >
                                <FileText className="size-3" />
                                PDF
                              </a>
                            )}
                          </div>
                          {paper.categories.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {paper.categories.map(cat => (
                                <span
                                  key={cat}
                                  className="rounded-md bg-[var(--papers-muted,#f1f5f9)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--color-text-secondary,#475569)]"
                                >
                                  {cat}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          toggleStar(paper);
                        }}
                        aria-label={isStarred ? "取消收藏" : "收藏论文"}
                        className="rounded-lg p-1.5 text-[var(--color-text-secondary,#94a3b8)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                      >
                        <Star
                          className={`size-4 ${isStarred ? "fill-amber-400 text-amber-400" : ""}`}
                        />
                      </button>
                    </div>

                    <p className="mt-4 text-[13.5px] leading-relaxed text-[var(--color-text-primary,#1e293b)]">
                      {showZh && zhAbstract ? zhAbstract : paper.abstract}
                    </p>

                    <div
                      className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border,#e2e8f0)] pt-3"
                      onClick={e => e.stopPropagation()}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isTranslating}
                          onClick={() => handleToggleTranslate(paper)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            showZh
                              ? "bg-sky-500/12 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                              : "border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] text-[var(--color-text-primary,#0f172a)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                          }`}
                        >
                          {isTranslating ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Languages className="size-3.5" />
                          )}
                          {isTranslating ? "翻译中…" : showZh ? "查看原文" : "翻译中文"}
                        </button>
                        <button
                          type="button"
                          disabled={savingSourceId === paper.id}
                          onClick={() => handleAddToLibrary(paper)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            inLib
                              ? "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                              : "border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] text-[var(--color-text-primary,#0f172a)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                          }`}
                        >
                          {savingSourceId === paper.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : inLib ? (
                            <Check className="size-3.5" />
                          ) : (
                            <Library className="size-3.5" />
                          )}
                          {inLib ? "已在文献库" : "加入文献库"}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPaperId(paper.id);
                            setWikiTitle(paper.title);
                            setWikiBody(paper.abstract);
                            setWikiFormOpen(true);
                            setMobilePanel("inspector");
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            inWiki
                              ? "bg-indigo-500/12 text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300"
                              : "border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] text-[var(--color-text-primary,#0f172a)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                          }`}
                        >
                          <BookMarked className="size-3.5" />
                          {inWiki ? "已沉淀 Wiki" : "沉淀到 LLM Wiki"}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleAskPaper(paper)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-text-primary,#0f172a)] transition-colors hover:bg-[var(--papers-muted,#f1f5f9)]"
                        >
                          <Bot className="size-3.5 text-[var(--papers-accent,#1d4ed8)]" />
                          就这篇问金乌
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleRead(paper)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition-colors ${
                          isRead
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-[var(--color-text-secondary,#64748b)] hover:text-[var(--color-text-primary,#0f172a)]"
                        }`}
                      >
                        <CheckCircle2 className="size-3.5" />
                        {isRead ? "已读" : "标记已读"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Right Column: Paper Inspector & Closed-Loop Actions */}
          <aside className="flex min-h-0 flex-col border-l border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] max-lg:max-h-[45%] max-lg:shrink-0 max-lg:border-t">
            <div className="relative flex shrink-0 items-center gap-3 px-4 py-3 text-xs lg:px-5 lg:pt-5 lg:pb-0 lg:text-[11px] lg:text-[var(--color-text-secondary)]">
              <span className="shrink-0">论文操作台</span>
              <button
                type="button"
                aria-label="论文操作台"
                aria-expanded={mobilePanel === "inspector"}
                onClick={() => setMobilePanel(mobilePanel === "inspector" ? null : "inspector")}
                className="flex min-w-0 flex-1 items-center gap-3 after:absolute after:inset-0 lg:hidden"
              >
                <span className="flex-1 truncate text-left text-[var(--color-text-secondary)]">{activePaper?.title}</span>
                <ChevronDown className={`size-4 ${mobilePanel === "inspector" ? "" : "rotate-180"}`} />
              </button>
            </div>
            {activePaper ? (
              <div className={`min-h-0 overflow-y-auto p-5 lg:flex-1 lg:pt-0 ${mobilePanel === "inspector" ? "" : "max-lg:hidden"}`}>
                <h3 className="mt-1.5 text-sm leading-snug font-semibold text-[var(--color-text-primary,#0f172a)]">
                  {activePaper.title}
                </h3>

                <dl className="mt-3 space-y-2 rounded-xl border border-[var(--color-border,#e2e8f0)] bg-[var(--color-background,#f8fafc)] p-3 text-xs">
                  {activePaper.authors.length > 0 && (
                    <div>
                      <dt className="text-[11px] text-[var(--color-text-secondary,#64748b)]">作者</dt>
                      <dd className="mt-0.5 text-[var(--color-text-primary,#0f172a)]">
                        {activePaper.authors.join(", ")}
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <dt className="text-[11px] text-[var(--color-text-secondary,#64748b)]">发布日期</dt>
                      <dd className="mt-0.5 font-mono">{activePaper.published || "—"}</dd>
                    </div>
                    <div className="text-right">
                      <dt className="text-[11px] text-[var(--color-text-secondary,#64748b)]">标识</dt>
                      <dd className="mt-0.5 font-mono text-[11px]">{activePaper.source_id}</dd>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 pt-1">
                    {activePaper.url && (
                      <a
                        href={activePaper.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[var(--papers-accent,#1d4ed8)] hover:underline"
                      >
                        arXiv 原文
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                    {activePaper.pdf_url && (
                      <a
                        href={activePaper.pdf_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[var(--papers-accent,#1d4ed8)] hover:underline"
                      >
                        <FileText className="size-3.5" />
                        打开 PDF
                      </a>
                    )}
                  </div>
                </dl>

                <div className="mt-4 space-y-2.5">
                  <div className="text-xs font-semibold text-[var(--color-text-primary,#0f172a)]">
                    知识闭环
                  </div>

                  <button
                    type="button"
                    disabled={savingSourceId === activePaper.id}
                    onClick={() => handleAddToLibrary(activePaper)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                      isInLibrary(activePaper)
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                        : "border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {savingSourceId === activePaper.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : isInLibrary(activePaper) ? (
                        <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Library className="size-4 text-[var(--papers-accent,#1d4ed8)]" />
                      )}
                      {isInLibrary(activePaper) ? "已加入文献库（点击刷新）" : "添加到文献库"}
                    </span>
                    <Plus className="size-3.5 opacity-60" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setWikiFormOpen(v => !v)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                      isInWiki(activePaper)
                        ? "border-indigo-200 bg-indigo-50/70 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200"
                        : "border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] hover:bg-[var(--papers-muted,#f1f5f9)]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <BookMarked className="size-4 text-indigo-600 dark:text-indigo-400" />
                      {isInWiki(activePaper) ? "已沉淀到 LLM Wiki（可再新增）" : "沉淀到 LLM Wiki"}
                    </span>
                    {wikiFormOpen ? (
                      <ChevronDown className="size-3.5 opacity-60" />
                    ) : (
                      <ChevronRight className="size-3.5 opacity-60" />
                    )}
                  </button>

                  {wikiFormOpen && (
                    <form
                      onSubmit={handleProposeWiki}
                      className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/30 p-3.5 text-xs dark:border-indigo-900 dark:bg-indigo-950/20"
                    >
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[var(--color-text-secondary,#64748b)]">
                          条目类型
                        </label>
                        <select
                          value={wikiType}
                          onChange={e => setWikiType(e.target.value as WikiEntryType)}
                          className="w-full rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--papers-accent,#1d4ed8)]"
                        >
                          {WIKI_TYPE_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[var(--color-text-secondary,#64748b)]">
                          条目标题
                        </label>
                        <input
                          type="text"
                          value={wikiTitle}
                          onChange={e => setWikiTitle(e.target.value)}
                          className="w-full rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--papers-accent,#1d4ed8)]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-[var(--color-text-secondary,#64748b)]">
                          {(WIKI_TYPE_OPTIONS.find(o => o.value === wikiType) ?? WIKI_TYPE_OPTIONS[0]).fieldLabel}
                        </label>
                        <textarea
                          rows={5}
                          value={wikiBody}
                          onChange={e => setWikiBody(e.target.value)}
                          className="w-full rounded-lg border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] p-2 text-xs leading-relaxed outline-none focus:border-[var(--papers-accent,#1d4ed8)]"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-secondary,#64748b)]">
                          <input
                            type="checkbox"
                            checked={alsoAddSource}
                            onChange={e => setAlsoAddSource(e.target.checked)}
                          />
                          同时加入文献库并关联
                        </label>
                        <select
                          aria-label="置信度"
                          value={wikiConfidence}
                          onChange={e => setWikiConfidence(e.target.value as "high" | "medium" | "low")}
                          className="rounded-md border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#ffffff)] px-2 py-1 text-[11px]"
                        >
                          <option value="medium">置信度：中</option>
                          <option value="high">置信度：高</option>
                          <option value="low">置信度：低</option>
                        </select>
                      </div>

                      <button
                        type="submit"
                        disabled={submittingWiki}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--papers-accent-solid,#1d4ed8)] py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {submittingWiki ? <Loader2 className="size-3.5 animate-spin" /> : null}
                        提交为 LLM Wiki 候选条目
                      </button>
                    </form>
                  )}

                  <button
                    type="button"
                    onClick={() => handleAskPaper(activePaper)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--papers-accent-solid,#1d4ed8)] px-3.5 py-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                  >
                    <Bot className="size-4" />
                    就这篇论文问金乌
                  </button>
                </div>
              </div>
            ) : (
              <div className={`flex flex-1 items-center justify-center p-6 text-xs text-[var(--color-text-secondary,#64748b)] ${mobilePanel === "inspector" ? "" : "max-lg:hidden"}`}>
                选择左侧或中间的一篇论文查看操作台
              </div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}

function DailyPaperBrief({ issue, onPaper, onReload }: {
  issue: DailyPaperIssue;
  onPaper: (id: string) => void;
  onReload: () => void;
}) {
  const { brief, papers } = issue;
  const retry = React.useRef(false);
  const { data, error, isValidating, mutate } = useSWR(
    brief && papers.length && !["generated", "insufficient"].includes(brief.status)
      ? ["/api/daily-papers/brief", issue.id, brief.key] as const : null,
    ([, id, key]) => fetchDailyPaperBrief(id, key, retry.current),
    {
      revalidateOnMount: brief?.status === "pending" ? undefined : false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      shouldRetryOnError: false,
      onSuccess: result => { if (result.status === "stale") onReload(); },
    },
  );
  const guide = data ?? brief;
  if (!papers.length || guide?.status !== "generated") {
    const pending = isValidating || (!error && guide?.status === "pending");
    const stale = guide?.status === "stale";
    const message = !papers.length ? "本期没有论文。"
      : !guide ? "当前服务未提供 AI 导读。"
      : stale ? "本期论文已更新。"
      : guide.status === "insufficient" ? "本期没有可用摘要，请直接查看原文。"
      : guide.status === "unavailable" ? "模型不可用，请检查金乌的模型配置。"
      : "生成失败，可先阅读下方论文。";
    return (
      <div role="status" className="paper-brief flex flex-wrap items-center gap-2">
        {pending ? (
          <><Loader2 className="size-4 animate-spin" />正在根据 {brief?.abstract_count} 篇摘要生成导读…</>
        ) : (
          <>
            <strong>导读未生成</strong>
            <span>{message}</span>
            {guide && papers.length > 0 && guide.status !== "insufficient" && (
              <button type="button" onClick={() => {
                if (stale) return onReload();
                retry.current = true;
                void mutate();
              }}>{stale ? "更新列表" : "重试生成"}</button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <section className="paper-brief" aria-label="本期 AI 导读">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <h2 className="inline-flex items-center gap-1.5 font-semibold text-[var(--papers-accent)]">
          <Sparkles className="size-4" />AI 导读
        </h2>
        <span>{issue.date} · 基于 {guide.abstract_count} 篇摘要
          {papers.length > guide.abstract_count && ` · ${papers.length - guide.abstract_count} 篇缺摘要`}
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed font-medium text-[var(--color-text-primary)]">{guide.summary}</p>
      <h3 className="mt-4 text-xs font-semibold">优先阅读</h3>
      <ol>
        {guide.picks.map(pick => {
          const index = papers.findIndex(p => p.id === pick.paper_id);
          const paper = papers[index];
          if (!paper) return null;
          return (
            <li key={paper.id}>
              <button type="button" title={paper.title} onClick={() => onPaper(paper.id)}>
                <span className="shrink-0 font-mono">#{index + 1}</span>
                <span className="line-clamp-2 leading-snug">{paper.title}</span>
                <ChevronRight className="size-3.5 shrink-0" />
              </button>
              <p className="text-[var(--color-text-primary)]">{pick.finding}</p>
              <p>推荐理由：{pick.reason}</p>
              <details>
                <summary>摘要原句</summary>
                <blockquote>{pick.evidence}</blockquote>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
