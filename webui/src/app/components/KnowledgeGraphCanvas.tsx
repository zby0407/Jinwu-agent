"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize as Maximize2, Minimize as Minimize2, RotateCcw, Sparkles, ZoomIn, ZoomOut } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";

export interface UnifiedGraphNode {
  id: string;
  label: string;
  kind: "entry" | "source" | "paper";
  subType: string;
  module?: string;
  status?: string;
  hasAttention?: boolean;
  meta?: string;
}

export interface UnifiedGraphEdge {
  source: string;
  target: string;
  relation: string;
}

interface PositionedNode extends UnifiedGraphNode {
  x: number;
  y: number;
  radius: number;
  degree: number;
}

const NODE_COLORS: Record<string, string> = {
  concept: "#3b82f6",
  mechanism: "#8b5cf6",
  data_source: "#06b6d4",
  experiment_paradigm: "#10b981",
  hypothesis_template: "#f59e0b",
  finding: "#ec4899",
  counterexample: "#ef4444",
  lesson: "#f97316",
  source: "#14b8a6",
  paper: "#eab308",
};

function nodeColor(node: UnifiedGraphNode): string {
  if (node.kind === "paper") return NODE_COLORS.paper;
  if (node.kind === "source") return NODE_COLORS.source;
  return NODE_COLORS[node.subType] ?? "#6366f1";
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function computeLayout(
  nodes: UnifiedGraphNode[],
  edges: UnifiedGraphEdge[],
  width: number,
  height: number
): PositionedNode[] {
  if (nodes.length === 0) return [];
  const cx = width / 2;
  const cy = height / 2;

  const degreeMap = new Map<string, number>();
  for (const edge of edges) {
    degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1);
    degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1);
  }

  // Group entries in inner ring, sources/papers in outer ring
  const entries = nodes.filter((n) => n.kind === "entry");
  const externals = nodes.filter((n) => n.kind !== "entry");

  const pos = new Map<string, { x: number; y: number }>();
  const innerR = Math.min(width, height) * 0.27;
  const outerR = Math.min(width, height) * 0.44;

  entries.forEach((node, idx) => {
    const angle = (idx / Math.max(entries.length, 1)) * Math.PI * 2 - Math.PI / 2;
    const jitter = ((hashSeed(node.id) % 100) / 100 - 0.5) * 44;
    pos.set(node.id, {
      x: cx + Math.cos(angle) * (innerR + jitter),
      y: cy + Math.sin(angle) * (innerR + jitter),
    });
  });

  externals.forEach((node, idx) => {
    const angle = (idx / Math.max(externals.length, 1)) * Math.PI * 2;
    const jitter = ((hashSeed(node.id) % 100) / 100 - 0.5) * 36;
    pos.set(node.id, {
      x: cx + Math.cos(angle) * (outerR + jitter),
      y: cy + Math.sin(angle) * (outerR + jitter),
    });
  });

  // Lightweight deterministic force-directed refinement (40 iterations)
  const arr = nodes.map((n) => {
    const p = pos.get(n.id) ?? { x: cx, y: cy };
    const degree = degreeMap.get(n.id) ?? 0;
    return {
      ...n,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      degree,
      radius:
        n.kind === "entry"
          ? Math.min(20, 10 + Math.sqrt(degree) * 3)
          : Math.min(14, 7 + Math.sqrt(degree) * 2),
    };
  });

  const indexById = new Map(arr.map((n, i) => [n.id, i]));
  const iterations = Math.min(45, Math.max(15, Math.floor(3000 / Math.max(arr.length, 1))));

  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations;
    // Repulsion
    for (let i = 0; i < arr.length; i += 1) {
      for (let j = i + 1; j < arr.length; j += 1) {
        const dx = arr[j].x - arr[i].x;
        const dy = arr[j].y - arr[i].y;
        const distSq = dx * dx + dy * dy + 1;
        const dist = Math.sqrt(distSq);
        if (dist > 260) continue;
        const force = (1900 / distSq) * cooling;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        arr[i].vx -= fx;
        arr[i].vy -= fy;
        arr[j].vx += fx;
        arr[j].vy += fy;
      }
    }

    // Spring attraction along edges
    for (const edge of edges) {
      const si = indexById.get(edge.source);
      const ti = indexById.get(edge.target);
      if (si === undefined || ti === undefined) continue;
      const a = arr[si];
      const b = arr[ti];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const desired = a.kind === b.kind ? 110 : 145;
      const force = (dist - desired) * 0.035 * cooling;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Center gravity
    for (const n of arr) {
      n.vx += (cx - n.x) * 0.012 * cooling;
      n.vy += (cy - n.y) * 0.012 * cooling;
      n.x += Math.max(-24, Math.min(24, n.vx));
      n.y += Math.max(-24, Math.min(24, n.vy));
      n.vx *= 0.65;
      n.vy *= 0.65;
    }
  }

  return arr.map(({ vx: _vx, vy: _vy, ...rest }) => rest);
}

