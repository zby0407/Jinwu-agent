import assert from "node:assert/strict";
import test from "node:test";
import { comparisonPairs } from "../src/lib/artifactComparison.ts";
import { collectArtifacts } from "../src/lib/chatArtifacts.ts";
import { codexItemsToThreadMessages } from "../src/lib/codexAssistantMessages.ts";
import { linkBotTaskReplies } from "../src/lib/botTaskReplies.ts";

const tool = (id, tool, payload) => ({
  type: "mcpToolCall", server: "jw", id, tool, status: "completed",
  result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
});
const final = (id, text) => ({ id, type: "agentMessage", phase: "final", text });
const result = (version, id = "task") => ({
  task: {
    id, title: "[SWARM-7·b] 结果复核", code: "TASK-7",
    result: {
      id: "r" + version, conclusion: "结论 " + version,
      artifacts: [{ id: "file-" + version, filename: "run.md", download_path: "https://example.org/unsafe" }],
    },
  },
});
function project(items, bot = false) {
  const messages = codexItemsToThreadMessages(items, [], "live", bot ? { turnStatuses: {}, waiting: false } : undefined);
  return collectArtifacts(bot ? linkBotTaskReplies(messages) : messages, "tid");
}

test("task deliveries use immutable ids and versions, repeated snapshots are not extra results", () => {
  const { docs, anchors } = project([
    tool("t1", "jw_task_complete", result(1)), final("m1", "已核对"),
    tool("t2", "jw_bot_task_close", result(2)), final("m2", "重新核对"),
    tool("t3", "jw_task_complete", result(2)), final("m3", "报告 deliverables/run.md"),
  ]);
  assert.equal(docs.length, 1);
  assert.deepEqual(docs[0].versions.map(v => v.files[0].url), ["/api/tasks/task/artifacts/file-1", "/api/tasks/task/artifacts/file-2"]);
  assert.equal(docs[0].versions[0].title, "结果复核");
  assert.deepEqual(anchors.get("m1"), [{ id: "A1", version: 1 }]);
  assert.deepEqual(anchors.get("m2"), [{ id: "A1", version: 2 }]);
  assert.equal(anchors.has("m3"), false);
});

test("chatter, comments, foreign servers, running and unsuccessful calls never produce cards", () => {
  const { docs } = project([
    { ...tool("bad", "jw_task_complete", result(1)), status: "failed" },
    { ...tool("foreign", "jw_task_complete", result(2)), server: "untrusted" },
    tool("err", "jw_task_complete", { error: "no result" }),
    { ...final("c", "### 研究方案\n尚在整理"), phase: "commentary" },
    final("m", "我正在分析，稍后汇报。"),
    { ...final("still", "### 实验结果\n部分数据"), turnId: "live" },
  ], true);
  assert.deepEqual(docs, []);
});

test("bot completed notification binds only to its own task read", () => {
  const text = "[金乌任务动态]\n" + JSON.stringify({
    task_id: "task", code: "TASK-7", title: "结果复核", events: [{ type: "completed" }],
  });
  const { docs } = project([
    { id: "u", type: "userMessage", content: [{ type: "text", text }] },
    tool("wrong", "jw_bot_task", result(1, "other")),
    tool("match", "jw_bot_tasks", result(2)), final("done", "核对完成。"),
  ], true);
  assert.deepEqual(docs.map(doc => doc.key), ["task:task"]);
  assert.equal(docs[0].versions[0].summary, "结论 2");
});

test("workspace links stay in the conversation, skip traversal, reserved paths and repeated files", () => {
  const { docs } = project([final("m", [
    "## 实验结果", "deliverables/样本.csv、deliverables/样本.csv",
    "../deliverables/secret.md https://example.org/outputs/foreign.md deliverables/.env",
    "deliverables/../bad.md deliverables/task.json outputs/graph.png",
  ].join("\n"))]);
  const files = docs[0].versions[0].files;
  assert.deepEqual(files.map(f => f.name), ["样本.csv", "graph.png"]);
  assert.ok(files.every(f => f.url.startsWith("/api/workspace/file?") && f.url.endsWith("threadId=tid")));
});

test("failed and brief expert messages stay in their bubbles", () => {
  const run = { type: "jwSubagent", task: "查资料", agent: "research-agent" };
  const { docs } = project([
    { ...run, id: "ack", status: "completed", result: { result: "已经收到" } },
    { ...run, id: "failed", status: "failed", result: { result: "### 实验报告\n计算失败" } },
    final("m1", "请稍等。"),
  ]);
  assert.deepEqual(docs, []);
});

test("preview reads comparisons only from explicit numeric pairs, never the delta or unrelated numbers", () => {
  const body = "| 指标 | 变化前 | 变化后 | 差值 |\n| --- | --- | --- | --- |\n| 平均数 | 6 | 24 | +18 |\n| 中位数 | 6 | 6 | 0 |";
  assert.deepEqual(comparisonPairs(body), [
    { label: "平均数", before: "6", after: "24" },
    { label: "中位数", before: "6", after: "6" },
  ]);
  assert.deepEqual(comparisonPairs("- 变化前中位数：`6`\n- 变化后中位数：`6`"), [{ label: "中位数", before: "6", after: "6" }]);
  assert.deepEqual(comparisonPairs(body.replace("24", "N/A")), []);
  assert.deepEqual(comparisonPairs("原来 6，现在 24。"), []);
});
