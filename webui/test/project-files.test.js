import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import ts from "typescript";
import * as registry from "../src/lib/server/workspace-binding-registry.js";

const require = createRequire(import.meta.url);
const { NextRequest } = require("next/server");

async function load(path, imports) {
  const source = await fs.readFile(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", outputText)((id) => imports[id] ?? require(id), exports);
  return exports;
}

test("the project tree merges only verified chat runs and preserves same-name previews", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-project-files-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const rows = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/info") return Response.json({ workspaceDir: base });
    assert.equal(pathname, "/api/codex/threads/list");
    return Response.json({
      threads: rows.slice(
        Number(searchParams.get("offset")),
        Number(searchParams.get("offset")) + 100
      ),
    });
  });
  const workspace = await load("lib/server/workspace", {
    "@/lib/server/workspace-binding-registry.js": registry,
    "@/lib/server/origin-guard.js": await import("../src/lib/server/origin-guard.js"),
    "@/lib/server/project-inputs.js": await import("../src/lib/server/project-inputs.js"),
    "@/lib/server/file-lock.js": await import("../src/lib/server/file-lock.js"),
    "@/lib/server/jwPaths": {
      jwConfigDir: () => base,
      workspaceSidecarPath: () => join(base, "sidecar"),
    },
  });
  const projectFiles = await load("lib/server/projectFiles", {
    "./workspace": workspace,
    "./backendLoopback": await load("lib/server/backendLoopback", {}),
  });
  const imports = {
    "@/lib/server/workspace": workspace,
    "@/lib/server/projectFiles": projectFiles,
  };
  const list = await load("app/api/workspace/route", imports);
  const file = await load("app/api/workspace/file/route", imports);
  const add = async (id, project, shared, kind = "chat") => {
    const binding = await registry.bindingFor(base, id, project, "2026-12-10", { shared });
    await registry.publishWorkspaceBinding(binding);
    await fs.mkdir(join(binding.workspace, "deliverables"), { recursive: true });
    rows.push({ id, cwd: binding.workspace, title: id, kind });
    return binding;
  };
  const a = await add("A", "alpha", true);
  const b = await add("B", "alpha", true);
  const c = await add("C", "beta", true);
  const bot = await add("bot", "alpha", false, "bot");
  const cron = await add("cron", "alpha", false, "cron");
  const mismatch = await add("mismatch", "alpha", false);
  rows.at(-1).cwd = c.workspace;
  while (rows.length < 100) rows.push({ kind: "bot" });
  const old = await add("old", "alpha", false);
  assert.equal(a.workspace, b.workspace);
  const path = "deliverables/result.md";
  for (const binding of [a, old, bot, cron, c, mismatch]) {
    await fs.writeFile(join(binding.workspace, path), binding.thread_id);
  }
  for (const name of [
    "task.json",
    "deliverables/state.json",
    "deliverables/runtime.log",
    "deliverables/scientific_hypothesis_state.json",
    ".env",
  ]) {
    await fs.writeFile(join(old.workspace, name), "internal");
  }
  await fs.symlink(c.workspace, join(old.workspace, "deliverables", "link"), "junction");
  const request = (params, method = "GET") =>
    new NextRequest(`http://localhost/api/workspace?${new URLSearchParams(params)}`, { method });
  const entries = async (threadId, params = {}) =>
    (await (await list.GET(request({ threadId, scope: "project", ...params }))).json()).entries;
  for (const threadId of ["A", "B", "old"]) {
    assert.deepEqual(
      (await entries(threadId)).map((e) => e.path),
      ["deliverables"]
    );
    for (const query of [{ path: "deliverables" }, { recursive: "1" }]) {
      const files = await entries(threadId, query);
      assert.deepEqual(
        files.map((f) => f.sourceRun),
        [a.run_id, old.run_id]
      );
      assert.notEqual(files[0].sourceLabel, files[1].sourceLabel);
      for (const f of files) {
        assert.equal(f.path, path);
        assert.equal(f.readOnly, (threadId === "old") !== (f.sourceRun === old.run_id));
        const response = await file.GET(request({ threadId, path, sourceRun: f.sourceRun }));
        assert.equal(await response.text(), f.sourceRun === old.run_id ? "old" : "A");
      }
    }
  }
  assert.deepEqual(
    (await entries("C", { projectId: "alpha", recursive: "1" })).map((f) => f.sourceRun),
    [c.run_id]
  );
  for (const source of [bot, cron, c, mismatch]) {
    assert.equal(
      (await file.GET(request({ threadId: "A", path, sourceRun: source.run_id }))).status,
      400
    );
  }
  for (const unsafe of [
    "../task.json",
    "task.json",
    "deliverables/state.json",
    "deliverables/link/deliverables/result.md",
  ]) {
    assert.equal(
      (await file.GET(request({ threadId: "A", path: unsafe, sourceRun: old.run_id }))).status,
      400
    );
  }
  for (const method of ["PUT", "DELETE"]) {
    assert.equal(
      (await file[method](request({ threadId: "A", path, sourceRun: old.run_id }, method))).status,
      403
    );
  }
  assert.equal((await file.GET(request({ threadId: "old", path }))).status, 200);
  assert.equal(
    (await file.GET(request({ threadId: "unknown", path, sourceRun: old.run_id }))).status,
    400
  );
  rows.length = 0;
  assert.deepEqual(
    (await entries("A", { recursive: "1" })).map((f) => f.sourceRun),
    [a.run_id]
  );
});
