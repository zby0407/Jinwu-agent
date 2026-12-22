"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useQueryState } from "nuqs";
import useSWR from "swr";
import {
  BookMarked, BookOpen, Bot, Check, CircleCheck, Clock, ExternalLink, FileText,
  History, Languages, Library, LoaderCircle, Newspaper, RotateCw, Search, Sliders, Star, X,
} from "@/components/kubai-icons";
import {
  fetchDailyPapers,
  paperTime,
  recordStatus,
  refreshDailyPapers,
  translateDailyPaper,
  updateDailyPaperPreferences,
  type DailyPaper,
  type DailyPaperPreferences,
} from "@/lib/dailyPapers";
import {
  addKbSource,
  fetchKbEntries,
  fetchKbSources,
  proposeKbEntry,
  type ProposeKbEntryInput,
} from "@/lib/knowledgeBase";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import { DailyPaperRecords } from "./DailyPaperRecords";
import { DailyPaperSettings } from "./DailyPaperSettings";
import "./DailyPapers.css";

const READ_STATE_KEY = "jw:daily-papers:read:v2";
const STAR_STATE_KEY = "jw:daily-papers:star:v2";
const STAR_PAPERS_KEY = "jw:daily-papers:star-papers:v1";

type Panel = "auto" | "preferences" | "records" | null;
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
    error,
    isLoading,
    mutate: mutateDaily,
  } = useSWR(connected ? "/be/api/daily-papers" : null, fetchDailyPapers, {
    refreshInterval: data => data?.running ? 3000 : 60000,
    shouldRetryOnError: false,
  });

  const issues = useMemo(() => state?.issues ?? [], [state?.issues]);
  const preferences = state?.preferences;
  const records = useMemo(() => [...(state?.records ?? [])].sort(
    (a, b) => Date.parse(b.started_at) - Date.parse(a.started_at),
  ), [state?.records]);
  const lastRecord = records.find(record => record.status !== "running");
  const [recordId, setRecordId] = useQueryState("paperRecord");
  const [panelChoice, setPanelChoice] = useState<Panel>("auto");
  const panel = recordId ? "records" : panelChoice;

  function openPanel(next: Panel, id: string | null = null) {
    setPanelChoice(next);
    void setRecordId(id);
  }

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
    connected ? ["kb:sources:daily-papers", lastRecord?.id] : null,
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
  const [searchQuery, setSearchQuery] = useState("");
  const [readSet, setReadSet] = useState<Set<string>>(() => loadStringSet(READ_STATE_KEY));
  const [starSet, setStarSet] = useState<Set<string>>(() => loadStringSet(STAR_STATE_KEY));
  const [starredPaperMap, setStarredPaperMap] = useState<Record<string, DailyPaper>>(() =>
    loadStarredPaperMap(),
  );
  const [action, setAction] = useState<"refresh" | "save" | null>(null);
  const refreshing = action === "refresh" || state?.running;
  const disabled = !connected || !state || !!action || state.running;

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
  const [wikiPaperId, setWikiPaperId] = useState<string | null>(null);
  const [wikiType, setWikiType] = useState<WikiEntryType>("mechanism");
  const [wikiTitle, setWikiTitle] = useState("");
  const [wikiBody, setWikiBody] = useState("");
  const [wikiConfidence, setWikiConfidence] = useState<"high" | "medium" | "low">("medium");
  const [alsoAddSource, setAlsoAddSource] = useState(true);
  const [submittingWiki, setSubmittingWiki] = useState(false);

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
        p.journal?.toLowerCase().includes(q) ||
        p.journal_id?.toLowerCase().includes(q) ||
        p.abstract.toLowerCase().includes(q) ||
        (p.abstract_zh ?? "").toLowerCase().includes(q) ||
        p.categories.join(" ").toLowerCase().includes(q),
    );
  }, [viewMode, starredPapers, activeIssue, searchQuery]);

  const activePaper = filteredPapers.find(paper => paper.id === wikiPaperId);

  function paperIssueId(paper: DailyPaper) {
    return viewMode === "issue"
      ? activeIssue?.id
      : issues.find(issue => issue.papers.some(item => item.id === paper.id))?.id;
  }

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

  function selectIssue(id: string) {
    setViewMode("issue");
    setSelectedIssueId(id);
    setSearchQuery("");
    setWikiPaperId(null);
  }

  async function handlePreferences(value?: DailyPaperPreferences, refresh = true, retryId?: string) {
    if (disabled) return false;
    setAction(refresh ? "refresh" : "save");
    try {
      if (value && !refresh) {
        await mutateDaily(await updateDailyPaperPreferences(value), false);
        setToast({ type: "ok", text: "已保存推送偏好" });
        return true;
      }
      const result = await refreshDailyPapers(retryId ? { retry_id: retryId } : value);
      await mutateDaily(result, false);
      const { record, issue } = result;
      if (issue) selectIssue(issue.id);
      if (retryId || record.status !== "success") openPanel("records", record.id);
      else if (panel) openPanel("auto");
      setToast({
        type: record.status === "failed" || record.status === "partial" ? "error" : "ok",
        text: `推送${recordStatus[record.status]} · 本次 ${record.count} 篇`,
      });
      return true;
    } catch (err) {
      setToast({
        type: "error",
        text: err instanceof Error ? err.message : "操作失败，请重试",
      });
      void mutateDaily();
      return false;
    } finally {
      setAction(null);
    }
  }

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
        content.run_id = `daily-papers:${paperIssueId(activePaper) ?? "today"}`;
      }

      const res = await proposeKbEntry({
        entry_type: wikiType,
        title: trimmedTitle,
        content,
        source_type: "literature",
        source_ref: activePaper.url || activePaper.doi || sourceId,
        confidence: wikiConfidence,
        run_id: `daily-papers:${paperIssueId(activePaper) ?? "today"}`,
        source_id: sourceId,
      });
      await mutateEntries();
      setWikiPaperId(null);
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
        issue_id: paperIssueId(paper) ?? "",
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
            issue_id: paperIssueId(paper) ?? "",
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

  const favorites = viewMode === "favorites";
  const showRecords = panel === "records";
  const issueCount = activeIssue?.papers.length ?? 0;
  const typeMeta = WIKI_TYPE_OPTIONS.find(option => option.value === wikiType) ?? WIKI_TYPE_OPTIONS[0];

  return (
    <main className="daily-papers-view dp-root" aria-label="每日论文" data-panel={panel ?? "closed"}>
      <header className="dp-header">
        <div className="dp-line dp-top">
          <h1>每日论文</h1>
          <button type="button" className="dp-end" onClick={onOpenWiki}>
            <BookOpen /> 知识库 / 文献库
          </button>
          <button
            type="button" className="dp-link" disabled={disabled}
            title="按已保存的偏好拉取"
            onClick={() => handlePreferences()}
          >
            <RotateCw className={refreshing ? "animate-spin" : ""} />
            {refreshing ? "拉取中…" : "拉取今日论文"}
          </button>
        </div>
        {preferences && (
          <div className="dp-line dp-summary">
            <button type="button" onClick={() => openPanel("records", lastRecord?.id)}>
              <History />
              {lastRecord ? (
                <>
                  上次 {paperTime(lastRecord.finished_at || lastRecord.started_at).slice(5)}
                  <span data-result={lastRecord.status}>
                    {recordStatus[lastRecord.status]} · {lastRecord.count} 篇
                  </span>
                </>
              ) : "暂无推送记录"}
            </button>
            <button type="button" onClick={() => openPanel("preferences")}>
              <Clock />
              {!preferences.enabled
                ? `已暂停每日 ${preferences.time} 推送（北京时间）`
                : state.next_run ? `下次 ${paperTime(state.next_run).slice(5)}（北京时间）` : "服务端未启用定时"}
            </button>
            <div className="dp-line dp-open">
              <button type="button" className="dp-link" onClick={() => openPanel("preferences")}>
                <Sliders /> 推送偏好
              </button>
              <button type="button" className="dp-link" onClick={() => openPanel("records")}>
                <History /> 推送记录
              </button>
            </div>
          </div>
        )}
      </header>
      {toast && <p role="status" className="dp-notice" data-result={toast.type === "error" ? "failed" : "success"}>{toast.text}</p>}
      {!connected ? (
        <p className="dp-empty">后端未连接，暂时无法加载每日论文。</p>
      ) : !state && isLoading ? (
        <p className="dp-empty">正在加载每日论文…</p>
      ) : (
        <>
          {error && (
            <p role="alert" className="dp-notice" data-result="failed">
              加载每日论文失败。 <button type="button" className="dp-link" onClick={() => mutateDaily()}>重试</button>
            </p>
          )}
          {preferences && (
            <div className="dp-body">
              <section className="dp-feed" aria-label="论文列表">
                <div className="dp-line dp-toolbar">
                  <div className="dp-tabs">
                    <button
                      type="button"
                      aria-pressed={!favorites}
                      onClick={() => { setViewMode("issue"); setSearchQuery(""); }}
                    >
                      每日期刊 <span>{issueCount}</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={favorites}
                      onClick={() => { setViewMode("favorites"); setSearchQuery(""); }}
                    >
                      收藏夹 <span>{starredPapers.length}</span>
                    </button>
                  </div>
                  {!favorites && issues.length > 0 && (
                    <label className="dp-line dp-end">
                      历史期数
                      <select
                        aria-label="选择每日论文期数"
                        value={activeIssue?.id}
                        onChange={e => selectIssue(e.target.value)}
                      >
                        {issues.map(issue => (
                          <option key={issue.id} value={issue.id}>{issue.date} · {issue.papers.length} 篇</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <div className="dp-line dp-tools">
                  <label className="dp-input-line">
                    <Search />
                    <input
                      type="search"
                      aria-label="搜索论文"
                      placeholder={favorites ? "在收藏夹中搜索…" : "筛选标题、作者、期刊、摘要…"}
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                    />
                  </label>
                  {filteredPapers.length > 0 && (
                    <button
                      type="button" className="dp-end"
                      disabled={translatingAll || translatingIds.size > 0}
                      onClick={handleToggleTranslateAll}
                    >
                      <Languages />
                      {translatingAll ? "翻译中…" : allTranslated ? "显示原文" : "全部译为中文"}
                    </button>
                  )}
                </div>
                <div key={favorites ? "favorites" : activeIssue?.id} className="dp-scroll dp-list">
                  {!favorites && activeIssue?.ai_brief && !searchQuery && (
                    <details className="dp-brief">
                      <summary>本期导读</summary>
                      <p>{activeIssue.ai_brief}</p>
                    </details>
                  )}
                  {!filteredPapers.length && (
                    <div className="dp-empty">
                      {favorites ? <Star /> : <Newspaper />}
                      {searchQuery ? (
                        <>
                          没有匹配的论文
                          <button type="button" className="dp-link" onClick={() => setSearchQuery("")}>清空搜索</button>
                        </>
                      ) : favorites ? (
                        <>
                          收藏夹还是空的
                          <p>点击论文旁的星标，即可跨期收藏。</p>
                        </>
                      ) : (
                        <>
                          {issues.length ? "本期暂无论文" : "暂无每日论文"}
                          <p>按研究主题或指定期刊拉取论文，结果会按日期归档。</p>
                          <button type="button" className="dp-link" onClick={() => openPanel("preferences")}>设置推送偏好</button>
                        </>
                      )}
                    </div>
                  )}
                  {filteredPapers.map((paper, index) => {
                    const inLib = isInLibrary(paper);
                    const isRead = readSet.has(paper.id);
                    const isStarred = starSet.has(paper.id);
                    const showZh = showZhIds.has(paper.id);
                    const translating = translatingIds.has(paper.id);
                    const zhTitle = translations[paper.id]?.title_zh || paper.title_zh;
                    const zhAbstract = translations[paper.id]?.abstract_zh || paper.abstract_zh;
                    const wikiOpen = wikiPaperId === paper.id;
                    const provider = paper.provider === "openalex" ? "OpenAlex" : paper.provider === "arxiv" ? "arXiv" : paper.provider;
                    return (
                      <article className="dp-paper" key={paper.id} data-read={isRead}>
                        <div className="dp-line dp-byline">
                          <span>{String(index + 1).padStart(2, "0")}</span>
                          <span title={paper.journal_id}>{paper.journal || paper.journal_id || provider}</span>
                          {paper.published && <time>{paper.published}</time>}
                          <button
                            type="button" aria-label={isStarred ? "取消收藏" : "收藏论文"}
                            aria-pressed={isStarred} className="dp-end dp-star"
                            onClick={() => toggleStar(paper)}
                          >
                            <Star />
                          </button>
                        </div>
                        <h2>{showZh && zhTitle ? zhTitle : paper.title}</h2>
                        {showZh && zhTitle && <p className="dp-secondary">{paper.title}</p>}
                        <div className="dp-line dp-meta">
                          {paper.authors.length > 0 && (
                            <span>{paper.authors.slice(0, 4).join(", ")}{paper.authors.length > 4 ? ` 等 ${paper.authors.length} 人` : ""}</span>
                          )}
                          {paper.url && <a href={paper.url} target="_blank" rel="noreferrer">{provider || "原文"} <ExternalLink /></a>}
                          {paper.pdf_url && <a href={paper.pdf_url} target="_blank" rel="noreferrer"><FileText /> PDF</a>}
                        </div>
                        <PaperAbstract paper={paper} abstract={showZh && zhAbstract ? zhAbstract : paper.abstract} />
                        <div className="dp-line dp-actions">
                          <button type="button" disabled={translating || translatingAll} onClick={() => handleToggleTranslate(paper)}>
                            {translating ? <LoaderCircle className="animate-spin" /> : <Languages />}
                            {translating ? "翻译中…" : showZh ? "查看原文" : "翻译中文"}
                          </button>
                          <button type="button" disabled={!!inLib || savingSourceId === paper.id} onClick={() => handleAddToLibrary(paper)}>
                            {savingSourceId === paper.id ? <LoaderCircle className="animate-spin" /> : inLib ? <Check /> : <Library />}
                            {inLib ? "已在文献库" : "加入文献库"}
                          </button>
                          <button
                            type="button" aria-expanded={wikiOpen}
                            onClick={() => {
                              setWikiPaperId(wikiOpen ? null : paper.id);
                              setWikiTitle(paper.title);
                              setWikiBody(paper.abstract);
                            }}
                          >
                            <BookMarked />
                            {isInWiki(paper) ? "已沉淀 Wiki" : "沉淀到 LLM Wiki"}
                          </button>
                          <button type="button" onClick={() => handleAskPaper(paper)}><Bot /> 就这篇问金乌</button>
                          <button type="button" aria-pressed={isRead} onClick={() => toggleRead(paper)}>
                            <CircleCheck /> {isRead ? "已读" : "标记已读"}
                          </button>
                        </div>
                        {wikiOpen && (
                          <form onSubmit={handleProposeWiki} className="dp-wiki">
                            <label>
                              条目类型
                              <select value={wikiType} onChange={e => setWikiType(e.target.value as WikiEntryType)}>
                                {WIKI_TYPE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                              </select>
                            </label>
                            <label>
                              条目标题
                              <input required value={wikiTitle} onChange={e => setWikiTitle(e.target.value)} />
                            </label>
                            <label>
                              {typeMeta.fieldLabel}
                              <textarea required rows={5} value={wikiBody} onChange={e => setWikiBody(e.target.value)} />
                            </label>
                            <div className="dp-line">
                              <label className="dp-line">
                                <input type="checkbox" checked={alsoAddSource} onChange={e => setAlsoAddSource(e.target.checked)} />
                                同时加入文献库并关联
                              </label>
                              <select
                                aria-label="置信度" value={wikiConfidence}
                                onChange={e => setWikiConfidence(e.target.value as typeof wikiConfidence)}
                              >
                                <option value="medium">置信度：中</option>
                                <option value="high">置信度：高</option>
                                <option value="low">置信度：低</option>
                              </select>
                              <button type="button" className="dp-end" onClick={() => setWikiPaperId(null)}>取消</button>
                              <button type="submit" disabled={submittingWiki} className="dp-link">提交为 LLM Wiki 候选条目</button>
                            </div>
                          </form>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
              <aside className="dp-panel" aria-label="推送管理">
                <div className="dp-line dp-panel-top">
                  <div className="dp-tabs">
                    <button type="button" aria-pressed={!showRecords} onClick={() => openPanel("preferences")}>推送偏好</button>
                    <button type="button" aria-pressed={showRecords} onClick={() => openPanel("records")}>推送记录</button>
                  </div>
                  <button type="button" className="dp-end" aria-label="关闭推送管理" onClick={() => openPanel(null)}><X /></button>
                </div>
                <DailyPaperSettings preferences={preferences} disabled={disabled} onSave={handlePreferences} />
                {showRecords && (
                  <DailyPaperRecords
                    records={records}
                    issues={issues}
                    recordId={recordId}
                    disabled={disabled}
                    onSelect={id => openPanel("records", id)}
                    onRetry={id => handlePreferences(undefined, true, id)}
                    onIssue={id => { selectIssue(id); openPanel("auto"); }}
                  />
                )}
              </aside>
            </div>
          )}
        </>
      )}
    </main>
  );
}

function PaperAbstract({ paper, abstract }: { paper: DailyPaper; abstract: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="dp-abstract">
      <p className={expanded ? "" : "line-clamp-3"}>{abstract}</p>
      {expanded && (
        <div className="dp-secondary">
          {paper.authors.length > 4 && <p>作者：{paper.authors.join(", ")}</p>}
          {paper.categories.length > 0 && <p>分类：{paper.categories.join(" · ")}</p>}
          <p>标识：{paper.source_id}</p>
        </div>
      )}
      <button type="button" className="dp-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "收起详情" : "展开详情"}
      </button>
    </div>
  );
}
