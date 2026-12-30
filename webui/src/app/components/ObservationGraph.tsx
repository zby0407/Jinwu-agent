"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  initPositions,
  kindLabel,
  memoryTypeLabel,
  nodeColor,
  nodeRadius,
  normalizeMemoryType,
  normalizeScope,
  relationColor,
  relationLabel,
  scopeColor,
  scopeLabel,
  tickSimulation,
  type NodePos,
  type ObsEdge,
  type ObsGraphData,
  type ObsNode,
} from "@/lib/observationGraph";
import {
  Archive,
  Eye,
  EyeOff,
  LoaderCircle as Loader2,
  Maximize as Maximize2,
  Pin,
  PinOff,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Force simulation hook
// ---------------------------------------------------------------------------

const MAX_TICKS = 600;
const ENERGY_THRESHOLD = 0.3;
const GRAPH_BUTTON_CLASS =
  "rounded border border-border bg-background p-1.5 text-muted-foreground shadow-sm transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const ALL_RELATIONS = ["complements", "contradicts", "supersedes"] as const;
type RelationType = (typeof ALL_RELATIONS)[number];

const ALL_MEMORY_TYPES = [
  ["semantic", "语义记忆"],
  ["procedural", "过程记忆"],
  ["episodic", "情景记忆"],
] as const;

type ScopeFilter = "all" | "bot" | "project" | "global";

function stripFrontMatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

function useForceSimulation(
  nodes: ObsNode[],
  edges: ObsEdge[],
  w: number,
  h: number
) {
  const [positions, setPositions] = useState<NodePos[]>([]);
  const posRef = useRef<NodePos[]>([]);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef(0);
  const wRef = useRef(w);
  const hRef = useRef(h);

  useEffect(() => {
    wRef.current = w;
    hRef.current = h;
  }, [w, h]);

  // Re-initialise only when the graph data changes — NOT on resize, so opening
  // or dragging the detail panel never restarts the layout.
  useEffect(() => {
    if (nodes.length === 0 || wRef.current === 0 || hRef.current === 0) {
      setPositions([]);
      posRef.current = [];
      return;
    }
    const init = initPositions(nodes, wRef.current, hRef.current);
    posRef.current = init;
    setPositions(init);
    tickRef.current = 0;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    let frame = 0;
    const animate = () => {
      const { positions: next, energy } = tickSimulation(
        posRef.current,
        edges,
        wRef.current,
        hRef.current
      );
      posRef.current = next;
      tickRef.current++;
      frame++;

      if (frame % 2 === 0) {
        setPositions([...next]);
      }

      if (tickRef.current < MAX_TICKS && energy > ENERGY_THRESHOLD) {
        rafRef.current = requestAnimationFrame(animate);
      } else {
        setPositions([...posRef.current]);
      }
    };

    rafRef.current = requestAnimationFrame(animate);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [nodes, edges]);

  return positions;
}

// ---------------------------------------------------------------------------
// Detail panel (Inspector drawer with DeepMem observability & controls)
// ---------------------------------------------------------------------------

interface DetailPanelProps {
  node: ObsNode;
  edges: ObsEdge[];
  nodeMap: Map<string, ObsNode>;
  allNodesById: Map<string, ObsNode>;
  onClose: () => void;
  onNavigate: (keyOrId: string) => void;
  onMutated?: () => void;
}

function NodeDetailPanel({
  node,
  edges,
  nodeMap,
  allNodesById,
  onClose,
  onNavigate,
  onMutated,
}: DetailPanelProps) {
  const [content, setContent] = useState<string | null>(null);
  const [loadingContent, setLoadingContent] = useState(true);
  const [contentError, setContentError] = useState<string | null>(null);
  const [mutating, setMutating] = useState<string | null>(null);
  const [mutateError, setMutateError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingContent(true);
    setContent(null);
    setContentError(null);
    setMutateError(null);
    fetch(`/api/memory?path=${encodeURIComponent(node.path)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          content?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "加载观察记录失败。");
        }
        setContent(data.content ?? null);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setContent(null);
        setContentError(
          error instanceof Error ? error.message : "加载观察记录失败。"
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingContent(false);
      });

    return () => controller.abort();
  }, [node.path, node.updated_at]);

  const runAction = async (action: "pin" | "unpin" | "invalidate" | "restore") => {
    setMutating(action);
    setMutateError(null);
    try {
      const res = await fetch("/api/memory/observations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: node.path, action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "更新观察记录失败。");
      }
      onMutated?.();
    } catch (e) {
      setMutateError(e instanceof Error ? e.message : "更新观察记录失败。");
    } finally {
      setMutating(null);
    }
  };

  const nodeKey = node.key || node.id;
  const relatedEdges = (() => {
    const seen = new Set<string>();
    return edges.filter((e) => {
      if (e.source !== nodeKey && e.target !== nodeKey) return false;
      const otherKey = e.source === nodeKey ? e.target : e.source;
      const key = `${otherKey}::${e.relation}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })();
  const displayContent = content ? stripFrontMatter(content) : "";

  const formatDate = (iso?: string) => {
    if (!iso) return "—";
    try {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      return date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const isInvalidated = node.status === "invalidated";
  const hitRatePct =
    node.injected_count > 0
      ? Math.round((node.hit_count / node.injected_count) * 100)
      : null;
  const supersededTarget = node.superseded_by
    ? allNodesById.get(node.superseded_by)
    : undefined;

  return (
    <div className="flex h-full flex-col overflow-hidden border-l border-border bg-background shadow-xl md:shadow-none">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
              style={{ background: scopeColor(node.scope) }}
            >
              {scopeLabel(node.scope)}
              {node.scope === "project" && (node.project_name || node.project_id)
                ? ` · ${node.project_name || node.project_id}`
                : node.scope === "bot" && node.bot_id
                ? ` · ${node.bot_id}`
                : ""}
            </span>
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
              style={{ background: nodeColor(node.memory_type) }}
            >
              {memoryTypeLabel(node.memory_type)}
            </span>
            {node.kind && node.kind !== "observation" && (
              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                <Sparkles className="size-2.5" aria-hidden="true" />
                {kindLabel(node.kind)}
              </span>
            )}
            {node.pinned && (
              <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-400">
                <Pin className="size-2.5" aria-hidden="true" />
                已置顶
              </span>
            )}
            {isInvalidated && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                已失效
              </span>
            )}
          </div>
          <h3 className="mt-1.5 line-clamp-3 text-sm font-semibold leading-snug text-foreground">
            {node.summary}
          </h3>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            {node.id}
            {node.created_at ? ` · ${formatDate(node.created_at)}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="mt-0.5 inline-flex size-8 flex-shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="关闭观察详情"
          title="关闭观察详情"
        >
          <X
            className="h-4 w-4"
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Lifecycle Controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-4 py-2">
        <Button
          variant="outline"
          size="sm"
          className="h-7 px-2.5 text-xs"
          disabled={mutating !== null}
          onClick={() => void runAction(node.pinned ? "unpin" : "pin")}
        >
          {mutating === "pin" || mutating === "unpin" ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : node.pinned ? (
            <PinOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Pin className="size-3.5" aria-hidden="true" />
          )}
          {node.pinned ? "取消置顶" : "置顶记忆"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "h-7 px-2.5 text-xs",
            isInvalidated
              ? "text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
              : "text-rose-600 hover:text-rose-700 dark:text-rose-400"
          )}
          disabled={mutating !== null}
          onClick={() =>
            void runAction(isInvalidated ? "restore" : "invalidate")
          }
        >
          {mutating === "invalidate" || mutating === "restore" ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : isInvalidated ? (
            <RotateCcw className="size-3.5" aria-hidden="true" />
          ) : (
            <Archive className="size-3.5" aria-hidden="true" />
          )}
          {isInvalidated ? "恢复生效" : "设为失效"}
        </Button>
        {mutateError && (
          <p
            role="alert"
            className="w-full text-[11px] text-destructive"
          >
            {mutateError}
          </p>
        )}
      </div>

      <div
        className="flex-1 overflow-y-auto"
        aria-live={loadingContent ? "polite" : "off"}
      >
        {/* DeepMem Observability Metrics */}
        <div className="border-b border-border px-4 py-3">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-md border border-border bg-[var(--color-surface)] px-2.5 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                置信度 / 确认次数
              </span>
              <span className="font-medium tabular-nums text-foreground">
                {Math.round((node.confidence ?? 0.7) * 100)}% ·{" "}
                {node.confirmation_count ?? 0} 次确认
              </span>
            </div>
            <div className="rounded-md border border-border bg-[var(--color-surface)] px-2.5 py-1.5">
              <span className="block text-[10px] text-muted-foreground">
                注入 / 命中
              </span>
              <span className="font-medium tabular-nums text-foreground">
                {node.injected_count ?? 0} / {node.hit_count ?? 0}
                {hitRatePct !== null ? ` (${hitRatePct}%)` : ""}
              </span>
            </div>
          </div>

          <dl className="mt-2.5 space-y-1 text-[11px]">
            {node.valid_at && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">生效时间</dt>
                <dd className="tabular-nums text-foreground">
                  {formatDate(node.valid_at)}
                </dd>
              </div>
            )}
            {node.invalid_at && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">失效时间</dt>
                <dd className="tabular-nums text-rose-600 dark:text-rose-400">
                  {formatDate(node.invalid_at)}
                </dd>
              </div>
            )}
            {node.superseded_by && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">被取代于</dt>
                <dd>
                  {supersededTarget ? (
                    <button
                      type="button"
                      onClick={() => onNavigate(supersededTarget.key)}
                      className="font-mono text-[var(--brand)] hover:underline"
                    >
                      {node.superseded_by}
                    </button>
                  ) : (
                    <span className="font-mono text-foreground">
                      {node.superseded_by}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {node.source?.agent && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">来源</dt>
                <dd className="truncate text-foreground">
                  {node.source.agent}
                  {node.source.type ? ` (${node.source.type})` : ""}
                </dd>
              </div>
            )}
          </dl>
        </div>

        {/* Relations */}
        {relatedEdges.length > 0 && (
          <div className="border-b border-border px-4 py-3">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              关系
            </p>
            <ul className="space-y-1.5">
              {relatedEdges.map((e, idx) => {
                const otherKey = e.source === nodeKey ? e.target : e.source;
                const other = nodeMap.get(otherKey);
                return (
                  <li
                    key={idx}
                    className="flex items-start gap-2"
                  >
                    <span
                      className="mt-0.5 flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                      style={{ background: relationColor(e.relation) }}
                    >
                      {relationLabel(e.relation)}
                    </span>
                    {other ? (
                      <button
                        type="button"
                        onClick={() => onNavigate(otherKey)}
                        className="min-w-0 rounded-sm text-left text-xs text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {other.summary}
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {e.target_id || otherKey}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Content */}
        <div className="px-4 py-3">
          {loadingContent ? (
            <p className="text-xs text-muted-foreground">加载中…</p>
          ) : contentError ? (
            <p
              role="alert"
              className="text-xs text-destructive"
            >
              {contentError}
            </p>
          ) : displayContent ? (
            <MarkdownContent
              content={displayContent}
              className="text-xs leading-relaxed [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-sm [&_p]:mb-3"
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              此观察记录没有正文内容。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// SVG graph
// ---------------------------------------------------------------------------

interface GraphCanvasProps {
  nodes: ObsNode[];
  edges: ObsEdge[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  w: number;
  h: number;
}

function GraphCanvas({
  nodes,
  edges,
  selectedKey,
  onSelect,
  w,
  h,
}: GraphCanvasProps) {
  const physicsEdges = useMemo(() => {
    const seen = new Set<string>();
    return edges.filter((e) => {
      const key = [e.source, e.target].sort().join("::");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [edges]);

  const positions = useForceSimulation(nodes, physicsEdges, w, h);

  // Zoom / pan state.
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const [scale, setScale] = useState(1);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    tx: number;
    ty: number;
  } | null>(null);

  const [activeFilters, setActiveFilters] = useState<Set<string>>(
    new Set(ALL_RELATIONS)
  );
  const [activeTypes, setActiveTypes] = useState<Set<string>>(
    new Set(["semantic", "procedural", "episodic"])
  );

  const posMap = useMemo(
    () => new Map(positions.map((p) => [p.id, p])),
    [positions]
  );
  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.key || n.id, n])),
    [nodes]
  );

  const viewRef = useRef({ tx, ty, scale });
  viewRef.current = { tx, ty, scale };

  const zoomAt = useCallback((px: number, py: number, factor: number) => {
    const { tx, ty, scale } = viewRef.current;
    const newScale = Math.max(0.2, Math.min(5, scale * factor));
    const k = newScale / scale;
    setScale(newScale);
    setTx(px - k * (px - tx));
    setTy(py - k * (py - ty));
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      zoomAt(
        e.clientX - rect.left,
        e.clientY - rect.top,
        e.deltaY < 0 ? 1.1 : 0.9
      );
    },
    [zoomAt]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (
        e.target === e.currentTarget ||
        (e.target as Element).tagName === "svg"
      ) {
        dragRef.current = { startX: e.clientX, startY: e.clientY, tx, ty };
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
      }
    },
    [tx, ty]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!dragRef.current) return;
      setTx(dragRef.current.tx + e.clientX - dragRef.current.startX);
      setTy(dragRef.current.ty + e.clientY - dragRef.current.startY);
    },
    []
  );

  const handlePointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const resetView = () => {
    setTx(0);
    setTy(0);
    setScale(1);
  };

  const toggleFilter = (rel: string) => {
    setActiveFilters((prev) => {
      const next = new Set(prev);
      if (next.has(rel)) {
        if (next.size === 1) return prev;
        next.delete(rel);
      } else {
        next.add(rel);
      }
      return next;
    });
  };

  const toggleType = (type: string) => {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        if (next.size === 1) return prev;
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  if (w === 0 || h === 0) return null;

  const visibleNodeKeys = new Set(
    nodes
      .filter((n) => activeTypes.has(normalizeMemoryType(n.memory_type)))
      .map((n) => n.key || n.id)
  );

  const visibleEdges = edges.filter(
    (e) =>
      visibleNodeKeys.has(e.source) &&
      visibleNodeKeys.has(e.target) &&
      (activeFilters.has(e.relation) ||
        !ALL_RELATIONS.includes(e.relation as RelationType))
  );

  const relations = ["complements", "contradicts", "supersedes", "default"];

  return (
    <>
      {/* Zoom toolbar */}
      <div className="absolute left-3 top-3 z-10 flex gap-1">
        <button
          type="button"
          onClick={() => zoomAt(w / 2, h / 2, 1.25)}
          className={GRAPH_BUTTON_CLASS}
          aria-label="放大记忆图谱"
          title="放大"
        >
          <ZoomIn
            className="h-3.5 w-3.5"
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          onClick={() => zoomAt(w / 2, h / 2, 0.8)}
          className={GRAPH_BUTTON_CLASS}
          aria-label="缩小记忆图谱"
          title="缩小"
        >
          <ZoomOut
            className="h-3.5 w-3.5"
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          onClick={resetView}
          className={GRAPH_BUTTON_CLASS}
          aria-label="重置记忆图谱视图"
          title="重置视图"
        >
          <Maximize2
            className="h-3.5 w-3.5"
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Legend: Relations + 3 Cognitive Types + Badges */}
      <div className="absolute right-3 top-3 z-10 flex max-w-[calc(100%-1.5rem)] select-none flex-col gap-1 rounded border border-border bg-background/90 px-2.5 py-2 text-[11px] shadow-sm backdrop-blur-sm">
        {(["complements", "contradicts", "supersedes"] as const).map((r) => {
          const active = activeFilters.has(r);
          return (
            <button
              key={r}
              type="button"
              onClick={() => toggleFilter(r)}
              aria-pressed={active}
              title={`${active ? "隐藏" : "显示"}${relationLabel(r)}关系`}
              className={`flex items-center gap-1.5 text-left transition-opacity ${
                active ? "opacity-100" : "opacity-35"
              }`}
            >
              <span
                className="inline-block h-2 w-6 flex-shrink-0 rounded-sm"
                style={{ background: relationColor(r) }}
              />
              <span className="text-muted-foreground">{relationLabel(r)}</span>
            </button>
          );
        })}
        <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-1">
          {ALL_MEMORY_TYPES.map(([type, label]) => {
            const active = activeTypes.has(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleType(type)}
                aria-pressed={active}
                title={`${active ? "隐藏" : "显示"}${label}节点`}
                className={`flex items-center gap-1.5 text-left transition-opacity ${
                  active ? "opacity-100" : "opacity-35"
                }`}
              >
                <span
                  className="inline-block h-3 w-3 flex-shrink-0 rounded-full"
                  style={{ background: nodeColor(type) }}
                />
                <span className="text-muted-foreground">{label}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-1 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-amber-500 bg-transparent" />
            <span>经验规则</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-violet-500 bg-violet-500/30" />
            <span>已置顶</span>
          </div>
        </div>
      </div>

      <svg
        ref={svgRef}
        width={w}
        height={h}
        className="absolute inset-0 cursor-grab active:cursor-grabbing"
        style={{ userSelect: "none" }}
        role="img"
        aria-label="观察关系图"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onClick={(e) => {
          if (
            e.target === e.currentTarget ||
            (e.target as Element).tagName === "svg"
          ) {
            onSelect(null);
          }
        }}
      >
        <defs>
          {relations.map((rel) => (
            <marker
              key={rel}
              id={`arrow-${rel}`}
              viewBox="0 0 10 10"
              markerWidth="7"
              markerHeight="7"
              refX="10"
              refY="5"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path
                d="M0,1.5 L10,5 L0,8.5 z"
                fill={relationColor(rel)}
              />
            </marker>
          ))}
        </defs>

        <g transform={`translate(${tx},${ty}) scale(${scale})`}>
          {/* Edges */}
          {visibleEdges.map((edge, idx) => {
            const s = posMap.get(edge.source);
            const t = posMap.get(edge.target);
            if (!s || !t) return null;
            const sNode = nodeMap.get(edge.source);
            const tNode = nodeMap.get(edge.target);
            const sr = sNode ? nodeRadius(sNode.degree) : 9;
            const tr = tNode ? nodeRadius(tNode.degree) : 9;

            const dx = t.x - s.x;
            const dy = t.y - s.y;
            const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
            const ux = dx / dist;
            const uy = dy / dist;
            const x1 = s.x + ux * sr;
            const y1 = s.y + uy * sr;
            const x2 = t.x - ux * (tr + 2);
            const y2 = t.y - uy * (tr + 2);

            const rel =
              edge.relation in { complements: 1, contradicts: 1, supersedes: 1 }
                ? edge.relation
                : "default";
            const color = relationColor(edge.relation);
            const gradId = `edge-grad-${idx}`;
            const symmetric = edge.relation === "complements";
            const edgeInvalid =
              sNode?.status === "invalidated" || tNode?.status === "invalidated";

            const lineLen = Math.max(dist - sr - (tr + 2), 1);
            const fadePct = Math.min(45, (7 / lineLen) * 100);

            return (
              <g key={idx} opacity={edgeInvalid ? 0.35 : 1}>
                <linearGradient
                  id={gradId}
                  gradientUnits="userSpaceOnUse"
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                >
                  {symmetric ? (
                    <>
                      <stop offset="0%" stopColor={color} stopOpacity={0} />
                      <stop offset={`${fadePct}%`} stopColor={color} stopOpacity={0.7} />
                      <stop offset={`${100 - fadePct}%`} stopColor={color} stopOpacity={0.7} />
                      <stop offset="100%" stopColor={color} stopOpacity={0} />
                    </>
                  ) : (
                    <>
                      <stop offset="0%" stopColor={color} stopOpacity={0.7} />
                      <stop offset={`${100 - fadePct}%`} stopColor={color} stopOpacity={0.7} />
                      <stop offset="100%" stopColor={color} stopOpacity={0} />
                    </>
                  )}
                </linearGradient>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={`url(#${gradId})`}
                  strokeWidth={1.5}
                  strokeDasharray={
                    edge.relation === "contradicts" || edgeInvalid
                      ? "5,3"
                      : undefined
                  }
                  markerEnd={symmetric ? undefined : `url(#arrow-${rel})`}
                />
              </g>
            );
          })}

          {/* Nodes */}
          {nodes.map((node) => {
            const nodeKey = node.key || node.id;
            const pos = posMap.get(nodeKey);
            if (!pos) return null;
            if (!visibleNodeKeys.has(nodeKey)) return null;
            const r = nodeRadius(node.degree);
            const isSelected = nodeKey === selectedKey;
            const isInvalid = node.status === "invalidated";
            const isRule = node.kind === "hindsight_rule";
            const label =
              node.summary.length > 28
                ? node.summary.slice(0, 26) + "…"
                : node.summary;

            return (
              <g
                key={nodeKey}
                role="button"
                tabIndex={0}
                aria-label={`选择观察记录：${node.summary}`}
                className="outline-none [&:focus-visible]:outline-none [&:focus]:outline-none"
                style={{ cursor: "pointer" }}
                opacity={isInvalid ? 0.42 : 1}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(nodeKey === selectedKey ? null : nodeKey);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(nodeKey === selectedKey ? null : nodeKey);
                  }
                }}
              >
                {/* Selection ring */}
                {isSelected && (
                  <>
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={r + 8}
                      fill="none"
                      style={{ stroke: "var(--brand)" }}
                      strokeWidth={2}
                      opacity={0.3}
                    />
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={r + 5}
                      fill="none"
                      style={{ stroke: "var(--brand)" }}
                      strokeWidth={2.5}
                    />
                  </>
                )}

                {/* Hindsight rule outer ring */}
                {isRule && (
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={r + 3}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth={1.75}
                    strokeDasharray="3,2"
                  />
                )}

                {/* Main node circle */}
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={r}
                  fill={nodeColor(node.memory_type)}
                  stroke={node.pinned ? "#8b5cf6" : "#fff"}
                  strokeWidth={node.pinned ? 2.5 : 1.5}
                  strokeDasharray={isInvalid ? "3,2" : undefined}
                  opacity={0.92}
                />

                {/* Pin badge dot */}
                {node.pinned && (
                  <circle
                    cx={pos.x + r * 0.72}
                    cy={pos.y - r * 0.72}
                    r={3.5}
                    fill="#8b5cf6"
                    stroke="#fff"
                    strokeWidth={1}
                  />
                )}

                <text
                  x={pos.x}
                  y={pos.y + r + 12}
                  textAnchor="middle"
                  fontSize={10}
                  fill="currentColor"
                  className="select-none fill-foreground/70"
                >
                  {label}
                </text>
                <title>
                  {`${scopeLabel(node.scope)} · ${memoryTypeLabel(node.memory_type)}${
                    isRule ? " · 经验规则" : ""
                  }${node.pinned ? " · 已置顶" : ""}${
                    isInvalid ? " · 已失效" : ""
                  }\n${node.summary}`}
                </title>
              </g>
            );
          })}
        </g>
      </svg>
    </>
  );
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

