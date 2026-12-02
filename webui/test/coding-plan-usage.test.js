import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadUsageLib() {
  const source = fs.readFileSync(
    new URL("../src/lib/codingPlanUsage.ts", import.meta.url),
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

test("visibleCodingPlans keeps active failures but hides noisy inactive failures", async () => {
  const { visibleCodingPlans } = await loadUsageLib();
  const plans = visibleCodingPlans([
    { id: "zhipu-code", label: "智谱", active: true, status: "no-plan", windows: [] },
    { id: "codex", label: "Codex", active: false, status: "error", windows: [] },
    {
      id: "kimi-coding",
      label: "Kimi",
      active: false,
      status: "ok",
      windows: [{ id: "weekly", label: "每周", percent: 20 }],
    },
  ]);
  assert.deepEqual(plans.map((plan) => plan.id), ["zhipu-code", "kimi-coding"]);
});

test("visibleCodingPlans hides inactive errored Codex when no plan is active", async () => {
  const { visibleCodingPlans } = await loadUsageLib();
  const plans = visibleCodingPlans([
    { id: "codex", label: "Codex", active: false, status: "error", windows: [] },
  ]);
  assert.deepEqual(plans, []);
});

test("summary chooses the most constraining core window and treats percent as used", async () => {
  const { summarizeCodingPlan } = await loadUsageLib();
  const summary = summarizeCodingPlan({
    id: "kimi-coding",
    label: "Kimi",
    active: true,
    status: "ok",
    windows: [
      { id: "fiveHour", label: "5 小时", percent: 12 },
      { id: "weekly", label: "每周", percent: 71 },
      { id: "monthlyTools", label: "工具", percent: 99 },
    ],
  });
  assert.equal(summary.percent, 71);
  assert.equal(summary.window.id, "weekly");
});

test("window percent derives used values rather than remaining values", async () => {
  const { windowUsedPercent } = await loadUsageLib();
  assert.equal(windowUsedPercent({ id: "x", label: "x", limit: 100, remaining: 25 }), 75);
  assert.equal(windowUsedPercent({ id: "x", label: "x", limit: 100, used: 12 }), 12);
});

test("reset countdown is compact and deterministic", async () => {
  const { formatResetCountdown } = await loadUsageLib();
  const now = Date.parse("2026-02-24T00:00:00Z");
  assert.equal(formatResetCountdown("2026-02-24T00:30:00Z", now), "30 分钟后重置");
  assert.equal(formatResetCountdown("2026-02-24T02:10:00Z", now), "2 小时后重置");
  assert.equal(formatResetCountdown("2026-02-27T01:00:00Z", now), "3 天后重置");
});
