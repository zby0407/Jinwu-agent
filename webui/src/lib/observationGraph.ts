// Client- and server-shared types, visual helpers, and force-simulation math
// for Jinwu's 3-layer observation graph (Bot / Project / Global).

export type MemoryScope = "bot" | "project" | "global";
export type MemoryType = "semantic" | "procedural" | "episodic";
export type MemoryStatus = "active" | "invalidated";
export type MemoryKind =
  | "observation"
  | "hindsight_rule"
  | "deduction"
  | "induction";

export interface ObsSource {
  type?: string;
  agent?: string;
  session_id?: string;
}

export interface ObsNode {
  /** Composite key `${scope}:${scope_id}:${id}` so identical IDs across
   *  projects or bots never collide in the graph or inspector. */
  key: string;
  id: string;
  path: string;
  summary: string;
  memory_type: string;
  scope: string;
  scope_id: string;
  project_id: string;
  project_name?: string;
  bot_id: string;
  kind: string;
  status: string;
  pinned: boolean;
  confidence: number;
  confirmation_count: number;
  decay_k?: number;
  created_at: string;
  updated_at?: string;
  valid_at?: string;
  invalid_at?: string;
  expired_at?: string;
  superseded_by?: string;
  injected_count: number;
  hit_count: number;
  source_bot_id?: string;
  source?: ObsSource;
  degree: number;
}

export interface ObsEdge {
  /** Composite node key (`ObsNode.key`) of the source observation. */
  source: string;
  /** Composite node key (`ObsNode.key`) of the target observation. */
  target: string;
  /** Raw observation ID (`O-...`) of source/target for diagnostics & linking. */
  source_id?: string;
  target_id?: string;
  relation: string;
  reason?: string;
  linked_at?: string;
}

export interface ObsProjectSummary {
  project_id: string;
  slug?: string;
  display_name: string;
  is_jinwu_project: boolean;
  observation_count: number;
}

export interface ObsLayerStats {
  total: number;
  active: number;
  invalidated: number;
  pinned: number;
  by_scope: {
    bot: { active: number; invalidated: number };
    project: { active: number; invalidated: number };
    global: { active: number; invalidated: number };
  };
  by_type: {
    semantic: number;
    procedural: number;
    episodic: number;
  };
  hindsight_rules: {
    active: number;
    invalidated: number;
  };
}

export interface ObsGraphData {
  nodes: ObsNode[];
  edges: ObsEdge[];
  projects?: ObsProjectSummary[];
  bots?: string[];
  stats?: ObsLayerStats;
}

export interface NodePos {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export function obsCompositeKey(
  scope: string,
  scopeId: string,
  id: string
): string {
  return `${scope || "global"}:${scopeId || ""}:${id}`;
}

function stableJitter(id: string, axis: number): number {
  let hash = 2166136261 ^ axis;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 0xffffffff - 0.5) * 4;
}

export function initPositions(
  nodes: ObsNode[],
  w: number,
  h: number
): NodePos[] {
  const count = Math.max(nodes.length, 1);
  // Larger initial radius for many nodes so repulsion can spread them cleanly.
  const r = Math.min(w, h) * Math.max(0.28, 0.12 * Math.sqrt(count));
  return nodes.map((n, i) => {
    const nodeKey = n.key || n.id;
    const angle = (i / count) * 2 * Math.PI;
    // Tiny deterministic jitter so perfectly-overlapping nodes diverge without
    // making the graph jump to a different layout on every open.
    return {
      id: nodeKey,
      x: w / 2 + r * Math.cos(angle) + stableJitter(nodeKey, 0),
      y: h / 2 + r * Math.sin(angle) + stableJitter(nodeKey, 1),
      vx: 0,
      vy: 0,
    };
  });
}

/** One physics tick. Returns updated positions and total kinetic energy. */
export function tickSimulation(
  positions: NodePos[],
  edges: ObsEdge[],
  w: number,
  h: number
): { positions: NodePos[]; energy: number } {
  const REPULSION = 6000;
  const SPRING_K = 0.04;
  const IDEAL_LENGTH = 180;
  const GRAVITY = 0.02;
  const DAMPING = 0.78;
  const MAX_SPEED = 12;
  const cx = w / 2;
  const cy = h / 2;

  const fx = new Float64Array(positions.length);
  const fy = new Float64Array(positions.length);
  const posIdx = new Map(positions.map((p, i) => [p.id, i]));

  // O(n²) charge repulsion — fine for the expected <200 nodes.
  for (let i = 0; i < positions.length; i++) {
    for (let j = i + 1; j < positions.length; j++) {
      const dx = positions[i].x - positions[j].x;
      const dy = positions[i].y - positions[j].y;
      const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
      const f = REPULSION / (dist * dist);
      const ux = dx / dist;
      const uy = dy / dist;
      fx[i] += f * ux;
      fy[i] += f * uy;
      fx[j] -= f * ux;
      fy[j] -= f * uy;
    }
  }

  // Spring attraction on edges.
  for (const edge of edges) {
    const si = posIdx.get(edge.source);
    const ti = posIdx.get(edge.target);
    if (si == null || ti == null) continue;
    const dx = positions[ti].x - positions[si].x;
    const dy = positions[ti].y - positions[si].y;
    const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
    const f = SPRING_K * (dist - IDEAL_LENGTH);
    const ux = dx / dist;
    const uy = dy / dist;
    fx[si] += f * ux;
    fy[si] += f * uy;
    fx[ti] -= f * ux;
    fy[ti] -= f * uy;
  }

  // Gravity towards centre.
  for (let i = 0; i < positions.length; i++) {
    fx[i] += GRAVITY * (cx - positions[i].x);
    fy[i] += GRAVITY * (cy - positions[i].y);
  }

  // Integrate, clamping per-tick speed so nodes glide instead of darting.
  let energy = 0;
  const next: NodePos[] = positions.map((p, i) => {
    let vx = (p.vx + fx[i]) * DAMPING;
    let vy = (p.vy + fy[i]) * DAMPING;
    const speed = Math.sqrt(vx * vx + vy * vy);
    if (speed > MAX_SPEED) {
      vx = (vx / speed) * MAX_SPEED;
      vy = (vy / speed) * MAX_SPEED;
    }
    energy += vx * vx + vy * vy;
    return { id: p.id, x: p.x + vx, y: p.y + vy, vx, vy };
  });

  return { positions: next, energy };
}

