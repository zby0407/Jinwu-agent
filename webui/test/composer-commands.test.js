import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadComposerCommands() {
  const source = fs.readFileSync(
    new URL("../src/lib/composerCommands.ts", import.meta.url),
    "utf8"
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

test("detects slash and mention tokens at the caret", async () => {
  const { getComposerTrigger } = await loadComposerCommands();

  assert.deepEqual(getComposerTrigger("/mod", 4), {
    trigger: "/",
    start: 0,
    end: 4,
    query: "mod",
  });
  assert.deepEqual(getComposerTrigger("hello @zai", 10), {
    trigger: "@",
    start: 6,
    end: 10,
    query: "zai",
  });
});

test("does not trigger inside ordinary text or after the token", async () => {
  const { getComposerTrigger } = await loadComposerCommands();

  assert.equal(getComposerTrigger("hello/model", 11), null);
  assert.equal(getComposerTrigger("/model extra", 13), null);
  assert.equal(getComposerTrigger("email a@b", 9), null);
});

test("replaces the active token range", async () => {
  const { replaceComposerRange } = await loadComposerCommands();

  assert.equal(replaceComposerRange("before /mod after", 7, 11, ""), "before  after");
  assert.equal(replaceComposerRange("@z", 0, 2, "@金乌 "), "@金乌 ");
});
