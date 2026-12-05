import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadModule() {
  const source = fs.readFileSync(
    new URL("../src/lib/contextUsage.ts", import.meta.url),
    "utf8"
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(
    `data:text/javascript;base64,${Buffer.from(output).toString("base64")}`
  );
}

test("uses real Codex tokenUsage breakdown and modelContextWindow when available", async () => {
  const { computeContextUsage, formatTokenCount, formatContextPercent } =
    await loadModule();
  const usage = computeContextUsage({
    messages: [],
    codexTokenUsage: {
      last: {
        totalTokens: 164_000,
        inputTokens: 150_000,
        cachedInputTokens: 92_000,
        outputTokens: 14_000,
        reasoningOutputTokens: 2_500,
      },
      total: {
        totalTokens: 320_000,
      },
      modelContextWindow: 200_000,
    },
    modelName: "gpt-5.5",
  });

  assert.equal(usage.estimated, false);
  assert.equal(usage.source, "codex");
  assert.equal(usage.usedTokens, 164_000);
  assert.equal(usage.contextWindow, 200_000);
  assert.equal(Math.round(usage.percent), 82);
  assert.equal(usage.cachedInputTokens, 92_000);
  assert.equal(usage.cumulativeTotalTokens, 320_000);
  assert.equal(formatTokenCount(usage.usedTokens), "164k");
  assert.equal(formatContextPercent(usage.percent), "82%");
});

test("uses LangGraph usage_metadata when Codex usage is absent", async () => {
  const { computeContextUsage } = await loadModule();
  const usage = computeContextUsage({
    messages: [
      { id: "h1", type: "human", content: "hi" },
      {
        id: "a1",
        type: "ai",
        content: "hello",
        usage_metadata: {
          input_tokens: 40_000,
          output_tokens: 5_000,
          total_tokens: 45_000,
          input_token_details: { cache_read: 12_000 },
        },
      },
    ],
    modelName: "claude-sonnet-4-6",
  });

  assert.equal(usage.estimated, false);
  assert.equal(usage.source, "langgraph");
  assert.equal(usage.usedTokens, 45_000);
  assert.equal(usage.contextWindow, 1_000_000);
  assert.equal(usage.cachedInputTokens, 12_000);
});

test("keeps legacy Claude 3.x/4 defaults at 200k and honors authoritative response metadata", async () => {
  const { computeContextUsage, contextUsageTone, resolveModelContextWindow } =
    await loadModule();

  assert.equal(resolveModelContextWindow("claude-3-5-sonnet-20241022"), 200_000);
  assert.equal(resolveModelContextWindow("claude-3-7-sonnet-20250219"), 200_000);
  assert.equal(resolveModelContextWindow("claude-sonnet-4-20250514"), 200_000);
  assert.equal(resolveModelContextWindow("claude-haiku-4-5"), 200_000);
  assert.equal(resolveModelContextWindow("claude-sonnet-4-6"), 1_000_000);
  assert.equal(resolveModelContextWindow("anthropic/claude-opus-4-6-20260205"), 1_000_000);

  const legacyUsage = computeContextUsage({
    messages: [
      { id: "h1", type: "human", content: "hi" },
      {
        id: "a1",
        type: "ai",
        content: "hello",
        usage_metadata: {
          input_tokens: 162_000,
          output_tokens: 4_000,
          total_tokens: 166_000,
        },
      },
    ],
    modelName: "claude-3-5-sonnet-20241022",
  });
  assert.equal(legacyUsage.contextWindow, 200_000);
  assert.equal(Math.round(legacyUsage.percent), 83);
  assert.equal(contextUsageTone(legacyUsage.percent), "warning");

  const authoritativeUsage = computeContextUsage({
    messages: [
      { id: "h1", type: "human", content: "hi" },
      {
        id: "a1",
        type: "ai",
        content: "hello",
        usage_metadata: {
          input_tokens: 160_000,
          output_tokens: 10_000,
          total_tokens: 170_000,
        },
        response_metadata: {
          model_context_window: 1_000_000,
        },
      },
    ],
    modelName: "claude-sonnet-4-20250514",
  });
  assert.equal(authoritativeUsage.contextWindow, 1_000_000);
  assert.equal(Math.round(authoritativeUsage.percent), 17);
});

test("falls back gracefully to deterministic local estimation without NaN", async () => {
  const { computeContextUsage, contextUsageTone, formatContextPercent } =
    await loadModule();
  const usage = computeContextUsage({
    messages: [
      { id: "h1", type: "human", content: "请帮我分析最近 24 小时的太阳耀斑通量数据。" },
      { id: "a1", type: "ai", content: "好的，我先读取 GOES XRS 数据并检查峰值分布。" },
    ],
    modelName: "unknown-local-model",
  });

  assert.equal(usage.estimated, true);
  assert.equal(usage.source, "estimated");
  assert.equal(usage.contextWindow, 200_000);
  assert.ok(usage.usedTokens > 0);
  assert.ok(Number.isFinite(usage.percent));
  assert.equal(contextUsageTone(usage.percent), "normal");
  assert.equal(formatContextPercent(usage.percent), "<1%");
});

test("classifies normal, warning (>=80%), and critical (>=92%) watermarks", async () => {
  const { contextUsageTone, formatTokenCount } = await loadModule();
  assert.equal(contextUsageTone(0), "normal");
  assert.equal(contextUsageTone(79.9), "normal");
  assert.equal(contextUsageTone(80), "warning");
  assert.equal(contextUsageTone(91.9), "warning");
  assert.equal(contextUsageTone(92), "critical");
  assert.equal(contextUsageTone(Number.NaN), "normal");
  assert.equal(formatTokenCount(1_050_000), "1.05M");
  assert.equal(formatTokenCount(850), "850");
});
