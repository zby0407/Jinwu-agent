import assert from "node:assert/strict";
import test from "node:test";

import {
  buildThreadTitleContext,
  createThreadTitleManager,
  EmptyThreadTitleContextError,
} from "../src/lib/threadTitleOperations.ts";

function fakeAdapter(overrides = {}) {
  const state = {
    title: "用户请求预览",
    source: "preview",
    status: undefined,
    operationId: undefined,
    modelOverride: { model: "selected-model", model_provider: "openai" },
  };
  let generateCalls = 0;
  let nextId = 0;
  const adapter = {
    async readMetadata() {
      return { ...state };
    },
    async readMessages() {
      return [
        { type: "human", content: "整理第 24 周期耀斑数据。" },
        { type: "ai", content: "请先确定样本范围。" },
        { type: "human", content: "只使用本地文件，不要联网。" },
      ];
    },
    async update(_id, _runtime, patch, options = {}) {
      if (options.expectedOperationId) {
        if (state.operationId !== options.expectedOperationId) return false;
        if (options.protectUserTitle && state.source === "user") return false;
      }
      if (options.claim) {
        if (
          state.source === "user" ||
          (state.title && !["preview", "generated"].includes(state.source)) ||
          ["pending", "generated", "failed"].includes(state.status)
        ) {
          return false;
        }
      }
      Object.assign(state, patch);
      return true;
    },
    async generate() {
      return "  第 24 周期耀斑数据整理  ";
    },
    newOperationId() {
      nextId += 1;
      return `op-${nextId}`;
    },
    ...overrides,
  };
  const generate = adapter.generate;
  adapter.generate = async (...args) => {
    generateCalls += 1;
    return generate(...args);
  };
  return { adapter, state, get generateCalls() { return generateCalls; } };
}

test("title context uses actual user messages and excludes assistant/tool content", () => {
  assert.equal(
    buildThreadTitleContext([
      { type: "human", content: "分析太阳活动。" },
      { type: "ai", content: "隐藏的内部摘要。" },
      { type: "tool", content: "不应传入工具输出。" },
      {
        type: "human",
        content: [
          { type: "text", text: "比较周期" },
          { type: "image", url: "private-image" },
          { type: "text", text: "并说明限制。" },
        ],
      },
      { type: "human", withdrawn: true, content: "已撤回消息。" },
    ]),
    "用户消息 1：分析太阳活动。\n\n用户消息 2：比较周期并说明限制。"
  );
  assert.equal(buildThreadTitleContext([{ type: "ai", content: "answer" }]), "");
});

test("automatic title generation is claimed once and skips user-owned titles", async () => {
  const fixture = fakeAdapter();
  const { adapter, state } = fixture;
  const manager = createThreadTitleManager(adapter);
  const [first, duplicate] = await Promise.all([
    manager.automatic("thread-1", "分析太阳活动", "deepagents"),
    manager.automatic("thread-1", "分析太阳活动", "deepagents"),
  ]);
  assert.equal(first, true);
  assert.equal(duplicate, false);
  assert.equal(fixture.generateCalls, 1);
  assert.equal(state.title, "第 24 周期耀斑数据整理");
  assert.equal(state.source, "generated");

  const custom = fakeAdapter();
  custom.state.title = "我自己命名的会话";
  custom.state.source = "user";
  await createThreadTitleManager(custom.adapter).automatic(
    "thread-2",
    "新的请求",
    "deepagents"
  );
  assert.equal(custom.generateCalls, 0);
  assert.equal(custom.state.title, "我自己命名的会话");
});

test("a rename queued behind an in-flight title generation remains authoritative", async () => {
  let releaseGeneration;
  const pending = new Promise((resolve) => {
    releaseGeneration = resolve;
  });
  const fixture = fakeAdapter({
    async generate() {
      await pending;
      return "自动标题";
    },
  });
  const manager = createThreadTitleManager(fixture.adapter);
  const automatic = manager.automatic(
    "thread-3",
    "自动标题请求",
    "deepagents"
  );
  await new Promise((resolve) => setImmediate(resolve));
  const rename = manager.rename("thread-3", "deepagents", "稍后手动标题");
  releaseGeneration();
  await Promise.all([automatic, rename]);
  assert.equal(fixture.state.title, "稍后手动标题");
  assert.equal(fixture.state.source, "user");
});

test("failed manual generation preserves the prior title and can be retried", async () => {
  const fixture = fakeAdapter({
    async generate() {
      throw new Error("provider unavailable");
    },
  });
  const manager = createThreadTitleManager(fixture.adapter);
  await assert.rejects(
    manager.regenerate("thread-4", "deepagents"),
    /provider unavailable/
  );
  assert.equal(fixture.state.title, "用户请求预览");
  assert.equal(fixture.state.source, "preview");
  assert.equal(fixture.state.status, "failed");
});

test("empty threads are rejected before a title request and double-clicks are deduplicated", async () => {
  let releaseGeneration;
  const pending = new Promise((resolve) => {
    releaseGeneration = resolve;
  });
  const empty = fakeAdapter({ async readMessages() { return []; } });
  const emptyManager = createThreadTitleManager(empty.adapter);
  await assert.rejects(
    emptyManager.regenerate("empty", "deepagents"),
    EmptyThreadTitleContextError
  );
  assert.equal(empty.generateCalls, 0);
  assert.equal(empty.state.operationId, undefined);

  const fixture = fakeAdapter({
    async generate() {
      await pending;
      return "标题";
    },
  });
  const manager = createThreadTitleManager(fixture.adapter);
  const first = manager.regenerate("thread-5", "deepagents");
  await new Promise((resolve) => setImmediate(resolve));
  const second = manager.regenerate("thread-5", "deepagents");
  releaseGeneration();
  const results = await Promise.all([first, second]);
  assert.deepEqual(results, [true, false]);
  assert.equal(fixture.generateCalls, 1);
});
