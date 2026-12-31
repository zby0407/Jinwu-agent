import assert from "node:assert/strict";
import test from "node:test";
import { codexItemsToThreadMessages } from "../src/lib/codexAssistantMessages.ts";
import {
  parseResearchGenui,
  replayResearchAnnotations,
  researchAnnotationText,
  researchGenuiText,
} from "../src/lib/researchGenui.ts";

const note = { summary: "复用分钟通量", detail: "来源：上轮冻结快照" };

test("research annotations use a fixed order and show only supported findings", () => {
  const data = parseResearchGenui(JSON.stringify({
    type: "research", scope: "review", lineage: note, diagnosis: note,
  }));
  assert.equal(data.scope, "复核意见");
  assert.deepEqual(data.groups.map(group => group.key), ["diagnosis", "lineage"]);
});

test("malformed, incomplete and self-certified annotations are not rendered as findings", () => {
  const base = { type: "research", scope: "exploratory" };
  for (const fields of [
    {}, { diagnosis: "missing detail" }, { hypotheses: [note] },
    { decision: { summary: "执行", detail: " " } }, { scope: "verified", diagnosis: note },
    { scope: "constructor", decision: note }, { type: "other", lineage: note },
  ]) {
    assert.equal(parseResearchGenui(JSON.stringify({ ...base, ...fields })), null);
  }
  assert.equal(parseResearchGenui('{"type":"research"'), null);
});

test("copying retains research caveats and leaves unrelated fences alone", () => {
  const visual = "```genui\n<svg></svg>\n```";
  const fence = "```genui\n" + JSON.stringify({ type: "research", scope: "proposal", lineage: note }) + "\n```";
  assert.equal(researchGenuiText(`结论\n${fence}\n${visual}`),
    `结论\n实验提案\n实验继承：复用分钟通量（来源：上轮冻结快照）\n${visual}`);
  assert.equal(researchGenuiText("```genui\n{"), "```genui\n{");
});

const replay = {
  status: "ok",
  receipt_sha256: "34ad5bfc".repeat(8),
  research_genui: {
    type: "research",
    scope: "exploratory",
    diagnosis: { ...note, evidence: "metrics.json · delta_tss = 0.014" },
    hypotheses: [
      { ...note, status: "supported", evidence: "onsets.csv · 25 → 22" },
      { ...note, status: "unsupported" },
      { ...note, status: "inconclusive" },
      { ...note, status: "untested" },
    ],
    lineage: note,
    decision: note,
  },
};

function replayPart(payload = replay, fields = {}) {
  const [trace] = codexItemsToThreadMessages([{
    type: "mcpToolCall", id: "replay", server: "jw", tool: "jw_flare_replay", status: "completed",
    result: { structuredContent: { result: JSON.stringify(payload) } },
    ...fields,
  }]);
  return trace.content[0];
}

test("completed JW replay receipts work without an answer, deduplicate per trace and copy all evidence", () => {
  const limited = { ...replay, status: "limited", receipt_sha256: "b".repeat(64) };
  const results = replayResearchAnnotations([
    replayPart(),
    replayPart(replay, { id: "retry" }),
    replayPart(limited, { id: "demo", result: { content: [{ type: "text", text: JSON.stringify(limited) }] } }),
  ]);
  assert.deepEqual(results.map(result => result.source), ["程序复算", "仅流程验证"]);
  const copied = researchAnnotationText(results[0]);
  for (const value of ["程序复算", "非独立验证", replay.receipt_sha256, "获得支持", "未获支持",
    "尚无定论", "待检验", "metrics.json · delta_tss = 0.014", "onsets.csv · 25 → 22"]) {
    assert.ok(copied.includes(value), value);
  }
  assert.match(researchAnnotationText(results[1]), /仅流程验证（非独立验证）/);
});

test("replay cards require a completed, successful JW flare call, not input or another tool's output", () => {
  for (const fields of [
    { type: "customToolCall" }, { server: "other" }, { tool: "jw_specialist_tool_call" },
    { status: "inProgress" }, { status: "failed" }, { status: "cancelled", completedAtMs: 4 },
    { error: { message: "failed" } }, { isError: true }, { arguments: replay, result: null },
    { result: { isError: true, content: [{ type: "text", text: JSON.stringify(replay) }] } },
    { result: { structuredContent: { result: "{" }, content: [{ type: "text", text: JSON.stringify(replay) }] } },
  ]) {
    assert.deepEqual(replayResearchAnnotations([replayPart(replay, fields)]), []);
  }
  for (const part of [{ isPreliminary: true }, { isError: true }, { result: undefined }]) {
    assert.deepEqual(replayResearchAnnotations([{ ...replayPart(), ...part }]), []);
  }
});

test("invalid receipts, incomplete annotations and unknown hypothesis outcomes fail closed", () => {
  for (const fields of [
    { status: "error" }, { status: "success" }, { error: "failed" }, { isError: true }, { research_genui: null },
    { receipt_sha256: undefined }, { receipt_sha256: "a".repeat(63) }, { receipt_sha256: "A".repeat(64) },
    { receipt_sha256: "z".repeat(64) },
  ]) {
    assert.deepEqual(replayResearchAnnotations([replayPart({ ...replay, ...fields })]), []);
  }
  for (const fields of [
    { scope: "review" }, { decision: undefined }, { diagnosis: { ...note, evidence: { path: "data" } } },
    { hypotheses: [note, note] }, { hypotheses: [{ ...note, status: "verified" }, { ...note, status: "untested" }] },
  ]) {
    const payload = { ...replay, research_genui: { ...replay.research_genui, ...fields } };
    assert.deepEqual(replayResearchAnnotations([replayPart(payload)]), []);
  }
});

test("an AI fence can quote hypothesis evidence but cannot promote itself to a replay", () => {
  const raw = JSON.stringify({
    ...replay.research_genui, source: "程序复算", receipt: replay.receipt_sha256,
    receipt_sha256: replay.receipt_sha256, status: "ok", hypotheses: [note, replay.research_genui.hypotheses[0]],
  });
  const annotation = parseResearchGenui(raw);
  assert.equal(annotation.receipt, undefined);
  assert.equal(annotation.source, undefined);
  const copied = researchGenuiText("```genui\n" + raw + "\n```");
  assert.match(copied, /AI 判断/);
  assert.match(copied, /待检验/);
  assert.match(copied, /获得支持/);
  assert.match(copied, /onsets.csv · 25 → 22/);
  assert.doesNotMatch(copied, /程序复算|回执|34ad5bfc/);
});
