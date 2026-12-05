import assert from "node:assert/strict";
import test from "node:test";

import {
  computeGitGraphLayout,
  laneColor,
  parseUnifiedDiff,
} from "../src/lib/gitGraph.js";

test("computes single-lane linear commit layout", () => {
  const commits = [
    { sha: "c3", parents: ["c2"] },
    { sha: "c2", parents: ["c1"] },
    { sha: "c1", parents: [] },
  ];
  const { rows, maxLane } = computeGitGraphLayout(commits);
  assert.equal(maxLane, 0);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => r.lane),
    [0, 0, 0]
  );
  assert.equal(rows[0].edges.length, 1);
  assert.equal(rows[0].edges[0].toLane, 0);
  assert.equal(rows[2].edges.length, 0);
});

test("computes multi-branch merge and convergence layout", () => {
  const commits = [
    { sha: "m1", parents: ["a2", "b1"] },
    { sha: "a2", parents: ["a1"] },
    { sha: "b1", parents: ["a1"] },
    { sha: "a1", parents: [] },
  ];
  const { rows, maxLane } = computeGitGraphLayout(commits);
  assert.equal(maxLane, 1);
  // Merge commit on lane 0 branches to lane 0 (first parent) and lane 1 (second parent)
  assert.equal(rows[0].lane, 0);
  assert.equal(rows[0].edges.length, 2);
  assert.equal(rows[0].edges[0].toLane, 0);
  assert.equal(rows[0].edges[0].isMerge, false);
  assert.equal(rows[0].edges[1].toLane, 1);
  assert.equal(rows[0].edges[1].isMerge, true);
  // b1 lives on lane 1 and connects back to lane 0 (a1)
  assert.equal(rows[2].lane, 1);
  assert.equal(rows[2].edges.length, 1);
  assert.equal(rows[2].edges[0].fromLane, 1);
  assert.equal(rows[2].edges[0].toLane, 0);
  // a1 terminates cleanly on lane 0
  assert.equal(rows[3].lane, 0);
  assert.equal(rows[3].edges.length, 0);
});

test("handles empty commits and wraps lane colors deterministically", () => {
  assert.deepEqual(computeGitGraphLayout([]), { rows: [], maxLane: 0 });
  assert.equal(laneColor(0), laneColor(8));
  assert.equal(laneColor(-3), laneColor(0));
});

test("parses unified diff into per-file sections with line kinds", () => {
  const raw = [
    "diff --git a/deliverables/report.md b/deliverables/report.md",
    "index 1111111..2222222 100644",
    "--- a/deliverables/report.md",
    "+++ b/deliverables/report.md",
    "@@ -1,2 +1,3 @@",
    " # Title",
    "-old line",
    "+new line",
    "+extra line",
    "diff --git a/work/plot.png b/work/plot.png",
    "Binary files a/work/plot.png and b/work/plot.png differ",
  ].join("\n");

  const sections = parseUnifiedDiff(raw);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].path, "deliverables/report.md");
  assert.deepEqual(
    sections[0].lines.map((l) => l.kind),
    ["hunk", "context", "del", "add", "add"]
  );
  assert.equal(sections[1].path, "work/plot.png");
  assert.equal(sections[1].lines[0].kind, "meta");
});