interface ObservationGraphProps {
  data: ObsGraphData | null;
  loading: boolean;
  error: string | null;
  highlightNodeId?: string | null;
  onMutated?: () => void;
}

export function ObservationGraph({
  data,
  loading,
  error,
  highlightNodeId,
  onMutated,
}: ObservationGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [showInvalidated, setShowInvalidated] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [detailWidth, setDetailWidth] = useState(380);
  const resizeRef = useRef<{ startX: number; startW: number } | null>(null);

  const allNodes = useMemo(() => data?.nodes ?? [], [data?.nodes]);
  const allEdges = useMemo(() => data?.edges ?? [], [data?.edges]);

  const allNodesByKey = useMemo(
    () => new Map(allNodes.map((n) => [n.key || n.id, n])),
    [allNodes]
  );
  const allNodesById = useMemo(() => {
    const m = new Map<string, ObsNode>();
    for (const n of allNodes) {
      if (!m.has(n.id) || n.status !== "invalidated") m.set(n.id, n);
    }
    return m;
  }, [allNodes]);

  const resolveKey = useCallback(
    (keyOrId: string): string | null => {
      if (allNodesByKey.has(keyOrId)) return keyOrId;
      const byId = allNodesById.get(keyOrId);
      return byId ? byId.key || byId.id : null;
    },
    [allNodesByKey, allNodesById]
  );

  // When externally highlighted (from HistoryTab or URL), ensure the node is visible.
  useEffect(() => {
    if (!highlightNodeId) return;
    const resolved = resolveKey(highlightNodeId);
    if (!resolved) return;
    const target = allNodesByKey.get(resolved);
    if (target) {
      if (target.status === "invalidated") setShowInvalidated(true);
      if (scopeFilter !== "all" && normalizeScope(target.scope) !== scopeFilter) {
        setScopeFilter("all");
      }
      if (
        projectFilter !== "all" &&
        target.project_id !== projectFilter
      ) {
        setProjectFilter("all");
      }
    }
    setSelectedKey(resolved);
  }, [highlightNodeId, resolveKey, allNodesByKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const onResizeDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      resizeRef.current = { startX: e.clientX, startW: detailWidth };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [detailWidth]
  );

  const onResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const dx = e.clientX - resizeRef.current.startX;
    const max =
      typeof window !== "undefined"
        ? Math.max(640, window.innerWidth * 0.6)
        : 640;
    setDetailWidth(Math.min(max, Math.max(300, resizeRef.current.startW - dx)));
  }, []);

  const onResizeUp = useCallback(() => {
    resizeRef.current = null;
  }, []);

  // Measure container.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setDims({
        w: entry.contentRect.width,
        h: entry.contentRect.height,
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scope counts (respecting active/invalidated toggle)
  const scopeCounts = useMemo(() => {
    const counts = { all: 0, bot: 0, project: 0, global: 0, invalidated: 0 };
    for (const n of allNodes) {
      if (n.status === "invalidated") {
        counts.invalidated += 1;
        if (!showInvalidated) continue;
      }
      counts.all += 1;
      const sc = normalizeScope(n.scope);
      counts[sc] += 1;
    }
    return counts;
  }, [allNodes, showInvalidated]);

  // Filter nodes + edges according to scope, project, and active/invalidated toggle.
  const { filteredNodes, filteredEdges } = useMemo(() => {
    const keptNodes = allNodes.filter((n) => {
      if (!showInvalidated && n.status === "invalidated") return false;
      const sc = normalizeScope(n.scope);
      if (scopeFilter !== "all" && sc !== scopeFilter) return false;
      if (
        (scopeFilter === "project" || scopeFilter === "all") &&
        projectFilter !== "all" &&
        n.project_id !== projectFilter
      ) {
        return false;
      }
      return true;
    });
    const keySet = new Set(keptNodes.map((n) => n.key || n.id));
    const keptEdges = allEdges.filter(
      (e) => keySet.has(e.source) && keySet.has(e.target)
    );
    return { filteredNodes: keptNodes, filteredEdges: keptEdges };
  }, [allNodes, allEdges, showInvalidated, scopeFilter, projectFilter]);

  const projectOptions = useMemo(() => {
    if (data?.projects && data.projects.length > 0) return data.projects;
    const byPid = new Map<string, { project_id: string; display_name: string; observation_count: number; is_jinwu_project: boolean }>();
    for (const n of allNodes) {
      if (normalizeScope(n.scope) !== "project" || !n.project_id) continue;
      const cur = byPid.get(n.project_id);
      if (cur) cur.observation_count += 1;
      else {
        byPid.set(n.project_id, {
          project_id: n.project_id,
          display_name: n.project_name || n.project_id,
          observation_count: 1,
          is_jinwu_project: false,
        });
      }
    }
    return Array.from(byPid.values());
  }, [data?.projects, allNodes]);

  const selectedNode = selectedKey ? allNodesByKey.get(selectedKey) ?? null : null;
  const showDetail = selectedNode !== null;

  const SCOPE_BUTTONS: Array<{ id: ScopeFilter; label: string; count: number }> = [
    { id: "all", label: "全部", count: scopeCounts.all },
    { id: "bot", label: "Bot", count: scopeCounts.bot },
    { id: "project", label: "项目", count: scopeCounts.project },
    { id: "global", label: "全局", count: scopeCounts.global },
  ];

  const handleNavigate = useCallback(
    (keyOrId: string) => {
      const resolved = resolveKey(keyOrId);
      if (!resolved) return;
      const target = allNodesByKey.get(resolved);
      if (target && target.status === "invalidated") setShowInvalidated(true);
      setSelectedKey(resolved);
    },
    [resolveKey, allNodesByKey]
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Layer/Scope Filter */}
          <div
            className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5"
            role="group"
            aria-label="按记忆层级筛选"
          >
            {SCOPE_BUTTONS.map(({ id, label, count }) => (
              <button
                key={id}
                type="button"
                aria-pressed={scopeFilter === id}
                onClick={() => {
                  setScopeFilter(id);
                  if (id !== "project" && id !== "all") {
                    setProjectFilter("all");
                  }
                }}
                className={cn(
                  "rounded px-2 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  scopeFilter === id
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
                <span className="ml-1 text-[10px] opacity-70">{count}</span>
              </button>
            ))}
          </div>

          {/* Project Dropdown */}
          {(scopeFilter === "all" || scopeFilter === "project") &&
            projectOptions.length > 0 && (
              <select
                aria-label="按项目筛选观察"
                value={projectFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setProjectFilter(val);
                  if (val !== "all" && scopeFilter !== "project") {
                    setScopeFilter("project");
                  }
                }}
                className="h-7 max-w-[220px] rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="all">全部项目 ({projectOptions.length})</option>
                {projectOptions.map((p) => (
                  <option key={p.project_id} value={p.project_id}>
                    {p.display_name} ({p.observation_count})
                  </option>
                ))}
              </select>
            )}

          {/* Invalidated Toggle */}
          {scopeCounts.invalidated > 0 && (
            <button
              type="button"
              onClick={() => setShowInvalidated((v) => !v)}
              aria-pressed={showInvalidated}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                showInvalidated
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {showInvalidated ? (
                <Eye className="size-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="size-3.5" aria-hidden="true" />
              )}
              已失效 ({scopeCounts.invalidated})
            </button>
          )}
        </div>

        <span className="text-xs text-muted-foreground">
          {data
            ? `${filteredNodes.length} 个节点 · ${filteredEdges.length} 条关系`
            : loading
            ? "加载中…"
            : ""}
        </span>
      </div>

      {/* Body */}
      <div className="relative flex min-h-0 flex-1">
        {/* Graph area */}
        <div
          ref={containerRef}
          className="relative min-w-0 flex-1 overflow-hidden bg-muted/20"
        >
          {loading && !data && <EmptyState message="正在加载观察记录…" />}
          {!loading && error && <EmptyState message={`错误：${error}`} />}
          {!error && data && filteredNodes.length === 0 && (
            <EmptyState
              message={
                allNodes.length === 0
                  ? "暂无观察记录。"
                  : "当前筛选条件下暂无观察记录。"
              }
            />
          )}
          {!error && data && filteredNodes.length > 0 && dims.w > 0 && (
            <GraphCanvas
              nodes={filteredNodes}
              edges={filteredEdges}
              selectedKey={selectedKey}
              onSelect={setSelectedKey}
              w={dims.w}
              h={dims.h}
            />
          )}
        </div>

        {/* Detail panel */}
        {showDetail && isDesktop && (
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={onResizeDown}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeUp}
            className="hover:bg-[var(--brand)]/40 w-1 flex-shrink-0 cursor-col-resize bg-border transition-colors"
          />
        )}
        {showDetail && (
          <div
            className={
              isDesktop
                ? "flex-shrink-0 overflow-hidden"
                : "absolute inset-0 z-20 overflow-hidden"
            }
            style={isDesktop ? { width: detailWidth } : undefined}
          >
            <NodeDetailPanel
              node={selectedNode!}
              edges={allEdges}
              nodeMap={allNodesByKey}
              allNodesById={allNodesById}
              onClose={() => setSelectedKey(null)}
              onNavigate={handleNavigate}
              onMutated={onMutated}
            />
          </div>
        )}
      </div>
    </div>
  );
}
