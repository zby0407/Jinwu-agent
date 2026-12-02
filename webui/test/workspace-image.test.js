import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadResolver() {
  const source = fs.readFileSync(
    new URL("../src/lib/workspaceImage.ts", import.meta.url),
    "utf8"
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

test("resolves workspace-relative image paths through the workspace file API", async () => {
  const { resolveWorkspaceImage } = await loadResolver();
  const resolved = resolveWorkspaceImage("outputs/light curve.png", "thread-1");
  assert.equal(resolved.external, false);
  assert.equal(resolved.workspacePath, "outputs/light curve.png");
  const url = new URL(resolved.src, "http://localhost");
  assert.equal(url.pathname, "/api/workspace/file");
  assert.equal(url.searchParams.get("path"), "outputs/light curve.png");
  assert.equal(url.searchParams.get("threadId"), "thread-1");
});

test("resolves absolute run paths and file URLs relative to the run workspace", async () => {
  const { resolveWorkspaceImage } = await loadResolver();
  for (const src of [
    "/Users/me/projects/default/runs/run_1/outputs/a.png",
    "file:///Users/me/projects/default/runs/run_1/outputs/a.png",
    "sandbox:/Users/me/projects/default/runs/run_1/outputs/a.png",
  ]) {
    const resolved = resolveWorkspaceImage(src, "thread-1");
    assert.equal(resolved.workspacePath, "outputs/a.png");
  }
});

test("treats workspace-root-relative slash paths as workspace paths", async () => {
  const { resolveWorkspaceImage } = await loadResolver();
  const resolved = resolveWorkspaceImage("/outputs/a.png", "thread-1");
  assert.equal(resolved.workspacePath, "outputs/a.png");
});

test("passes external HTTP images through and rejects non-image local schemes", async () => {
  const { resolveWorkspaceImage } = await loadResolver();
  assert.deepEqual(resolveWorkspaceImage("https://example.com/a.png", "thread-1"), {
    src: "https://example.com/a.png",
    external: true,
  });
  const existing = resolveWorkspaceImage("/api/workspace/file?path=outputs%2Fa.png&threadId=thread-1", "thread-1");
  assert.equal(existing.workspacePath, "outputs/a.png");
  assert.equal(existing.src, "/api/workspace/file?path=outputs%2Fa.png&threadId=thread-1");
  assert.equal(resolveWorkspaceImage("javascript:alert(1)", "thread-1"), null);
  assert.equal(resolveWorkspaceImage("../secret.png", "thread-1"), null);
});
