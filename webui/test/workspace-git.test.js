import assert from "node:assert/strict";
import test from "node:test";

import {
  parseGitLog,
  parseGitStatusPorcelain,
} from "../src/lib/server/workspaceGit.js";

test("parses compact porcelain branch and dirty state", () => {
  assert.deepEqual(
    parseGitStatusPorcelain(
      "## main...origin/main [ahead 1]\n M work/analysis.py\n?? deliverables/report.md\n"
    ),
    { branch: "main", changedFiles: 2, clean: false }
  );
  assert.deepEqual(parseGitStatusPorcelain("## main\n"), {
    branch: "main",
    changedFiles: 0,
    clean: true,
  });
});

test("parses checkpoint log rows", () => {
  assert.deepEqual(
    parseGitLog("abc1234\t2 minutes ago\tCheckpoint after turn turn-1 (completed)\n"),
    [
      {
        hash: "abc1234",
        relativeTime: "2 minutes ago",
        subject: "Checkpoint after turn turn-1 (completed)",
      },
    ]
  );
});
