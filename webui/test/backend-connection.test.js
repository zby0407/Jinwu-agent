import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadConnectionLib() {
  const source = fs.readFileSync(
    new URL("../src/lib/backendConnection.ts", import.meta.url),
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

test("auto-reconnects when the frontend origin was saved as the backend", async () => {
  const { shouldAutoReconnectToDetected } = await loadConnectionLib();
  assert.equal(
    shouldAutoReconnectToDetected("http://localhost:4716", "http://127.0.0.1:6175"),
    true
  );
});

test("auto-reconnects between loopback backend ports despite trailing slashes", async () => {
  const { shouldAutoReconnectToDetected } = await loadConnectionLib();
  assert.equal(
    shouldAutoReconnectToDetected("http://127.0.0.1:6174/", "http://127.0.0.1:6175/"),
    true
  );
  assert.equal(
    shouldAutoReconnectToDetected("http://lody-test.localhost:49208", "http://127.0.0.1:6175"),
    true
  );
});

test("does not override a remote or already correct backend", async () => {
  const { shouldAutoReconnectToDetected } = await loadConnectionLib();
  assert.equal(
    shouldAutoReconnectToDetected("https://research.example.com", "http://127.0.0.1:6175"),
    false
  );
  assert.equal(
    shouldAutoReconnectToDetected("http://127.0.0.1:6175/", "http://127.0.0.1:6175"),
    false
  );
  assert.equal(
    shouldAutoReconnectToDetected("http://localhost:4716", "https://backend.example.com"),
    false
  );
});
