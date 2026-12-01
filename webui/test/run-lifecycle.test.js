import assert from "node:assert/strict";
import test from "node:test";

import {
  isActiveRunStatus,
  isSubAgentRunning,
  isTerminalRunStatus,
  streamReconnectDelayMs,
  resumableRunStorageKey,
} from "../src/lib/runLifecycle.js";

test("classifies only settled LangGraph run statuses as terminal", () => {
  assert.equal(isTerminalRunStatus("pending"), false);
  assert.equal(isTerminalRunStatus("running"), false);
  assert.equal(isTerminalRunStatus("success"), true);
  assert.equal(isTerminalRunStatus("error"), true);
  assert.equal(isTerminalRunStatus("timeout"), true);
  assert.equal(isTerminalRunStatus("interrupted"), true);
});

test("matches the SDK resumable stream storage key", () => {
  assert.equal(
    resumableRunStorageKey("thread-123"),
    "lg:stream:thread-123"
  );
});

test("stops historical sub-agent spinners when the parent run settles", () => {
  assert.equal(isSubAgentRunning("pending", true), true);
  assert.equal(isSubAgentRunning("pending", false), false);
  assert.equal(isSubAgentRunning("success", true), false);
});

test("classifies only live LangGraph run statuses as reconnectable", () => {
  assert.equal(isActiveRunStatus("pending"), true);
  assert.equal(isActiveRunStatus("running"), true);
  assert.equal(isActiveRunStatus("success"), false);
  assert.equal(isActiveRunStatus("error"), false);
});

test("uses bounded exponential stream reconnect backoff", () => {
  assert.equal(streamReconnectDelayMs(0), 1_000);
  assert.equal(streamReconnectDelayMs(1), 2_000);
  assert.equal(streamReconnectDelayMs(2), 4_000);
  assert.equal(streamReconnectDelayMs(3), 8_000);
  assert.equal(streamReconnectDelayMs(4), 10_000);
  assert.equal(streamReconnectDelayMs(99), 10_000);
});