// ---------------------------------------------------------------------------
// Visual helpers
// ---------------------------------------------------------------------------

export function relationColor(relation: string): string {
  switch (relation) {
    case "complements":
      return "#10b981"; // emerald
    case "contradicts":
      return "#f43f5e"; // rose
    case "supersedes":
      return "#f59e0b"; // amber
    default:
      return "#94a3b8"; // slate
  }
}

export function nodeRadius(degree: number): number {
  return Math.max(9, Math.min(22, 9 + degree * 2.5));
}

export function normalizeMemoryType(memory_type: string): MemoryType {
  if (memory_type === "procedural") return "procedural";
  if (memory_type === "episodic") return "episodic";
  return "semantic";
}

export function nodeColor(memory_type: string): string {
  switch (normalizeMemoryType(memory_type)) {
    case "procedural":
      return "#0ea5e9"; // sky
    case "episodic":
      return "#f97316"; // orange
    case "semantic":
    default:
      return "#6366f1"; // indigo
  }
}

export function memoryTypeLabel(memory_type: string): string {
  switch (normalizeMemoryType(memory_type)) {
    case "procedural":
      return "过程记忆";
    case "episodic":
      return "情景记忆";
    case "semantic":
    default:
      return "语义记忆";
  }
}

export function normalizeScope(scope: string): MemoryScope {
  if (scope === "bot") return "bot";
  if (scope === "project") return "project";
  return "global";
}

export function scopeLabel(scope: string): string {
  switch (normalizeScope(scope)) {
    case "bot":
      return "Bot";
    case "project":
      return "项目";
    case "global":
    default:
      return "全局";
  }
}

export function scopeColor(scope: string): string {
  switch (normalizeScope(scope)) {
    case "bot":
      return "#8b5cf6"; // violet
    case "project":
      return "#10b981"; // emerald
    case "global":
    default:
      return "#3b82f6"; // blue
  }
}

export function kindLabel(kind: string): string {
  switch (kind) {
    case "hindsight_rule":
      return "经验规则";
    case "deduction":
      return "推演结论";
    case "induction":
      return "跨记忆归纳";
    case "observation":
    default:
      return "观察";
  }
}

export function relationLabel(relation: string): string {
  switch (relation) {
    case "complements":
      return "补充";
    case "contradicts":
      return "矛盾";
    case "supersedes":
      return "取代";
    default:
      return relation;
  }
}

export function historyEventLabel(event: string): string {
  switch (event.toUpperCase()) {
    case "ADD":
      return "新增";
    case "UPDATE":
      return "更新";
    case "REINFORCE":
      return "强化";
    case "SUPERSEDE":
      return "取代";
    case "INVALIDATE":
      return "失效";
    case "CONSOLIDATE_INVALIDATE":
      return "整理失效";
    case "RESTORE":
      return "恢复";
    case "PIN":
      return "置顶";
    case "UNPIN":
      return "取消置顶";
    case "HINDSIGHT_PRUNE":
      return "规则裁剪";
    case "PROMOTE":
      return "跨层提升";
    case "PROFILE_UPDATE":
      return "档案更新";
    case "DELETE":
      return "删除";
    default:
      return event;
  }
}

export function historyEventColor(event: string): string {
  switch (event.toUpperCase()) {
    case "ADD":
      return "#10b981"; // emerald
    case "UPDATE":
    case "PROFILE_UPDATE":
      return "#3b82f6"; // blue
    case "REINFORCE":
      return "#06b6d4"; // cyan
    case "SUPERSEDE":
      return "#f59e0b"; // amber
    case "INVALIDATE":
    case "CONSOLIDATE_INVALIDATE":
    case "DELETE":
      return "#f43f5e"; // rose
    case "RESTORE":
      return "#22c55e"; // green
    case "HINDSIGHT_PRUNE":
      return "#ec4899"; // pink
    case "PROMOTE":
    case "PIN":
    case "UNPIN":
      return "#8b5cf6"; // violet
    default:
      return "#64748b"; // slate
  }
}