export function KnowledgeGraphCanvas({
  nodes,
  edges,
  selectedId,
  filterKind,
  onFilterKindChange,
  onSelectNode,
  loading,
}: {
  nodes: UnifiedGraphNode[];
  edges: UnifiedGraphEdge[];
  selectedId: string | null;
  filterKind: "all" | "entry" | "paper" | "attention";
  onFilterKindChange: (kind: "all" | "entry" | "paper" | "attention") => void;
  onSelectNode: (node: UnifiedGraphNode) => void;
  loading?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 920, height: 640 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 120 && rect.height > 120) {
        setSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const filteredNodes = useMemo(() => {
    if (filterKind === "all") return nodes;
    if (filterKind === "entry") return nodes.filter((n) => n.kind === "entry");
    if (filterKind === "paper") return nodes.filter((n) => n.kind !== "entry");
    return nodes.filter((n) => n.hasAttention);
  }, [nodes, filterKind]);

  const visibleNodeIds = useMemo(
    () => new Set(filteredNodes.map((n) => n.id)),
    [filteredNodes]
  );

  const filteredEdges = useMemo(
    () =>
      edges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
      ),
    [edges, visibleNodeIds]
  );

  const positioned = useMemo(
    () => computeLayout(filteredNodes, filteredEdges, size.width, size.height),
    [filteredNodes, filteredEdges, size.width, size.height]
  );

  const posById = useMemo(
    () => new Map(positioned.map((n) => [n.id, n])),
    [positioned]
  );

  const focusId = hoveredId ?? selectedId;
  const neighborSet = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>([focusId]);
    for (const edge of filteredEdges) {
      if (edge.source === focusId) set.add(edge.target);
      if (edge.target === focusId) set.add(edge.source);
    }
    return set;
  }, [focusId, filteredEdges]);

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    if ((e.target as HTMLElement).closest("[data-graph-node='true']")) return;
    setDragging(true);
    dragStart.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragging || !dragStart.current) return;
    setPan({
      x: dragStart.current.panX + (e.clientX - dragStart.current.x),
      y: dragStart.current.panY + (e.clientY - dragStart.current.y),
    });
  }

  function handlePointerUp() {
    setDragging(false);
    dragStart.current = null;
  }

  function handleWheel(e: React.WheelEvent<SVGSVGElement>) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((z) => Math.max(0.45, Math.min(2.6, Number((z * factor).toFixed(2)))));
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[radial-gradient(circle_at_center,var(--accent)_0%,transparent_72%)]"
    >
      {/* Top floating filter & stats bar */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border/80 bg-background/90 p-1 shadow-sm backdrop-blur">
          {(
            [
              ["all", `全部 (${nodes.length})`],
              [
                "entry",
                `知识条目 (${nodes.filter((n) => n.kind === "entry").length})`,
              ],
              [
                "paper",
                `论文来源 (${nodes.filter((n) => n.kind !== "entry").length})`,
              ],
              [
                "attention",
                `待进化 (${nodes.filter((n) => n.hasAttention).length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onFilterKindChange(key)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                filterKind === key
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border/80 bg-background/90 p-1 shadow-sm backdrop-blur">
          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            title={showLabels ? "隐藏标签" : "显示标签"}
            className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {showLabels ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.15).toFixed(2))))}
            title="放大"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ZoomIn className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.45, Number((z * 0.85).toFixed(2))))}
            title="缩小"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ZoomOut className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="重置视图"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom floating legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-background/85 px-3 py-1.5 text-[11px] text-muted-foreground backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-[#3b82f6]" />
          知识条目
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#14b8a6]" />
          已入库来源
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#eab308]" />
          每日论文
        </span>
        <span className="flex items-center gap-1.5">
          <Sparkles className="size-3 text-amber-500" />
          点击节点右侧滑出详情
        </span>
      </div>

      {loading && positioned.length === 0 ? (
        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
          正在构建知识图谱…
        </div>
      ) : positioned.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
          <p>当前筛选下暂无图谱节点</p>
          {filterKind !== "all" && (
            <button
              type="button"
              onClick={() => onFilterKindChange("all")}
              className="rounded-md border border-border px-3 py-1 text-xs text-foreground hover:bg-accent"
            >
              查看全部节点
            </button>
          )}
        </div>
      ) : (
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${size.width} ${size.height}`}
          className={cn(
            "h-full w-full select-none",
            dragging ? "cursor-grabbing" : "cursor-grab"
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onWheel={handleWheel}
        >
          <g
            transform={`translate(${pan.x + size.width * (1 - zoom) * 0.5}, ${pan.y + size.height * (1 - zoom) * 0.5}) scale(${zoom})`}
          >
            {/* Edges */}
            {filteredEdges.map((edge, idx) => {
              const s = posById.get(edge.source);
              const t = posById.get(edge.target);
              if (!s || !t) return null;
              const isHighlighted =
                !neighborSet ||
                (neighborSet.has(edge.source) && neighborSet.has(edge.target));
              return (
                <line
                  key={`${edge.source}-${edge.target}-${idx}`}
                  x1={s.x}
                  y1={s.y}
                  x2={t.x}
                  y2={t.y}
                  stroke="currentColor"
                  strokeOpacity={isHighlighted ? 0.38 : 0.08}
                  strokeWidth={isHighlighted && focusId ? 1.6 : 1}
                  strokeDasharray={edge.relation === "distilled_from" ? "4 3" : undefined}
                  className="text-muted-foreground transition-opacity"
                />
              );
            })}

            {/* Nodes */}
            {positioned.map((node) => {
              const isSelected = node.id === selectedId;
              const isHovered = node.id === hoveredId;
              const dimmed = neighborSet !== null && !neighborSet.has(node.id);
              const color = nodeColor(node);
              return (
                <g
                  key={node.id}
                  data-graph-node="true"
                  transform={`translate(${node.x}, ${node.y})`}
                  className="cursor-pointer transition-opacity"
                  opacity={dimmed ? 0.22 : 1}
                  onClick={() => onSelectNode(node)}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  {node.hasAttention && (
                    <circle
                      r={node.radius + 6}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth={1.6}
                      strokeDasharray="3 2"
                    />
                  )}
                  {isSelected && (
                    <circle
                      r={node.radius + 4}
                      fill="none"
                      stroke="var(--brand, #3b82f6)"
                      strokeWidth={2.2}
                    />
                  )}
                  {node.kind === "entry" ? (
                    <circle
                      r={isHovered ? node.radius + 1.5 : node.radius}
                      fill={color}
                      fillOpacity={0.92}
                      stroke="var(--background)"
                      strokeWidth={1.5}
                    />
                  ) : (
                    <rect
                      x={-(node.radius)}
                      y={-(node.radius)}
                      width={node.radius * 2}
                      height={node.radius * 2}
                      rx={3}
                      fill={color}
                      fillOpacity={0.9}
                      stroke="var(--background)"
                      strokeWidth={1.5}
                    />
                  )}

                  {(showLabels || isSelected || isHovered || node.degree >= 2) && (
                    <text
                      y={node.radius + 13}
                      textAnchor="middle"
                      className={cn(
                        "pointer-events-none fill-foreground text-[10.5px]",
                        isSelected || isHovered ? "font-semibold" : "font-normal opacity-80"
                      )}
                    >
                      {node.label.length > 18
                        ? `${node.label.slice(0, 17)}…`
                        : node.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      )}
    </div>
  );
}
