import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

let moduleCounter = 0;

async function loadResearchMode(storage) {
  // Each call evaluates a fresh module instance so the in-memory preference
  // map never leaks between tests. The unique trailing comment forces a
  // distinct data: URL — identical sources would resolve to one cached module.
  globalThis.localStorage = storage;
  const source = fs.readFileSync(
    new URL("../src/lib/researchMode.ts", import.meta.url),
    "utf8"
  );
  const output = ts.transpileModule(`${source}\n// instance ${++moduleCounter}\n`, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

function createStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

test("defaults to explore and persists per thread", async () => {
  const { getResearchMode, setResearchMode } = await loadResearchMode(
    createStorage()
  );

  assert.equal(getResearchMode("thread-a"), "explore");
  setResearchMode("thread-a", "rigorous");
  assert.equal(getResearchMode("thread-a"), "rigorous");
  assert.equal(getResearchMode("thread-b"), "explore");
});

test("the new-chat default seeds future threads and survives a reload", async () => {
  const storage = createStorage();
  const first = await loadResearchMode(storage);
  first.setResearchMode(null, "rigorous");

  // A fresh module instance reading the same localStorage emulates a reload.
  const reloaded = await loadResearchMode(storage);
  assert.equal(reloaded.getResearchMode(null), "rigorous");
  assert.equal(reloaded.getResearchMode("brand-new-thread"), "rigorous");
});

test("a thread pinned at creation keeps its mode when the default changes", async () => {
  const { getResearchMode, setResearchMode } = await loadResearchMode(
    createStorage()
  );

  // useCodexChat pins the sentinel choice to the real thread id once the
  // first message creates the thread.
  setResearchMode(null, "rigorous");
  setResearchMode("thread-1", getResearchMode(null));
  setResearchMode(null, "explore");

  assert.equal(getResearchMode("thread-1"), "rigorous");
  assert.equal(getResearchMode("thread-2"), "explore");
});

test("corrupt storage falls back to explore", async () => {
  const { getResearchMode } = await loadResearchMode(
    createStorage({ "jw-research-mode": "{not json" })
  );

  assert.equal(getResearchMode("thread-a"), "explore");
});

test("the mode selection lives in settings, not the composer", () => {
  const chat = fs.readFileSync(
    new URL("../src/app/components/ChatInterface.tsx", import.meta.url),
    "utf8"
  );
  assert.match(chat, /ResearchModeReviewCard/);
  assert.doesNotMatch(chat, /ResearchModeControl/);
  assert.ok(
    !fs.existsSync(
      new URL("../src/app/components/ResearchModeControl.tsx", import.meta.url)
    )
  );

  const settingsHost = fs.readFileSync(
    new URL("../src/app/components/ModelManagement.tsx", import.meta.url),
    "utf8"
  );
  assert.match(settingsHost, /ResearchModeSettings/);

  const settings = fs.readFileSync(
    new URL("../src/app/components/ResearchModeSettings.tsx", import.meta.url),
    "utf8"
  );
  assert.match(settings, /data-testid="research-mode"/);
  assert.match(settings, /自由探索/);
  assert.match(settings, /严谨定论/);
});

test("codex turns keep carrying the thread's research mode", () => {
  const hook = fs.readFileSync(
    new URL("../src/app/hooks/useCodexChat.ts", import.meta.url),
    "utf8"
  );
  assert.match(hook, /getResearchMode\(threadId\)/);
  assert.match(hook, /researchMode, approvalMode: "auto"/);
});

test("the review card still syncs the persisted mode from the server snapshot", () => {
  const card = fs.readFileSync(
    new URL("../src/app/components/ResearchModeReviewCard.tsx", import.meta.url),
    "utf8"
  );
  assert.match(card, /snapshot\.researchReview/);
  assert.match(card, /setResearchMode\(threadId, savedMode\)/);
});
