import assert from "node:assert/strict";
import test from "node:test";
import { linkBotTaskReplies } from "../src/lib/botTaskReplies.ts";
import { codexItemsToThreadMessages } from "../src/lib/codexAssistantMessages.ts";
import { TASK_ACTIVITY_PREFIX } from "../src/lib/taskActivity.ts";

const convert = (items, active) => linkBotTaskReplies(
  codexItemsToThreadMessages(items, [], active, { waiting: false, turnStatuses: {} }), active
);
const user = (id, text) => ({ type: "userMessage", id, turnId: id, content: text });
const answer = (turnId, text) => ({ type: "agentMessage", id: "answer-" + turnId, turnId, phase: "final_answer", text });
const launch = (id, branches, swarm) => ({
  type: "mcpToolCall", id, server: "jw", tool: "jw_bot_swarm_launch", status: "completed",
  result: { structuredContent: { result: JSON.stringify({ branches, swarm }) } },
});
const branch = { task_id: "branch-2", task_code: "TASK-2", title: "复核" };
const wake = (id, fields) => user(id, TASK_ACTIVITY_PREFIX + "\n" + JSON.stringify({
  kind: "swarm_settled", title: "误差对比", branches: [branch], instruction: "internal", ...fields,
}));

test("bot links actual launched tasks once, ignoring partial, failed and unrelated tools", () => {
  const other = [{ task_code: "TASK-3", task_id: "wrong" }];
  const history = convert([
    user("run", "/swarm 比较"),
    { ...launch("a", other), status: "inProgress" },
    { ...launch("b", other), status: "failed" },
    { ...launch("c", other), server: "external" },
    launch("d", [branch, null, { task_code: "bad" }]), launch("retry", [branch]),
    answer("run", "已派发。"), user("next", "谢谢"), answer("next", "不客气。"),
  ]);
  assert.deepEqual(history[2].metadata.custom.botTaskReply, {
    branches: [{ code: "TASK-2", taskId: "branch-2", title: "复核" }],
  });
  assert.equal(history.at(-1).metadata.custom.botTaskReply, undefined);
});

test("a wake belongs to its own model reply, even if another group was dispatched last", () => {
  const swarm = { code: "SWARM-4", parent_task_id: "other", parent_task_code: "TASK-8", title: "[SWARM-4] 其他实验" };
  const items = [
    user("run", "/swarm 比较"), launch("d", [{ task_code: "TASK-9" }], swarm), answer("run", "已派发。"),
    wake("settle", { code: "SWARM-1", parent_task_id: "parent", parent_task_code: "TASK-1" }),
  ];
  const running = convert(items, "settle");
  const dispatched = running[2].metadata.custom.botTaskReply;
  assert.equal(dispatched.swarmCode, "SWARM-4");
  assert.deepEqual(dispatched.quote, { code: "TASK-8", taskId: "other", title: "其他实验" });
  assert.equal(running.at(-1).metadata.custom.jwKind, "bot-wake");
  const history = convert([...items, answer("settle", "第二组误差小。")]);
  const reply = history.at(-1).metadata.custom.botTaskReply;
  assert.equal(reply.swarmCode, "SWARM-1");
  assert.deepEqual(reply.quote, { code: "TASK-1", taskId: "parent", title: "误差对比" });
  assert.deepEqual(reply.branches.map(b => b.code), ["TASK-2"]);
  assert.ok(!JSON.stringify(reply).includes("internal"));
});

test("old wakes keep branch links, and a missing answer cannot attach a quote to the next question", () => {
  const old = wake("old");
  assert.equal(convert([old, answer("old", "已核对。")]).at(-1).metadata.custom.botTaskReply.quote.code, "TASK-2");
  const orphan = convert([old, user("new", "新问题"), answer("new", "新回复")]);
  assert.notEqual(orphan[0].metadata?.custom?.jwKind, "bot-wake");
  assert.equal(orphan.at(-1).metadata.custom.botTaskReply, undefined);
});

test("multiple launches keep their branch links without quoting the wrong parent", () => {
  const history = convert([
    user("run", "/swarm 比较"),
    launch("a", [branch], { code: "SWARM-1", parent_task_code: "TASK-1" }),
    launch("b", [{ task_code: "TASK-4" }], { code: "SWARM-2", parent_task_code: "TASK-3" }),
    answer("run", "已派发。"),
  ]);
  const reply = history.at(-1).metadata.custom.botTaskReply;
  assert.deepEqual(reply.branches.map(b => b.code), ["TASK-2", "TASK-4"]);
  assert.equal(reply.quote, undefined);
  assert.equal(reply.swarmCode, undefined);
});
