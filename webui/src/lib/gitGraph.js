/**
 * Pure DAG lane layout and formatting helpers for the sidebar Git Graph.
 *
 * Kept dependency-free in plain JS (with matching `.d.ts`) so `node --test`
 * can verify multi-branch / merge / fork layouts directly without a bundler.
 */

export const LANE_COLORS = [
  "#0284c7", // sky-600 (matches --brand)
  "#16a34a", // green-600
  "#9333ea", // purple-600
  "#d97706", // amber-600
  "#e11d48", // rose-600
  "#0d9488", // teal-600
  "#4f46e5", // indigo-600
  "#ea580c", // orange-600
];

/**
 * Return a deterministic palette color for a lane index.
 * @param {number} lane
 */
export function laneColor(lane) {
  const safe = Math.max(0, Number.isFinite(lane) ? Math.floor(lane) : 0);
  return LANE_COLORS[safe % LANE_COLORS.length];
}

/**
 * Compute per-row DAG lanes and connector edges for topologically sorted commits
 * (newest first, as emitted by `git log --topo-order`).
 *
 * Each row describes:
 * - `commit`: original commit object
 * - `lane`: 0-based column of this commit node
 * - `color`: stroke/fill color for this commit node
 * - `maxLane`: highest lane index active across the whole graph
 * - `topLines`: lanes passing into this row from the previous row (`{ lane, color }`)
 * - `bottomLines`: lanes continuing straight out of this row (`{ lane, color }`)
 * - `edges`: connectors from this commit (`fromLane`) to each parent lane (`toLane`, `color`, `isMerge`)
 * - `incomingMerges`: duplicate active lanes converging into this commit's `lane` (`{ fromLane, toLane, color }`)
 *
 * @param {Array<{ sha: string, parents?: string[] }>} commits
 */
export function computeGitGraphLayout(commits) {
  if (!Array.isArray(commits) || commits.length === 0) {
    return { rows: [], maxLane: 0 };
  }

  // `activeLanes[i]` holds the commit SHA that lane `i` is currently waiting for,
  // or `null` when the slot is free for reuse.
  /** @type {Array<string | null>} */
  const activeLanes = [];
  /** @type {Array<number>} */
  const laneColorIndex = [];
  let nextColorIndex = 0;

  const allocLane = (sha) => {
    const emptyIdx = activeLanes.indexOf(null);
    const colorIdx = nextColorIndex++;
    if (emptyIdx !== -1) {
      activeLanes[emptyIdx] = sha;
      laneColorIndex[emptyIdx] = colorIdx;
      return emptyIdx;
    }
    activeLanes.push(sha);
    laneColorIndex.push(colorIdx);
    return activeLanes.length - 1;
  };

  const rows = [];
  let maxLane = 0;

  for (const commit of commits) {
    const sha = commit.sha;
    const parents = Array.isArray(commit.parents) ? commit.parents.filter(Boolean) : [];

    // Snapshot lanes arriving from above before mutating for this row.
    const topLines = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i] !== null) {
        topLines.push({ lane: i, color: laneColor(laneColorIndex[i]) });
      }
    }

    // Find all lanes currently pointing to this commit.
    const matchingLanes = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i] === sha) matchingLanes.push(i);
    }

    let lane;
    let colorIdx;
    const incomingMerges = [];

    if (matchingLanes.length === 0) {
      // New branch head not referenced by an earlier commit in the slice.
      lane = allocLane(sha);
      colorIdx = laneColorIndex[lane];
    } else {
      lane = matchingLanes[0];
      colorIdx = laneColorIndex[lane];
      // Collapse any duplicate lanes waiting on the same commit (branch convergence).
      for (let k = 1; k < matchingLanes.length; k += 1) {
        const dupLane = matchingLanes[k];
        incomingMerges.push({
          fromLane: dupLane,
          toLane: lane,
          color: laneColor(laneColorIndex[dupLane]),
        });
        activeLanes[dupLane] = null;
      }
    }

    const nodeColor = laneColor(colorIdx);
    const edges = [];

    if (parents.length === 0) {
      // Root commit terminates this lane.
      activeLanes[lane] = null;
    } else {
      // First parent continues down the same lane unless another lane already tracks it.
      const firstParent = parents[0];
      const existingFirst = activeLanes.findIndex(
        (target, idx) => idx !== lane && target === firstParent
      );
      if (existingFirst !== -1) {
        edges.push({
          fromLane: lane,
          toLane: existingFirst,
          color: nodeColor,
          isMerge: false,
        });
        activeLanes[lane] = null;
      } else {
        activeLanes[lane] = firstParent;
        edges.push({
          fromLane: lane,
          toLane: lane,
          color: nodeColor,
          isMerge: false,
        });
      }

      // Secondary parents (merge commits) branch out to existing or newly allocated lanes.
      for (let p = 1; p < parents.length; p += 1) {
        const parentSha = parents[p];
        let targetLane = activeLanes.indexOf(parentSha);
        let edgeColor;
        if (targetLane === -1) {
          targetLane = allocLane(parentSha);
          edgeColor = laneColor(laneColorIndex[targetLane]);
        } else {
          edgeColor = laneColor(laneColorIndex[targetLane]);
        }
        edges.push({
          fromLane: lane,
          toLane: targetLane,
          color: edgeColor,
          isMerge: true,
        });
      }
    }

    // Trim trailing empty slots to keep width tight.
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
      laneColorIndex.pop();
    }

    const bottomLines = [];
    for (let i = 0; i < activeLanes.length; i += 1) {
      if (activeLanes[i] !== null) {
        bottomLines.push({ lane: i, color: laneColor(laneColorIndex[i]) });
      }
    }

    const rowMax = Math.max(
      lane,
      ...topLines.map((l) => l.lane),
      ...bottomLines.map((l) => l.lane),
      ...edges.map((e) => Math.max(e.fromLane, e.toLane)),
      ...incomingMerges.map((m) => Math.max(m.fromLane, m.toLane))
    );
    if (rowMax > maxLane) maxLane = rowMax;

    rows.push({
      commit,
      lane,
      color: nodeColor,
      topLines,
      bottomLines,
      edges,
      incomingMerges,
    });
  }

  return { rows, maxLane };
}

/**
 * Split a unified git diff string into per-file sections with line classification.
 * @param {string} rawDiff
 */
export function parseUnifiedDiff(rawDiff) {
  if (!rawDiff || typeof rawDiff !== "string") return [];
  const lines = rawDiff.split(/\r?\n/);
  const sections = [];
  let current = null;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      if (current) sections.push(current);
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      current = {
        path: match ? match[2] : line.slice("diff --git ".length),
        lines: [],
      };
      continue;
    }
    if (!current) continue;
    if (
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode") ||
      line.startsWith("old mode") ||
      line.startsWith("new mode") ||
      line.startsWith("similarity index") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ")
    ) {
      continue;
    }
    let kind = "context";
    if (line.startsWith("@@")) kind = "hunk";
    else if (line.startsWith("+")) kind = "add";
    else if (line.startsWith("-")) kind = "del";
    else if (line.startsWith("Binary files ")) kind = "meta";
    current.lines.push({ kind, text: line });
  }
  if (current) sections.push(current);
  return sections;
}
