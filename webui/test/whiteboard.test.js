import test from "node:test";
import assert from "node:assert/strict";
import { elementsForSave, mergeScenes } from "../src/lib/whiteboard.ts";

const el = (id, version = 1) => ({ id, version, versionNonce: 12 * version });
const scene = (...elements) => ({
  elements,
  files: {},
  appState: { viewBackgroundColor: "#ffffff" },
});

test("excalidraw local normalization is not a human edit", () => {
  const saved = scene(el("note"));
  const displayed = scene(el("note", 2));
  const mine = scene(el("note", 2), el("stroke"));
  const remote = scene(el("note", 3));
  assert.deepEqual(
    mergeScenes(saved, displayed, mine, remote),
    scene(el("note", 3), el("stroke"))
  );
});

test("conflict choice affects only the concurrently edited element", () => {
  const base = scene(el("question"), el("erased"));
  const mine = scene(el("question", 2), el("new"));
  const remote = scene(el("erased"), el("answer"));
  assert.equal(mergeScenes(base, base, mine, remote), null);
  assert.deepEqual(
    mergeScenes(base, base, mine, remote, "local"),
    scene(el("answer"), el("question", 2), el("new"))
  );
  assert.deepEqual(
    mergeScenes(base, base, mine, remote, "remote"),
    scene(el("answer"), el("new"))
  );
});

test("the next human save does not claim unrelated restored Agent text", () => {
  const original = { ...el("note"), type: "text", width: 200 };
  const displayed = { ...el("note", 2), type: "text", width: 185, index: "a0" };
  const stroke = el("hand");
  assert.deepEqual(
    elementsForSave(
      scene(original),
      scene(displayed),
      scene(displayed, stroke)
    ),
    [original, stroke]
  );
  const moved = { ...el("note", 3), x: 20 };
  assert.deepEqual(
    elementsForSave(scene(original), scene(displayed), scene(moved)),
    [moved]
  );
});
