import assert from "node:assert/strict";
import test from "node:test";

import {
  activeRunProgressList,
  applyRunProgressEvent,
  formatElapsedMs,
  parseRunProgressEvent,
  progressElapsedNow,
  runProgressLabel,
} from "../src/lib/runProgress.js";

const started = {
  type: "jw.run_progress",
  schema: 1,
  phase: "tool",
  status: "started",
  operation_id: "call-1",
  elapsed_ms: 0,
  emitted_at_ms: 1000,
  tool_name: "task",
  tool_call_id: "call-1",
  subagent_type: "solar-evidence",
};

test("accepts the backend progress wire schema", () => {
  const parsed = parseRunProgressEvent(started);
  assert.equal(parsed.operationId, "call-1");
  assert.equal(parsed.toolName, "task");
  assert.equal(parsed.subagentType, "solar-evidence");
});

test("rejects malformed or foreign custom events", () => {
  assert.equal(parseRunProgressEvent(null), null);
  assert.equal(parseRunProgressEvent({ type: "other" }), null);
  assert.equal(parseRunProgressEvent({ ...started, operation_id: "" }), null);
  assert.equal(parseRunProgressEvent({ ...started, elapsed_ms: -1 }), null);
  assert.equal(parseRunProgressEvent({ ...started, phase: "node" }), null);
});

test("tracks heartbeats and removes completed operations", () => {
  let active = {};
  active = applyRunProgressEvent(active, started, {
    namespace: "",
    receivedAtMs: 2000,
  });
  const key = Object.keys(active)[0];
  assert.equal(active[key].elapsedMs, 0);

  active = applyRunProgressEvent(active, {
    ...started,
    status: "heartbeat",
    elapsed_ms: 10_000,
    emitted_at_ms: 11_000,
  }, { namespace: "", receivedAtMs: 12_000 });
  assert.equal(active[key].elapsedMs, 10_000);
  assert.equal(progressElapsedNow(active[key], 13_500), 11_500);

  const afterTerminal = applyRunProgressEvent(active, {
    ...started,
    status: "completed",
    elapsed_ms: 12_000,
    emitted_at_ms: 13_000,
  }, { namespace: "", receivedAtMs: 14_000 });
  assert.deepEqual(afterTerminal, {});
});

test("keeps the same tool-call identity separate across subgraph namespaces", () => {
  let active = {};
  active = applyRunProgressEvent(active, started, { namespace: "", receivedAtMs: 1 });
  active = applyRunProgressEvent(active, started, {
    namespace: "tools|call-1",
    receivedAtMs: 2,
  });
  assert.equal(Object.keys(active).length, 2);
});

test("orders detailed sub-agent tool progress ahead of the parent wait", () => {
  let active = {};
  active = applyRunProgressEvent(active, {
    type: "jw.run_progress",
    schema: 1,
    phase: "model",
    status: "started",
    operation_id: "model",
    elapsed_ms: 100,
    emitted_at_ms: 10,
  }, { namespace: "", receivedAtMs: 10 });
  active = applyRunProgressEvent(active, started, {
    namespace: "tools|task-1",
    receivedAtMs: 20,
  });
  const operations = activeRunProgressList(active);
  assert.equal(operations[0].namespace, "tools|task-1");
  assert.equal(runProgressLabel(operations[0]), "正在执行子智能体 · solar-evidence");
});

test("formats compact Chinese elapsed time", () => {
  assert.equal(formatElapsedMs(0), "0秒");
  assert.equal(formatElapsedMs(44_999), "44秒");
  assert.equal(formatElapsedMs(83_000), "1分23秒");
});
