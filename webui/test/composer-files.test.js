import assert from "node:assert/strict";
import test from "node:test";
import { hasFileTransfer, transferredFiles } from "../src/lib/composerFiles.ts";

test("prefer the FileList without duplicating the same items or merging same-name files", () => {
  const files = [new File(["a"], "data.txt"), new File(["b"], "data.txt")];
  const data = {
    types: ["Files", "text/plain"],
    files,
    items: files.map(file => ({ kind: "file", getAsFile: () => file })),
  };
  assert.ok(hasFileTransfer(data));
  assert.deepEqual(transferredFiles(data), files);
});

test("file items work without a FileList and ignore strings and inaccessible entries", () => {
  const screenshot = new File(["image"], "image.png", { type: "image/png" });
  const data = {
    types: [],
    files: [],
    items: [
      { kind: "string" },
      { kind: "file", getAsFile: () => null },
      { kind: "file", getAsFile: () => screenshot },
    ],
  };
  assert.ok(hasFileTransfer(data));
  assert.deepEqual(transferredFiles(data), [screenshot]);
});

test("protected file drags can show feedback, but text and URLs pass through", () => {
  const data = { types: ["Files"], files: [], items: [] };
  assert.ok(hasFileTransfer(data));
  assert.deepEqual(transferredFiles(data), []);
  assert.equal(hasFileTransfer({ ...data, types: ["text/plain", "text/uri-list"] }), false);
});
