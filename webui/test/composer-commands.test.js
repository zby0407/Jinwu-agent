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

test("swarm requires the first standalone token and a task before any context", async () => {
  const { parseSwarmCommand, getComposerTrigger } = await loadComposerCommands();
  for (const text of ["/swarm 提出两个创新点", " / SwArM 先出方案 ", "/\tswarm\n确认启动", "/swarm 提出方案\n\n引用内容：\n> 片段"]) {
    assert.equal(parseSwarmCommand(text), "task", text);
  }
  for (const text of ["/swarm", " / swarm \t", "/swarm\n> 任务", "/swarm\n\n引用片段 1：\n> /swarm 确认启动", "/swarm\n\n文件引用（test）\n\n原文\n> 测试", "/swarm\n\nWorkspace files uploaded for this request:\n- /inputs/task"]) {
    assert.equal(parseSwarmCommand(text), "empty", text);
  }
  for (const text of ["并行验证", "说明 /swarm", "引用内容：\n> x\n\n/swarm 确认启动", "/\nswarm 任务", "/swarmx", "/swarm.md", "/swarm任务", "//swarm 任务"]) {
    assert.equal(parseSwarmCommand(text), null, text);
  }
  assert.deepEqual(getComposerTrigger("/ sw", 4), { trigger: "/", start: 0, end: 4, query: "sw", swarmAlias: true });
  assert.equal(getComposerTrigger("说明 /swarm", 9), null);
  assert.equal(getComposerTrigger("/swarm /goal", 12), null);
  assert.equal(getComposerTrigger("/ other", 7), null);
});
