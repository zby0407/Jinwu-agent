import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadMentions() {
  const source = fs.readFileSync(
    new URL("../src/lib/workspaceFileMentions.ts", import.meta.url),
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

const files = [
  { path: "README.md", name: "README.md", ext: "md", size: 100 },
  { path: "results/final report.csv", name: "final report.csv", ext: "csv", size: 2048 },
  { path: "src/index.ts", name: "index.ts", ext: "ts", size: 300 },
];

test("ranks filename matches before deep path matches", async () => {
  const { filterWorkspaceMentionFiles } = await loadMentions();
  const results = filterWorkspaceMentionFiles(files, "read");

  assert.equal(results[0].path, "README.md");
});

test("filters workspace files by path substring", async () => {
  const { filterWorkspaceMentionFiles } = await loadMentions();
  const results = filterWorkspaceMentionFiles(files, "results");

  assert.deepEqual(results.map((file) => file.path), ["results/final report.csv"]);
});

test("quotes mentions for paths containing spaces", async () => {
  const { formatWorkspaceFileMention } = await loadMentions();

  assert.equal(formatWorkspaceFileMention("README.md"), "@README.md");
  assert.equal(formatWorkspaceFileMention("results/final report.csv"), '@"results/final report.csv"');
});

test("quotes file paths that can collide with expert mentions", async () => {
  const { formatWorkspaceFileMention } = await loadMentions();
  assert.equal(formatWorkspaceFileMention("数据"), '@"数据"');
  assert.equal(formatWorkspaceFileMention("实验.csv"), '@"实验.csv"');
});
