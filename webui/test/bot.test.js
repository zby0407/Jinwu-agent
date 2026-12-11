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
});

test("bot API failures surface the task error envelope", async () => {
  const client = createBotClient({ deploymentUrl: "/be" }, async () => response({
    error: { code: "task_store_unavailable", message: "任务存储暂时不可用", details: {}, request_id: "rid" },
  }, 503));
  await assert.rejects(client.overview(), error => error.name === "BotApiError" && error.code === "task_store_unavailable" && error.message === "任务存储暂时不可用");
});
