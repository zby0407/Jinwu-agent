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
  for (const text of ["并行验证", "--swarm", "--swarm 确认启动", "说明 /swarm", "引用内容：\n> x\n\n/swarm 确认启动", "/\nswarm 任务", "/swarmx", "/swarm.md", "/swarm任务", "//swarm 任务"]) {
    assert.equal(parseSwarmCommand(text), null, text);
  }
  assert.deepEqual(getComposerTrigger("/ sw", 4), { trigger: "/", start: 0, end: 4, query: "sw", swarmAlias: true });
  assert.equal(getComposerTrigger("说明 /swarm", 9), null);
  assert.equal(getComposerTrigger("/swarm /goal", 12), null);
  assert.equal(getComposerTrigger("/ other", 7), null);
});

test("project experts support Chinese punctuation, full-width @ and filename filtering", async () => {
  const { projectExpertItems, getComposerTrigger } = await loadComposerCommands();
  assert.deepEqual(projectExpertItems("").map(({ label }) => label), [
    "@规划", "@文献", "@数据", "@假设", "@实验", "@独审", "@Excelidraw",
  ]);
  for (const query of ["excelidraw", "Excalidraw"]) {
    assert.deepEqual(projectExpertItems(query).map((item) => item.label), ["@Excelidraw"]);
  }
  for (const text of ["请@文", "@规划、@文", "＠文", "请 @lit"]) {
    const trigger = getComposerTrigger(text, text.length);
    assert.equal(trigger.trigger, "@");
    assert.deepEqual(projectExpertItems(trigger.query).map((item) => item.label), ["@文献"]);
  }
  assert.deepEqual(projectExpertItems("数据.csv"), []);
  assert.equal(getComposerTrigger("a@data", 6), null);
});

test("configured experts replace the default menu, including an empty list", async () => {
  const { projectExpertItems, getComposerTrigger, hasExpertMention } = await loadComposerCommands();
  const roster = [{ name: "统计顾问", alias: "custom-test", description: "检查抽样" }];
  assert.equal(getComposerTrigger("请@统", 3, roster).query, "统");
  assert.equal(projectExpertItems("统", roster)[0].label, "@统计顾问");
  assert.equal(hasExpertMention("@统计顾问 分析", roster), true);
  assert.equal(hasExpertMention("@文献", roster), false);
  assert.deepEqual(projectExpertItems("", []), []);
});

test("object mentions work after Chinese text without matching mail or completed file quotes", async () => {
  const { getComposerTrigger } = await loadComposerCommands();
  for (const query of ["会话", "项目", "数据集", "SILSO", "solar-flares"]) {
    const prefix = "请参考＠" + query;
    assert.deepEqual(getComposerTrigger(prefix + " 之后", prefix.length), {
      trigger: "@", start: 3, end: prefix.length, query,
    });
  }
  for (const value of ["a@flares.org", "a＠project", '@"数据.csv"', "请参考@项目 "]) {
    assert.equal(getComposerTrigger(value, value.length), null);
  }
});
