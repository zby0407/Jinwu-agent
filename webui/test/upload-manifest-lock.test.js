import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { withFileLock } from "../src/lib/server/file-lock.js";

const require = createRequire(import.meta.url);

async function loadUploadRoute(overrides) {
  const source = await fs.readFile(
    new URL("../src/app/api/workspace/upload/route.ts", import.meta.url),
    "utf8"
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputText)(
    (id) => overrides[id] ?? require(id),
    module,
    module.exports
  );
  return module.exports;
}

test("concurrent uploads to a shared run keep every manifest row", async (t) => {
  const baseWorkspace = await fs.mkdtemp(join(tmpdir(), "jw-upload-lock-"));
  t.after(() => fs.rm(baseWorkspace, { recursive: true, force: true }));
  const workspace = join(
    baseWorkspace,
    "projects",
    "default",
    "runs",
    "run-shared"
  );
  await fs.mkdir(join(workspace, "inputs"), { recursive: true });
  await fs.writeFile(
    join(workspace, "input_manifest.json"),
    JSON.stringify({
      schema_version: 2,
      thread_id: "thread-one",
      thread_ids: ["thread-one", "thread-two"],
      inputs: [],
    })
  );

  const route = await loadUploadRoute({
    "@/lib/server/file-lock.js": { withFileLock },
    "@/lib/server/workspace": {
      getWorkspaceDir: async () => workspace,
      hasControlChar: (name) => /[\u0000-\u001f]/.test(name),
      isCrossOrigin: () => false,
      safeResolve: async (root, path) => resolve(root, path),
    },
  });
  const { NextRequest } = require("next/server");

  const upload = async (name) => {
    const body = new FormData();
    body.append("files", new Blob([`contents of ${name}\n`]), name);
    const url = new URL(
      `http://localhost/api/workspace/upload?threadId=thread-two`
    );
    return route.POST(new NextRequest(url, { method: "POST", body }));
  };

  const responses = await Promise.all([upload("alpha.txt"), upload("beta.txt")]);
  for (const response of responses) {
    assert.equal(response.status, 200);
  }

  const manifest = JSON.parse(
    await fs.readFile(join(workspace, "input_manifest.json"), "utf-8")
  );
  assert.deepEqual(
    manifest.inputs.map((row) => row.name).sort(),
    ["alpha.txt", "beta.txt"]
  );
  assert.equal(manifest.thread_id, "thread-one", "the founding session stays recorded");
  assert.deepEqual(manifest.thread_ids, ["thread-one", "thread-two"]);
  await assert.rejects(fs.access(join(workspace, "input_manifest.json.lock")));
});
