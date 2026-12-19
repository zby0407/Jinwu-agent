import assert from "node:assert/strict";
import test from "node:test";
import { createBotClient } from "../src/lib/bot.ts";

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

test("bot info reads the envelope, epoch timestamp and paused flag", async () => {
  const calls = [];
  const client = createBotClient({ deploymentUrl: "/be/", langsmithApiKey: "test-key" }, async (url, init) => {
    calls.push({ url, method: init.method, apiKey: init.headers["X-Api-Key"] });
    return response({ bot: { thread_id: "bot-1", title: "金乌 bot", kind: "bot", status: "idle", updated_at: 1765430400, has_conversation: true, paused: true } });
  });
  const info = await client.info();
  assert.deepEqual(info, {
    thread_id: "bot-1", title: "金乌 bot", kind: "bot", status: "idle",
    updated_at: 1765430400, has_conversation: true, paused: true,
  });
  assert.deepEqual(calls, [{ url: "/be/api/bot", method: "GET", apiKey: "test-key" }]);
});

test("bot enable posts without a body and normalizes the bot", async () => {
  const calls = [];
  const client = createBotClient({ deploymentUrl: "/be" }, async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, contentType: init.headers["Content-Type"] });
    return response({ bot: { thread_id: "bot-1", status: "busy", updated_at: 1765430400, has_conversation: true, paused: false } });
  });
  const info = await client.enable();
  assert.equal(info.paused, false);
  assert.equal(info.status, "busy");
  assert.equal(info.title, "金乌 bot");
  assert.deepEqual(calls, [{ url: "/be/api/bot/enable", method: "POST", body: undefined, contentType: undefined }]);
});

test("bot overview tolerates missing task arrays and falls back to idle", async () => {
  const client = createBotClient({ deploymentUrl: "/be" }, async () => response({
    bot: { thread_id: "bot-1", status: "unexpected", updated_at: null, has_conversation: false },
    workspace_revision: 7,
  }));
  const overview = await client.overview();
  assert.equal(overview.bot.status, "idle");
  assert.equal(overview.bot.paused, false);
  assert.equal(overview.bot.title, "金乌 bot");
  assert.equal(overview.bot.updated_at, null);
  assert.equal(overview.workspace_revision, 7);
  assert.deepEqual(overview.tasks, []);
  assert.deepEqual(overview.deliverables, []);
  assert.deepEqual(overview.swarms, []);
});

test("bot client normalizes swarms from overview and list endpoint", async () => {
  const calls = [];
  const sampleSwarm = {
    id: "sw-1",
    code: "SWARM-1",
    title: "JW-FD v4",
    goal: "提升 pAUC10",
    status: "awaiting_synthesis",
    parent_task_id: "t-parent",
    parent_task_code: "TASK-10",
    paper_count: 5,
    proposal_count: 3,
    deferred_count: 1,
    progress: { total: 3, settled: 3, running: 0, done: 2, finished_open: 0, failed: 1, interrupted: 0, canceled: 0, all_settled: true },
    branches: [{ branch_key: "loyo", title: "年份留一", task_id: "t-1", task_code: "TASK-1", branch_state: "done", settled: true, literature_refs: ["R1"] }],
    recommended_branch: "loyo",
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T01:00:00Z",
  };
  const client = createBotClient({ deploymentUrl: "/be" }, async (url, init) => {
    calls.push({ url, method: init.method });
    if (url.endsWith("/api/bot/swarms")) return response({ items: [sampleSwarm], total: 1 });
    return response({ swarm: { ...sampleSwarm, synthesis: { summary: "ok" } } });
  });
  const list = await client.swarms();
  assert.equal(list.length, 1);
  assert.equal(list[0].code, "SWARM-1");
  assert.equal(list[0].parent_task_id, "t-parent");
  assert.equal(list[0].parent_task_code, "TASK-10");
  assert.equal(list[0].progress.all_settled, true);
  assert.equal(list[0].branches[0].branch_key, "loyo");
  const detail = await client.swarm("sw-1");
  assert.equal(detail.synthesis.summary, "ok");
  assert.deepEqual(calls, [
    { url: "/be/api/bot/swarms", method: "GET" },
    { url: "/be/api/bot/swarms/sw-1", method: "GET" },
  ]);
});

test("bot API failures surface the task error envelope", async () => {
  const client = createBotClient({ deploymentUrl: "/be" }, async () => response({
    error: { code: "task_store_unavailable", message: "任务存储暂时不可用", details: {}, request_id: "rid" },
  }, 503));
  await assert.rejects(client.overview(), error => error.name === "BotApiError" && error.code === "task_store_unavailable" && error.message === "任务存储暂时不可用");
});
