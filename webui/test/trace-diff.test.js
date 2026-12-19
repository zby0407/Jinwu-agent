import assert from "node:assert/strict";
import test from "node:test";
import {
  computeIntralineSegments,
  diffstatBlocks,
  extractFileChanges,
  extractToolCallDiffs,
  parseDiffText,
  splitDisplayPath,
  summarizeDiffFiles,
} from "../src/lib/traceDiff.ts";

test("parseDiffText parses multi-hunk unified diffs with dual line numbers and intraline spans", () => {
  const diff = [
    "diff --git a/jw/bot/swarm.py b/jw/bot/swarm.py",
    "index 1111111..2222222 100644",
    "--- a/jw/bot/swarm.py",
    "+++ b/jw/bot/swarm.py",
    "@@ -10,3 +10,3 @@ def launch():",
    " context line",
    "-    limit = 3",
    "+    limit = 6",
    "@@ -30,2 +30,3 @@ def done():",
    " return True",
    "+# added note",
  ].join("\n");

  const parsed = parseDiffText(diff, "jw/bot/swarm.py");
  assert.equal(parsed.status, "M");
  assert.equal(parsed.additions, 2);
  assert.equal(parsed.deletions, 1);

  const hunk1 = parsed.lines[0];
  assert.equal(hunk1.kind, "hunk");
  assert.equal(hunk1.oldLine, null);
  assert.equal(hunk1.newLine, null);

  assert.deepEqual(
    { kind: parsed.lines[1].kind, oldLine: parsed.lines[1].oldLine, newLine: parsed.lines[1].newLine },
    { kind: "context", oldLine: 10, newLine: 10 }
  );
  assert.deepEqual(
    { kind: parsed.lines[2].kind, oldLine: parsed.lines[2].oldLine, newLine: parsed.lines[2].newLine },
    { kind: "del", oldLine: 11, newLine: null }
  );
  assert.deepEqual(
    { kind: parsed.lines[3].kind, oldLine: parsed.lines[3].oldLine, newLine: parsed.lines[3].newLine },
    { kind: "add", oldLine: null, newLine: 11 }
  );
  // Intraline highlight pinpoints `3` -> `6`.
  assert.deepEqual(parsed.lines[2].segments, [
    { text: "    limit = ", changed: false },
    { text: "3", changed: true },
  ]);
  assert.deepEqual(parsed.lines[3].segments, [
    { text: "    limit = ", changed: false },
    { text: "6", changed: true },
  ]);

  assert.deepEqual(
    { kind: parsed.lines[6].kind, oldLine: parsed.lines[6].oldLine, newLine: parsed.lines[6].newLine },
    { kind: "add", oldLine: null, newLine: 31 }
  );
});

test("computeIntralineSegments skips identical or completely dissimilar lines", () => {
  assert.equal(computeIntralineSegments("same", "same"), null);
  assert.equal(computeIntralineSegments("abcdefgh", "12345678"), null);
  const res = computeIntralineSegments("const count = 1;", "const count = 42;");
  assert.deepEqual(res.oldSegments, [
    { text: "const count = ", changed: false },
    { text: "1", changed: true },
    { text: ";", changed: false },
  ]);
  assert.deepEqual(res.newSegments, [
    { text: "const count = ", changed: false },
    { text: "42", changed: true },
    { text: ";", changed: false },
  ]);
});

test("extractFileChanges handles Codex fileChange add/update/delete/move objects", () => {
  const files = extractFileChanges([
    { path: "src/new.py", kind: { type: "add" }, diff: "print('hi')\nprint('bye')" },
    {
      path: "src/old.py",
      kind: { type: "update", move_path: "src/renamed.py" },
      diff: "@@ -1,1 +1,1 @@\n-foo = 1\n+foo = 2",
    },
    { path: "src/gone.py", kind: "delete", diff: "--- a/src/gone.py\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-dead" },
  ]);

  assert.equal(files.length, 3);
  assert.equal(files[0].status, "A");
  assert.equal(files[0].additions, 2);
  assert.equal(files[0].lines[0].newLine, 1);

  assert.equal(files[1].status, "R");
  assert.equal(files[1].path, "src/renamed.py");
  assert.equal(files[1].additions, 1);
  assert.equal(files[1].deletions, 1);

  assert.equal(files[2].status, "D");
  assert.equal(files[2].deletions, 1);

  assert.deepEqual(summarizeDiffFiles(files), {
    filesChanged: 3,
    additions: 3,
    deletions: 2,
  });
});

test("extractToolCallDiffs handles edit_file, write_file, and multi-file apply_patch", () => {
  const edits = extractToolCallDiffs("edit_file", {
    path: "webui/src/lib/bot.ts",
    old_string: "const timeout = 100;",
    new_string: "const timeout = 250;",
  });
  assert.equal(edits.length, 1);
  assert.equal(edits[0].status, "M");
  assert.equal(edits[0].additions, 1);
  assert.equal(edits[0].deletions, 1);
  assert.ok(edits[0].lines.some((l) => l.segments?.some((s) => s.changed && s.text === "25")));

  const writes = extractToolCallDiffs("write_file", {
    Path: "/tmp/demo.txt",
    Content: "line 1\nline 2",
  });
  assert.equal(writes[0].status, "A");
  assert.equal(writes[0].additions, 2);

  const patched = extractToolCallDiffs("apply_patch", {
    patch: [
      "*** Begin Patch",
      "*** Update File: a.py",
      "@@",
      "-x = 1",
      "+x = 2",
      "*** Add File: b.py",
      "+y = 3",
      "*** End Patch",
    ].join("\n"),
  });
  assert.equal(patched.length, 2);
  assert.equal(patched[0].path, "a.py");
  assert.equal(patched[0].status, "M");
  assert.equal(patched[1].path, "b.py");
  assert.equal(patched[1].status, "A");
});

test("diffstatBlocks and splitDisplayPath behave as expected", () => {
  assert.deepEqual(diffstatBlocks(0, 0), ["neutral", "neutral", "neutral", "neutral", "neutral"]);
  assert.deepEqual(diffstatBlocks(10, 0), ["add", "add", "add", "add", "add"]);
  assert.deepEqual(diffstatBlocks(0, 4), ["del", "del", "del", "del", "del"]);
  assert.deepEqual(diffstatBlocks(99, 1), ["add", "add", "add", "add", "del"]);
  assert.deepEqual(diffstatBlocks(3, 2), ["add", "add", "add", "del", "del"]);

  assert.deepEqual(splitDisplayPath("webui/src/lib/traceDiff.ts"), {
    dir: "webui/src/lib/",
    name: "traceDiff.ts",
  });
  assert.deepEqual(splitDisplayPath("README.md"), { dir: "", name: "README.md" });
});
