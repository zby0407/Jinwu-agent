"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Compass,
  FileText,
  FolderOpen,
  Lightbulb,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  User,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import type { ObsGraphData, ObsNode } from "@/lib/observationGraph";
import { relativeTime } from "@/app/components/tasks/TaskElements";

type MemoryEntry = {
  path: string;
  size: number;
  mtime: number;
  editable: boolean;
};

const CORE_META: Record<string, { label: string; description: string; kind: "user" | "taste" | "soul" }> = {
  "profile/USER_PROFILE.md": { label: "用户档案", description: "研究背景与长期上下文", kind: "user" },
  "profile/RESEARCH_TASTE.md": { label: "研究偏好", description: "方法论与表达偏好", kind: "taste" },
  "profile/SOUL.md": { label: "金乌人格", description: "核心价值观与行为准则", kind: "soul" },
};

function labelForPath(path: string): { label: string; description: string; kind: "user" | "taste" | "soul" | "project" | "file" } {
  if (CORE_META[path]) return CORE_META[path];
  if (path.startsWith("profile/projects/") && path.endsWith(".md")) {
    const segments = path.split("/");
    const name = segments.length >= 4 ? segments[2] : path.replace(/^profile\/projects\//, "");
    return { label: name, description: "项目档案", kind: "project" };
  }
  const base = path.split("/").at(-1) ?? path;
  return { label: base.replace(/\.md$/i, ""), description: path, kind: "file" };
}

function EntryIcon({ kind }: { kind: "user" | "taste" | "soul" | "project" | "file" }) {
  switch (kind) {
    case "user":
      return <User size={14} aria-hidden="true" />;
    case "taste":
      return <Compass size={14} aria-hidden="true" />;
    case "soul":
      return <Sparkles size={14} aria-hidden="true" />;
    case "project":
      return <FolderOpen size={14} aria-hidden="true" />;
    default:
      return <FileText size={14} aria-hidden="true" />;
  }
}

export function BotMemoryTab() {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [observations, setObservations] = useState<ObsNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedLabel, setSelectedLabel] = useState<string>("");
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileReqRef = useRef(0);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [listRes, obsRes] = await Promise.all([
        fetch("/api/memory", { cache: "no-store" }),
        fetch("/api/memory/observations?scope=global", { cache: "no-store" }).catch(() => null),
      ]);
      if (listRes.ok) {
        const data = (await listRes.json().catch(() => null)) as { entries?: MemoryEntry[] } | null;
        setEntries(Array.isArray(data?.entries) ? data.entries : []);
      } else {
        const data = (await listRes.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "无法加载记忆列表");
      }
      if (obsRes && obsRes.ok) {
        const obs = (await obsRes.json().catch(() => null)) as ObsGraphData | null;
        const nodes = Array.isArray(obs?.nodes) ? [...obs.nodes] : [];
        nodes.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        setObservations(nodes);
      } else {
        setObservations([]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载记忆失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openFile = useCallback(async (path: string, label: string) => {
    const reqId = ++fileReqRef.current;
    setSelectedPath(path);
    setSelectedLabel(label);
    setEditing(false);
    setFileError("");
    setFileLoading(true);
    try {
      const res = await fetch(`/api/memory?path=${encodeURIComponent(path)}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { content?: string; error?: string };
      if (reqId !== fileReqRef.current) return;
      if (!res.ok) throw new Error(data.error || "读取记忆失败");
      setContent(data.content ?? "");
      setDraft(data.content ?? "");
    } catch (cause) {
      if (reqId !== fileReqRef.current) return;
      setContent("");
      setDraft("");
      setFileError(cause instanceof Error ? cause.message : "读取记忆失败");
    } finally {
      if (reqId === fileReqRef.current) setFileLoading(false);
    }
  }, []);

  const saveFile = useCallback(async () => {
    if (!selectedPath) return;
    setSaving(true);
    setFileError("");
    try {
      const res = await fetch("/api/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedPath, content: draft }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "保存失败");
      setContent(draft);
      setEditing(false);
    } catch (cause) {
      setFileError(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }, [draft, selectedPath]);

  const profileEntries = useMemo(() => {
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    const corePaths = Object.keys(CORE_META);
    const ordered: Array<{ path: string; exists: boolean; mtime?: number }> = [];
    for (const path of corePaths) {
      const existing = byPath.get(path);
      if (existing) ordered.push({ path, exists: true, mtime: existing.mtime });
    }
    for (const entry of entries) {
      if (corePaths.includes(entry.path)) continue;
      if (entry.path.startsWith("observations/")) continue;
      if (!entry.path.endsWith(".md")) continue;
      ordered.push({ path: entry.path, exists: true, mtime: entry.mtime });
    }
    return ordered;
  }, [entries]);

  if (selectedPath) {
    const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
    return (
      <div className="bot-memory-reader">
        <div className="bot-memory-reader-bar">
          <button
            type="button"
            className="bot-text-button"
            onClick={() => { setSelectedPath(null); setEditing(false); }}
          >
            ← 记忆
          </button>
          <span className="bot-memory-reader-title" title={selectedPath}>{selectedLabel}</span>
          <div className="bot-memory-reader-actions">
            {editing ? (
              <>
                <button
                  type="button"
                  className="bot-text-button"
                  disabled={saving}
                  onClick={() => { setEditing(false); setDraft(content); }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="bot-resume"
                  disabled={saving || draft === content}
                  onClick={() => { void saveFile(); }}
                >
                  {saving ? "保存中…" : "保存"}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="bot-text-button"
                disabled={fileLoading}
                onClick={() => setEditing(true)}
              >
                <Pencil size={12} aria-hidden="true" />
                <span>编辑</span>
              </button>
            )}
          </div>
        </div>
        {fileError && <div className="bot-error" role="alert">{fileError}</div>}
        <div className="bot-memory-reader-body">
          {fileLoading ? (
            <p className="bot-rail-loading" role="status">
              <Loader2 size={14} className="bot-spin" />
              正在读取记忆…
            </p>
          ) : editing ? (
            <textarea
              aria-label={`编辑 ${selectedLabel}`}
              className="bot-memory-editor"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
            />
          ) : body ? (
            <div className="bot-memory-markdown">
              <MarkdownContent content={body} />
            </div>
          ) : (
            <p className="bot-memory-empty-note">该记忆文件暂无正文内容。</p>
          )}
        </div>
      </div>
    );
  }

  if (loading && profileEntries.length === 0 && observations.length === 0) {
    return (
      <p className="bot-rail-loading" role="status">
        <Loader2 size={14} className="bot-spin" />
        正在读取记忆…
      </p>
    );
  }

  if (error) {
    return (
      <div className="bot-error bot-rail-error" role="alert">
        {error}
        <button type="button" onClick={() => { void loadAll(); }}>重新加载</button>
      </div>
    );
  }

  if (profileEntries.length === 0 && observations.length === 0) {
    return (
      <div className="bot-rail-calm-empty" data-testid="bot-memory-empty">
        <span className="bot-rail-calm-icon" data-tone="muted">
          <Lightbulb size={20} aria-hidden="true" />
        </span>
        <h3>还没有沉淀下来的记忆</h3>
        <p>在对话中持续协作后，金乌会自动记录你的研究偏好与关键经验。</p>
      </div>
    );
  }

  return (
    <div className="bot-memory-list" data-testid="bot-memory-tab">
      {profileEntries.length > 0 && (
        <section className="bot-rail-section" aria-label="档案记忆">
          <div className="bot-rail-section-head">
            <h2>档案记忆</h2>
            <span className="bot-rail-section-count">{profileEntries.length}</span>
            <button
              type="button"
              className="bot-rail-inline-icon"
              onClick={() => { void loadAll(); }}
              disabled={loading}
              aria-label="刷新记忆"
              title="刷新"
            >
              <RefreshCw size={12} className={loading ? "bot-spin" : undefined} aria-hidden="true" />
            </button>
          </div>
          <div className="bot-rail-list">
            {profileEntries.map((entry) => {
              const meta = labelForPath(entry.path);
              return (
                <button
                  key={entry.path}
                  type="button"
                  className="bot-memory-card"
                  onClick={() => { void openFile(entry.path, meta.label); }}
                >
                  <span className="bot-memory-card-icon">
                    <EntryIcon kind={meta.kind} />
                  </span>
                  <span className="bot-memory-card-main">
                    <span className="bot-memory-card-title">{meta.label}</span>
                    <span className="bot-memory-card-desc">{meta.description}</span>
                  </span>
                  <ChevronRight size={13} className="bot-rail-chevron" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </section>
      )}
      {observations.length > 0 && (
        <section className="bot-rail-section" aria-label="近期观察">
          <div className="bot-rail-section-head">
            <h2>近期观察</h2>
            <span className="bot-rail-section-count">{observations.length}</span>
          </div>
          <div className="bot-rail-list">
            {observations.slice(0, 15).map((node) => (
              <button
                key={node.key || node.id}
                type="button"
                className="bot-memory-obs"
                disabled={!node.path}
                onClick={() => {
                  if (node.path) void openFile(node.path, node.summary.slice(0, 24) || "观察记录");
                }}
              >
                <span className="bot-memory-obs-summary">{node.summary || node.id}</span>
                <span className="bot-memory-obs-meta">
                  {node.memory_type && <span className="bot-rail-status-pill">{node.memory_type}</span>}
                  {node.scope && <span className="bot-memory-obs-scope">{node.scope}</span>}
                  <span className="bot-rail-meta-spacer" aria-hidden="true" />
                  {node.created_at && <time dateTime={node.created_at}>{relativeTime(node.created_at)}</time>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
