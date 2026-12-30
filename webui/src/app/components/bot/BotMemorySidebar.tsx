"use client";

import { BotMemoryTab } from "./BotMemoryTab";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Sparkles,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import type { BotInfo } from "@/lib/bot";
import {
  BOT_ID,
  BOT_MEMORY_PATH,
  BOT_MEMORY_STARTER_TEMPLATE,
  BOT_SOUL_PATH,
  BOT_SOUL_STARTER_TEMPLATE,
  computeBotMemorySummary,
  formatMuseDate,
  resolveBotDisplayName,
  sortBotObservations,
  type BotMemoryListingEntry,
} from "@/lib/botMemory";
import {
  historyEventColor,
  historyEventLabel,
  kindLabel,
  memoryTypeLabel,
  nodeColor,
  type ObsGraphData,
  type ObsNode,
} from "@/lib/observationGraph";

interface BotHistoryEvent {
  id: string;
  memory_id: string;
  scope: string;
  scope_id: string;
  event: string;
  old_content: string;
  new_content: string;
  reason: string;
  actor: string;
  created_at: string;
}

type SidebarView = "overview" | "soul" | "memory";
type MemorySubTab = "profile" | "observations" | "history";

function MuseHeartIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="currentColor"
      className="bot-muse-heart"
      aria-hidden="true"
    >
      <path d="M12 20.6c-.3 0-.6-.1-.85-.32C6.1 15.86 3 12.92 3 9.2 3 6.26 5.32 4 8.22 4c1.63 0 3.19.77 3.78 2.02C12.59 4.77 14.15 4 15.78 4 18.68 4 21 6.26 21 9.2c0 3.72-3.1 6.66-8.15 11.08-.25.22-.55.32-.85.32Z" />
    </svg>
  );
}

function MuseGrainOverlay() {
  const filterId = useId();
  return (
    <svg
      className="bot-muse-grain"
      aria-hidden="true"
      focusable="false"
    >
      <filter id={filterId}>
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.82"
          numOctaves="3"
          stitchTiles="stitch"
        />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter={`url(#${filterId})`} />
    </svg>
  );
}

function stripFrontMatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

function formatStamp(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return iso;
  }
}

// ---------------------------------------------------------------------------
// Reusable in-sidebar Markdown editor for SOUL.md & BOT_MEMORY.md
// ---------------------------------------------------------------------------

