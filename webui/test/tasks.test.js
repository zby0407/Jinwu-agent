import assert from "node:assert/strict";
import test from "node:test";
import { createTaskClient, TaskApiError } from "../src/lib/tasks.ts";

const response = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

test("POST retries keep one idempotency key and the original body", async () => {
  const calls = [];
  const client = createTaskClient(
    { deploymentUrl: "/be/", langsmithApiKey: "test-key" },
    async (url, init) => {
      calls.push({ url, key: init.headers["Idempotency-Key"], body: init.body, apiKey: init.headers["X-Api-Key"] });
      return calls.length === 1 ? response({ error: { code: "task_store_unavailable", message: "retry" } }, 503) : response({ task: {}, workspace_revision: 4 });
    },
  );
  const body = { title: "Check data", description: "", status: "todo", priority: "normal" };
  await assert.rejects(client.create(body), error => error instanceof TaskApiError && error.code === "task_store_unavailable");
  await client.create(body);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "/be/api/tasks");
  assert.equal(calls[0].key, calls[1].key);
  assert.deepEqual(calls.map(call => call.body), [JSON.stringify(body), JSON.stringify(body)]);
  assert.ok(calls[0].key);
  assert.equal(calls[0].apiKey, "test-key");
});

test("network retries reuse the exact idempotent request", async () => {
  const calls = [];
  const client = createTaskClient({ deploymentUrl: "/be" }, async (url, init) => {
    calls.push({ url, key: init.headers["Idempotency-Key"], body: init.body });
    if (calls.length === 1) throw new TypeError("connection lost");
    return response({ task: {}, workspace_revision: 4 });
  });
  const body = { expected_revision: 3, conclusion: "Delivered", artifacts: [] };
  await client.complete("task-1", body);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(calls[0].body, calls[1].body);
});

test("task listing follows cursor pages and deduplicates repeated task ids", async () => {
  const urls = [];
  const client = createTaskClient({ deploymentUrl: "/be" }, async url => {
    urls.push(url);
    if (!new URL(url, "http://localhost").searchParams.has("cursor")) return response({ items: [{ id: "a" }, { id: "b" }], next_cursor: "next-page", total: 3, workspace_revision: 8 });
    return response({ items: [{ id: "b" }, { id: "c" }], next_cursor: null, total: 3, workspace_revision: 9 });
  });
  const result = await client.list({ status: "todo", q: "solar" });
  assert.deepEqual(result.items.map(task => task.id), ["a", "b", "c"]);
  assert.equal(result.revision, 9);
  assert.match(urls[0], /status=todo/);
  assert.match(urls[0], /q=solar/);
  assert.match(urls[1], /cursor=next-page/);
});

test("revision conflicts preserve the server error envelope", async () => {
  const client = createTaskClient({ deploymentUrl: "/be" }, async () => response({
    error: { code: "revision_conflict", message: "Task has changed", request_id: "req-9" },
  }, 409));
  await assert.rejects(client.update("task/1", { expected_revision: 3, title: "Changed" }), error => {
    assert.ok(error instanceof TaskApiError);
    assert.equal(error.code, "revision_conflict");
    assert.equal(error.requestId, "req-9");
    assert.equal(error.message, "Task has changed");
    return true;
  });
});

test("task ids are encoded as one route segment", async () => {
  const urls = [];
  const client = createTaskClient({ deploymentUrl: "/be" }, async url => {
    urls.push(url);
    return response({ task: {}, workspace_revision: 1 });
  });
  await client.get("segment/with ?");
  assert.equal(urls[0], "/be/api/tasks/segment%2Fwith%20%3F");
});

test("artifact downloads use the authenticated deployment proxy path", async () => {
  const calls = [];
  const client = createTaskClient({ deploymentUrl: "/be", langsmithApiKey: "test-key" }, async (url, init) => {
    calls.push({ url, headers: init.headers, cache: init.cache });
    return new Response("report", { status: 200 });
  });
  const blob = await client.artifact({ download_path: "/api/tasks/1/artifacts/2" });
  assert.equal(await blob.text(), "report");
  assert.deepEqual(calls, [{ url: "/be/api/tasks/1/artifacts/2", headers: { "X-Api-Key": "test-key" }, cache: "no-store" }]);
});
