import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bindingFor, bindingPath, getPortableBinding, publishWorkspaceBinding, taskRunId,
} from "../src/lib/server/workspace-binding-registry.js";
import test from "node:test";

import { bindThreadWorkspace } from "../src/lib/workspaceBinding.js";

test("binds a new thread before workspace-backed status polling", async () => {
  const calls = [];
  const binding = await bindThreadWorkspace("thread-1", async (...args) => {
    calls.push(args);
    return {
      ok: true,
      async json() {
        return { binding: { workspace: "/workspace/run-1" } };
      },
    };
  });

  assert.deepEqual(calls, [
    [
      "/api/workspace/bind",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId: "thread-1", projectId: "default" }),
      },
    ],
  ]);
  assert.deepEqual(binding, { workspace: "/workspace/run-1" });
});

test("surfaces a workspace binding rejection", async () => {
  await assert.rejects(
    bindThreadWorkspace("thread-1", async () => ({
      ok: false,
      async json() {
        return { error: "binding rejected" };
      },
    })),
    /binding rejected/
  );
});

test("a portable workspace binding resolves again after moving its root", async (t) => {
  const parent = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-portable-")));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const before = join(parent, "before");
  const after = join(parent, "after");
  await fs.mkdir(before);
  const binding = await bindingFor(before, "thread", "solar-flare-forecast", "2026-12-01");
  await fs.mkdir(binding.workspace, { recursive: true });
  await publishWorkspaceBinding(binding);
  const stored = JSON.parse(await fs.readFile(bindingPath("thread", before), "utf8"));
  assert.equal(stored.workspace_path, binding.workspace_path);
  assert.equal(stored.base_workspace, undefined);
  assert.equal(stored.workspace, undefined);

  await fs.rename(before, after);
  const reopened = await getPortableBinding("thread", after, join(parent, "old-index"));
  assert.equal(reopened.workspace, join(after, ...stored.workspace_path.split("/")));
  assert.equal(reopened.project_id, "solar-flare-forecast");

  stored.workspace_path = "../outside";
  await fs.writeFile(bindingPath("thread", after), JSON.stringify(stored));
  assert.equal(await getPortableBinding("thread", after, join(parent, "old-index")), null);
});

test("a moved v2 task is located by its task metadata and original project", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-relocated-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const runId = taskRunId("old-thread");
  const projectId = "f".repeat(47) + "-";
  const workspace = join(base, "projects", projectId, "runs", runId);
  await fs.mkdir(workspace, { recursive: true });
  const taskPath = join(workspace, "task.json");
  await fs.writeFile(taskPath, JSON.stringify({
    thread_id: "old-thread", project_id: projectId, run_id: runId, created_at: "2026-12-01",
  }));

  const recovered = await getPortableBinding("old-thread", base, join(base, "old-index"));
  assert.equal(recovered.workspace, workspace);
  assert.equal(recovered.workspace_path, `projects/${projectId}/runs/${runId}`);
  assert.equal(await getPortableBinding("other-thread", base, join(base, "old-index")), null);
});