function MarkdownProfileEditor({
  path,
  label,
  starterTemplate,
  onSaved,
}: {
  path: string;
  label: string;
  starterTemplate: string;
  onSaved: () => void;
}) {
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [notCreated, setNotCreated] = useState(false);
  const [preview, setPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const reqId = ++reqRef.current;
    setLoading(true);
    setError(null);
    setSavedFlag(false);
    fetch(`/api/memory?path=${encodeURIComponent(path)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          content?: string;
          error?: string;
          code?: string;
        };
        if (res.status === 404 || data.code === "NOT_FOUND") {
          return { missing: true as const };
        }
        if (!res.ok) {
          throw new Error(data.error || "加载档案失败。");
        }
        return { missing: false as const, content: data.content ?? "" };
      })
      .then((res) => {
        if (reqRef.current !== reqId) return;
        if (res.missing) {
          setNotCreated(true);
          setContent("");
          setDraft(starterTemplate);
        } else {
          setNotCreated(false);
          setContent(res.content);
          setDraft(res.content);
        }
      })
      .catch((err: unknown) => {
        if (reqRef.current !== reqId) return;
        setError(err instanceof Error ? err.message : "加载档案失败。");
      })
      .finally(() => {
        if (reqRef.current === reqId) setLoading(false);
      });

    return () => {
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    };
  }, [path, starterTemplate]);

  const isDirty = notCreated ? draft.trim().length > 0 : draft !== content;

  const handleSave = async () => {
    if (saving || !isDirty) return;
    setSaving(true);
    setError(null);
    setSavedFlag(false);
    try {
      const res = await fetch("/api/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content: draft }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "保存失败。");
      setContent(draft);
      setNotCreated(false);
      setSavedFlag(true);
      onSaved();
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => setSavedFlag(false), 2600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bot-muse-loading" role="status">
        <Loader2 size={14} className="bot-spin" aria-hidden="true" />
        <span>正在读取{label}…</span>
      </div>
    );
  }

  return (
    <div className="bot-muse-editor-wrap">
      <div className="bot-muse-editor-toolbar">
        <span className="bot-muse-editor-path" title={path}>
          {path}
        </span>
        <div className="bot-muse-editor-actions">
          <button
            type="button"
            className="bot-muse-mini-btn"
            onClick={() => setPreview((v) => !v)}
            aria-pressed={preview}
            title={preview ? "切换到编辑" : "预览 Markdown"}
          >
            {preview ? (
              <>
                <Pencil size={12} aria-hidden="true" />
                <span>编辑</span>
              </>
            ) : (
              <>
                <Eye size={12} aria-hidden="true" />
                <span>预览</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="bot-muse-save-btn"
            disabled={saving || !isDirty}
            onClick={() => void handleSave()}
          >
            {saving ? (
              <>
                <Loader2 size={12} className="bot-spin" aria-hidden="true" />
                <span>保存中</span>
              </>
            ) : savedFlag ? (
              <>
                <Check size={12} aria-hidden="true" />
                <span>已保存</span>
              </>
            ) : notCreated ? (
              <span>创建并保存</span>
            ) : (
              <span>保存</span>
            )}
          </button>
        </div>
      </div>

      {notCreated && (
        <p className="bot-muse-hint">
          该文件尚未创建，已为你预填默认模板，点击「创建并保存」即可落盘生效。
        </p>
      )}
      {isDirty && !notCreated && (
        <p className="bot-muse-dirty-note" role="status">
          有尚未保存的更改
        </p>
      )}
      {error && (
        <p className="bot-muse-inline-error" role="alert">
          {error}
        </p>
      )}

      {preview ? (
        <div className="bot-muse-preview">
          <MarkdownContent
            content={stripFrontMatter(draft) || "*暂无内容*"}
            className="text-xs leading-relaxed"
          />
        </div>
      ) : (
        <textarea
          aria-label={`编辑${label}`}
          className="bot-muse-textarea"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (savedFlag) setSavedFlag(false);
          }}
          spellCheck={false}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bot Observations List (Layer 1 observations & hindsight_rules)
// ---------------------------------------------------------------------------

function BotObservationsList({
  nodes,
  loading,
  error,
  onMutated,
}: {
  nodes: ObsNode[];
  loading: boolean;
  error: string | null;
  onMutated: () => void;
}) {
  const [showInvalidated, setShowInvalidated] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const sorted = useMemo(() => sortBotObservations(nodes), [nodes]);
  const invalidatedCount = useMemo(
    () => sorted.filter((n) => n.status === "invalidated").length,
    [sorted]
  );
  const visible = useMemo(
    () =>
      showInvalidated
        ? sorted
        : sorted.filter((n) => n.status !== "invalidated"),
    [sorted, showInvalidated]
  );

  const runAction = async (
    node: ObsNode,
    action: "pin" | "unpin" | "invalidate" | "restore"
  ) => {
    const key = node.key || node.id;
    setBusyKey(`${key}:${action}`);
    setActionError(null);
    try {
      const res = await fetch("/api/memory/observations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: node.path, action }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || "更新观察状态失败。");
      onMutated();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "更新观察状态失败。"
      );
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && nodes.length === 0) {
    return (
      <div className="bot-muse-loading" role="status">
        <Loader2 size={14} className="bot-spin" aria-hidden="true" />
        <span>正在读取 Bot 观察…</span>
      </div>
    );
  }

  return (
    <div className="bot-muse-obs-wrap">
      <div className="bot-muse-obs-bar">
        <span className="bot-muse-obs-count">
          活跃 {sorted.length - invalidatedCount} 条
        </span>
        {invalidatedCount > 0 && (
          <button
            type="button"
            className="bot-muse-mini-btn"
            aria-pressed={showInvalidated}
            onClick={() => setShowInvalidated((v) => !v)}
          >
            {showInvalidated ? (
              <Eye size={12} aria-hidden="true" />
            ) : (
              <EyeOff size={12} aria-hidden="true" />
            )}
            <span>已失效 ({invalidatedCount})</span>
          </button>
        )}
      </div>

      {(error || actionError) && (
        <p className="bot-muse-inline-error" role="alert">
          {actionError || error}
        </p>
      )}

      {visible.length === 0 ? (
        <p className="bot-muse-empty">
          还没有沉淀 Bot 观察记录。金乌 bot 会在对话与任务交付后自动提取并更新这里。
        </p>
      ) : (
        <div className="bot-muse-obs-list">
          {visible.map((node) => {
            const key = node.key || node.id;
            const isInvalid = node.status === "invalidated";
            const isRule = node.kind === "hindsight_rule";
            const confPct = Math.round((node.confidence ?? 0.7) * 100);
            const busy = busyKey !== null && busyKey.startsWith(`${key}:`);

            return (
              <article
                key={key}
                className="bot-muse-obs-card"
                data-invalid={isInvalid ? "true" : undefined}
              >
                <div className="bot-muse-obs-badges">
                  <span
                    className="bot-muse-badge"
                    style={{ background: nodeColor(node.memory_type) }}
                  >
                    {memoryTypeLabel(node.memory_type).replace("记忆", "")}
                  </span>
                  {isRule && (
                    <span className="bot-muse-badge bot-muse-badge-rule">
                      <Sparkles size={10} aria-hidden="true" />
                      {kindLabel(node.kind)}
                    </span>
                  )}
                  {node.pinned && (
                    <span className="bot-muse-badge bot-muse-badge-pin">
                      <Pin size={10} aria-hidden="true" />
                      置顶
                    </span>
                  )}
                  {isInvalid && (
                    <span className="bot-muse-badge bot-muse-badge-invalid">
                      已失效
                    </span>
                  )}
                  <span className="bot-muse-obs-conf">
                    {confPct}%
                    {node.confirmation_count > 0
                      ? ` · ×${node.confirmation_count}`
                      : ""}
                  </span>
                </div>

                <p className="bot-muse-obs-summary">{node.summary}</p>

                <div className="bot-muse-obs-footer">
                  <span className="bot-muse-obs-date">
                    {formatMuseDate(node.updated_at || node.created_at)}
                  </span>
                  <div className="bot-muse-obs-actions">
                    <button
                      type="button"
                      className="bot-muse-icon-action"
                      disabled={busy}
                      onClick={() =>
                        void runAction(node, node.pinned ? "unpin" : "pin")
                      }
                      aria-label={node.pinned ? "取消置顶" : "置顶记忆"}
                      title={node.pinned ? "取消置顶" : "置顶记忆"}
                    >
                      {node.pinned ? (
                        <PinOff size={12} aria-hidden="true" />
                      ) : (
                        <Pin size={12} aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="bot-muse-icon-action"
                      data-danger={!isInvalid ? "true" : undefined}
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          node,
                          isInvalid ? "restore" : "invalidate"
                        )
                      }
                      aria-label={isInvalid ? "恢复生效" : "设为失效"}
                      title={isInvalid ? "恢复生效" : "设为失效"}
                    >
                      {isInvalid ? (
                        <RotateCcw size={12} aria-hidden="true" />
                      ) : (
                        <Archive size={12} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bot Audit History (read-only from /api/memory/history?scope=bot)
// ---------------------------------------------------------------------------

function BotAuditHistory({
  events,
  loading,
  error,
}: {
  events: BotHistoryEvent[];
  loading: boolean;
  error: string | null;
}) {
  if (loading && events.length === 0) {
    return (
      <div className="bot-muse-loading" role="status">
        <Loader2 size={14} className="bot-spin" aria-hidden="true" />
        <span>正在读取审计记录…</span>
      </div>
    );
  }
  if (error) {
    return (
      <p className="bot-muse-inline-error" role="alert">
        {error}
      </p>
    );
  }
  if (events.length === 0) {
    return (
      <p className="bot-muse-empty">
        暂无 Bot 记忆审计事件。后续自动提取、强化、取代或更新都会记录在此。
      </p>
    );
  }

  return (
    <div className="bot-muse-history-list">
      {events.map((ev) => (
        <div key={ev.id} className="bot-muse-history-row">
          <div className="bot-muse-history-head">
            <span
              className="bot-muse-badge"
              style={{ background: historyEventColor(ev.event) }}
            >
              {historyEventLabel(ev.event)}
            </span>
            {ev.actor && (
              <span className="bot-muse-history-actor">{ev.actor}</span>
            )}
            <time className="bot-muse-history-time" dateTime={ev.created_at}>
              {formatStamp(ev.created_at)}
            </time>
          </div>
          <p className="bot-muse-history-text">
            {ev.reason || ev.new_content || ev.old_content || ev.memory_id}
          </p>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Muse-inspired Bot Memory Sidebar
// ---------------------------------------------------------------------------

export function BotMemorySidebar({
  botInfo,
  onOpenFullMemory,
}: {
  botInfo?: BotInfo | null;
  onOpenFullMemory?: () => void;
}) {
  const [view, setView] = useState<SidebarView>("overview");
  const [memorySubTab, setMemorySubTab] = useState<MemorySubTab>("profile");
  const [quickEditOpen, setQuickEditOpen] = useState(false);
  const [quickEditTarget, setQuickEditTarget] = useState<"soul" | "bot">("bot");

  const [entries, setEntries] = useState<BotMemoryListingEntry[]>([]);
  const [obsData, setObsData] = useState<ObsGraphData | null>(null);
  const [obsLoading, setObsLoading] = useState(false);
  const [obsError, setObsError] = useState<string | null>(null);

  const [historyEvents, setHistoryEvents] = useState<BotHistoryEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadMetadata = useCallback(async () => {
    setObsLoading(true);
    setObsError(null);
    try {
      const [listRes, obsRes] = await Promise.all([
        fetch("/api/memory", { cache: "no-store" }),
        fetch(
          `/api/memory/observations?scope=bot&bot_id=${encodeURIComponent(
            BOT_ID
          )}&include_invalidated=true`,
          { cache: "no-store" }
        ),
      ]);
      if (listRes.ok) {
        const listJson = (await listRes.json().catch(() => ({}))) as {
          entries?: BotMemoryListingEntry[];
        };
        setEntries(Array.isArray(listJson.entries) ? listJson.entries : []);
      }
      if (obsRes.ok) {
        const obsJson = (await obsRes.json().catch(() => ({}))) as ObsGraphData;
        setObsData(obsJson);
      } else {
        const errJson = (await obsRes.json().catch(() => ({}))) as {
          error?: string;
        };
        setObsError(errJson.error || "加载观察记录失败。");
      }
    } catch (err) {
      setObsError(err instanceof Error ? err.message : "加载记忆失败。");
    } finally {
      setObsLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch("/api/memory/history?scope=bot&limit=50", {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as {
        events?: BotHistoryEvent[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "加载审计记录失败。");
      setHistoryEvents(Array.isArray(json.events) ? json.events : []);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "加载审计记录失败。"
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    if (view === "memory" && memorySubTab === "history") {
      void loadHistory();
    }
  }, [view, memorySubTab, loadHistory]);

  const summary = useMemo(
    () => computeBotMemorySummary(entries, obsData),
    [entries, obsData]
  );
  const botDisplayName = useMemo(
    () => resolveBotDisplayName(botInfo),
    [botInfo]
  );
  const botNodes = useMemo(
    () => (obsData?.nodes ?? []).filter((n) => n.scope === "bot"),
    [obsData]
  );

  // ---- Sub-view: 人设 (SOUL.md) ----
  if (view === "soul") {
    return (
      <div className="bot-muse-detail" data-testid="bot-memory-soul-view">
        <div className="bot-muse-detail-head">
          <button
            type="button"
            className="bot-muse-back"
            onClick={() => setView("overview")}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="bot-muse-detail-title">人设</span>
          <span className="bot-muse-detail-date">{summary.soulDate}</span>
        </div>
        <MarkdownProfileEditor
          path={BOT_SOUL_PATH}
          label="人设 (SOUL.md)"
          starterTemplate={BOT_SOUL_STARTER_TEMPLATE}
          onSaved={() => void loadMetadata()}
        />
      </div>
    );
  }

  // ---- Sub-view: 记忆 (Layer 1 Bot Memory + Observations + Audit History) ----
  if (view === "memory") {
    return (
      <div className="bot-muse-detail" data-testid="bot-memory-detail-view">
        <div className="bot-muse-detail-head">
          <button
            type="button"
            className="bot-muse-back"
            onClick={() => setView("overview")}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>返回</span>
          </button>
          <span className="bot-muse-detail-title">Bot 记忆</span>
          {onOpenFullMemory ? (
            <button
              type="button"
              className="bot-muse-mini-btn"
              onClick={onOpenFullMemory}
              title="打开完整三层记忆中心"
            >
              <span>全部</span>
              <ExternalLink size={11} aria-hidden="true" />
            </button>
          ) : (
            <span className="bot-muse-detail-date">
              {summary.botMemoryDate}
            </span>
          )}
        </div>

        {/* Compact Bot Layer Stats */}
        <div className="bot-muse-stats-strip" aria-label="Bot 记忆统计">
          <div className="bot-muse-stat">
            <strong>{summary.activeObsCount}</strong>
            <span>活跃观察</span>
          </div>
          <div className="bot-muse-stat">
            <strong>{summary.hindsightRuleCount}</strong>
            <span>经验规则</span>
          </div>
          <div className="bot-muse-stat">
            <strong>{summary.pinnedCount}</strong>
            <span>已置顶</span>
          </div>
        </div>

        {/* Sub-tabs: 核心档案 / Bot 观察 / 审计 */}
        <div
          className="bot-muse-subtabs"
          role="tablist"
          aria-label="Bot 记忆详情"
        >
          <button
            type="button"
            role="tab"
            aria-selected={memorySubTab === "profile"}
            onClick={() => setMemorySubTab("profile")}
          >
            核心记忆
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={memorySubTab === "observations"}
            onClick={() => setMemorySubTab("observations")}
          >
            观察 ({summary.activeObsCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={memorySubTab === "history"}
            onClick={() => setMemorySubTab("history")}
          >
            审计
          </button>
        </div>

        {memorySubTab === "profile" && (
          <MarkdownProfileEditor
            path={BOT_MEMORY_PATH}
            label="Bot 记忆 (BOT_MEMORY.md)"
            starterTemplate={BOT_MEMORY_STARTER_TEMPLATE}
            onSaved={() => void loadMetadata()}
          />
        )}

        {memorySubTab === "observations" && (
          <BotObservationsList
            nodes={botNodes}
            loading={obsLoading}
            error={obsError}
            onMutated={() => {
              void loadMetadata();
              if (historyEvents.length > 0) void loadHistory();
            }}
          />
        )}

        {memorySubTab === "history" && (
          <BotAuditHistory
            events={historyEvents}
            loading={historyLoading}
            error={historyError}
          />
        )}
      </div>
    );
  }

  // ---- Overview: Muse Hero Identity Card + 2-Column Textured Gradient Cards ----
  return (
    <div className="bot-muse-overview" data-testid="bot-memory-overview">
      {/* Bot Identity Hero Card */}
      <section className="bot-muse-hero" aria-label="Bot 身份卡片">
        <div className="bot-muse-hero-head">
          <h2 className="bot-muse-hero-name">{botDisplayName}</h2>
          {onOpenFullMemory && (
            <button
              type="button"
              className="bot-muse-hero-link"
              onClick={onOpenFullMemory}
              title="打开完整三层记忆中心"
              aria-label="打开完整三层记忆中心"
            >
              <ExternalLink size={13} aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          className="bot-muse-edit-pill"
          data-testid="bot-memory-edit-btn"
          aria-expanded={quickEditOpen}
          onClick={() => setQuickEditOpen((v) => !v)}
        >
          <Pencil size={14} aria-hidden="true" />
          <span>{quickEditOpen ? "收起编辑" : "编辑"}</span>
        </button>

        {quickEditOpen && (
          <div className="bot-muse-quick-edit">
            <div className="bot-muse-subtabs" role="tablist" aria-label="快捷编辑">
              <button
                type="button"
                role="tab"
                aria-selected={quickEditTarget === "bot"}
                onClick={() => setQuickEditTarget("bot")}
              >
                Bot 记忆
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={quickEditTarget === "soul"}
                onClick={() => setQuickEditTarget("soul")}
              >
                人设 (SOUL)
              </button>
            </div>
            {quickEditTarget === "bot" ? (
              <MarkdownProfileEditor
                path={BOT_MEMORY_PATH}
                label="Bot 记忆"
                starterTemplate={BOT_MEMORY_STARTER_TEMPLATE}
                onSaved={() => void loadMetadata()}
              />
            ) : (
              <MarkdownProfileEditor
                path={BOT_SOUL_PATH}
                label="人设"
                starterTemplate={BOT_SOUL_STARTER_TEMPLATE}
                onSaved={() => void loadMetadata()}
              />
            )}
          </div>
        )}
      </section>

      {/* 2-Column Muse Tactile Mesh-Gradient Cards */}
      <div className="bot-muse-cards">
        <button
          type="button"
          className="bot-muse-card bot-muse-card-persona"
          data-testid="bot-memory-card-soul"
          onClick={() => setView("soul")}
          aria-label={`打开人设（更新于 ${summary.soulDate}）`}
        >
          <MuseGrainOverlay />
          <span className="bot-muse-card-top">
            <span className="bot-muse-card-title">人设</span>
            <span className="bot-muse-card-sub">请谨慎访问</span>
          </span>
          <span className="bot-muse-card-bottom">
            <span className="bot-muse-card-date">{summary.soulDate}</span>
            <MuseHeartIcon />
          </span>
        </button>

        <button
          type="button"
          className="bot-muse-card bot-muse-card-memory"
          data-testid="bot-memory-card-memory"
          onClick={() => {
            setMemorySubTab("profile");
            setView("memory");
          }}
          aria-label={`打开记忆（更新于 ${summary.botMemoryDate}，共 ${summary.activeObsCount} 条观察）`}
        >
          <MuseGrainOverlay />
          <span className="bot-muse-card-top">
            <span className="bot-muse-card-title">记忆</span>
            <span className="bot-muse-card-sub">请谨慎访问</span>
          </span>
          <span className="bot-muse-card-bottom">
            <span className="bot-muse-card-date">{summary.botMemoryDate}</span>
            <MuseHeartIcon />
          </span>
        </button>
      </div>
      <BotMemoryTab />
    </div>
  );
}
