import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

const require = createRequire(import.meta.url);

function loadUseProjects() {
  const source = readFileSync(
    new URL("../src/app/hooks/useProjects.ts", import.meta.url),
    "utf8"
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const module = { exports: {} };
  const config = { deploymentUrl: "http://backend.test/be" };
  const stubs = {
    react: {
      useCallback: (fn) => fn,
      useEffect: () => {},
      useState: (initial) => [initial, () => {}],
    },
    swr: Object.assign(() => ({ data: undefined }), { mutate: async () => {} }),
    "@/lib/config": { getConfig: () => config },
    "@/app/hooks/useThreads": { deleteThread: async () => {} },
    "@/lib/projectSelection": {
      ACTIVE_PROJECT_CHANGED_EVENT: "x",
      DEFAULT_PROJECT_ID: "default",
      getActiveProjectId: () => "default",
      notifyProjectDeleted: () => {},
      notifyProjectsChanged: () => {},
      projectIdFromWorkspacePath: (cwd) => {
        const match = typeof cwd === "string" && cwd.match(/projects\/([^/]+)\//);
        return match ? match[1] : null;
      },
      PROJECTS_CHANGED_EVENT: "y",
      setActiveProjectId: () => {},
    },
  };
  const fakeRequire = (id) => {
    if (id in stubs) return stubs[id];
    return require(id);
  };
  const sandbox = {
    module,
    exports: module.exports,
    require: fakeRequire,
    fetch: (...args) => sandbox.__fetchImpl(...args),
    __fetchImpl: () => Promise.reject(new Error("fetch not installed")),
  };
  vm.runInNewContext(outputText, sandbox, { filename: "useProjects.ts" });
  return { api: module.exports, sandbox };
}

function makeThread(id, projectId, status = "idle") {
  return {
    id,
    title: `thread-${id}`,
    status,
    cwd: `/workspace/projects/${projectId}/runs/run_${projectId}`,
  };
}

function paginatedFetch(pages) {
  const calls = [];
  return {
    calls,
    fetch: async (url) => {
      const parsed = new URL(url);
      const limit = Number(parsed.searchParams.get("limit"));
      const offset = Number(parsed.searchParams.get("offset") || "0");
      calls.push({ limit, offset });
      const all = pages.flat();
      return {
        ok: true,
        json: async () => ({ threads: all.slice(offset, offset + limit) }),
      };
    },
  };
}

test("fetchProjectThreads paginates until the full session list is loaded", async () => {
  const { api, sandbox } = loadUseProjects();
  const pages = [
    Array.from({ length: 100 }, (_, i) => makeThread(`t-${i}`, "flare-lab")),
    [makeThread("t-100", "flare-lab", "busy"), makeThread("t-101", "other-proj")],
  ];
  const { calls, fetch } = paginatedFetch(pages);
  sandbox.__fetchImpl = fetch;
  const summary = await api.fetchProjectThreads("flare-lab");
  assert.equal(summary.threads.length, 101);
  assert.equal(summary.busyCount, 1);
  assert.deepEqual(calls, [
    { limit: 100, offset: 0 },
    { limit: 100, offset: 100 },
  ]);
  assert.ok(!summary.threads.some((t) => t.id === "t-101"));
});

test("fetchProjectThreads fails closed when the listing request fails", async () => {
  const { api, sandbox } = loadUseProjects();
  sandbox.__fetchImpl = async () => ({ ok: false, json: async () => null });
  await assert.rejects(
    api.fetchProjectThreads("flare-lab"),
    /暂时不能确认项目内会话状态/
  );
});

test("fetchProjectThreads fails closed on malformed payloads", async () => {
  const { api, sandbox } = loadUseProjects();
  sandbox.__fetchImpl = async () => ({
    ok: true,
    json: async () => ({ threads: null }),
  });
  await assert.rejects(api.fetchProjectThreads("flare-lab"), /响应异常/);
});

test("fetchProjectThreads deduplicates overlapping pages", async () => {
  const { api, sandbox } = loadUseProjects();
  const pages = [
    Array.from({ length: 100 }, (_, i) => makeThread(`t-${i}`, "flare-lab")),
    [makeThread("t-99", "flare-lab"), makeThread("t-101", "flare-lab")],
  ];
  const { fetch } = paginatedFetch(pages);
  sandbox.__fetchImpl = fetch;
  const summary = await api.fetchProjectThreads("flare-lab");
  assert.equal(summary.threads.length, 101);
});
