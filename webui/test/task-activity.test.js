import assert from "node:assert/strict";
import test from "node:test";
import {
  TASK_ACTIVITY_PREFIX,
  parseTaskActivity,
  swarmHeadline,
} from "../src/lib/taskActivity.ts";

test("parseTaskActivity structures swarm_settled wake payload and sorts branches naturally", () => {
  const payload = {
    kind: "swarm_settled",
    swarm_id: "679d89e0-d747-490e-b511-f2aa26701004",
    code: "SWARM-1",
    title: "JW-FD v2 逐年向前协议下的四方向下一代耀斑预测研究集群",
    goal: "评估并整合四类下一代耀斑预测改进方向",
    progress: {
      total: 4,
      settled: 4,
      running: 0,
      done: 0,
      finished_open: 0,
      failed: 0,
      interrupted: 4,
      canceled: 0,
      superseded: 0,
      all_settled: true,
    },
    branches: [
      {
        branch_key: "c2_low_far_ranking_loss",
        title: "低误报排序损失",
        task_id: "t5",
        task_code: "TASK-5",
        task_status: "in_progress",
        branch_state: "interrupted",
        literature_refs: ["R1", "R2"],
        conclusion: "",
        artifact_count: 0,
      },
      {
        branch_key: "a_oof_mag_embed",
        title: "训练内OOF磁图骨干嵌入",
        task_id: "t2",
        task_code: "TASK-2",
        task_status: "in_progress",
        branch_state: "interrupted",
        literature_refs: ["R13", "R5", "R3", "R1"],
        conclusion: "",
        artifact_count: 0,
      },
    ],
    instruction: "internal prompt that should never appear in UI",
  };

  const parsed = parseTaskActivity(`${TASK_ACTIVITY_PREFIX}\n${JSON.stringify(payload)}`);
  assert.equal(parsed.kind, "swarm_settled");
  assert.equal(parsed.code, "SWARM-1");
  assert.equal(parsed.progress.total, 4);
  assert.equal(parsed.progress.interrupted, 4);
  assert.deepEqual(
    parsed.branches.map((b) => b.taskCode),
    ["TASK-2", "TASK-5"]
  );
  assert.deepEqual(parsed.branches[0].literatureRefs, ["R13", "R5", "R3", "R1"]);
  assert.equal("instruction" in parsed, false);

  assert.deepEqual(swarmHeadline(parsed.progress), {
    label: "4 个分支已中断",
    tone: "warn",
  });
});

test("parseTaskActivity structures task_events payloads with localized labels and states", () => {
  const message =
    '[金乌任务动态]\n{"task_id":"00000000-0000-4000-8000-000000000003","code":"TASK-3","title":"复核太阳风数据处理结果","revision":5,"events":[{"seq":12,"type":"completed","actor":{"kind":"agent"},"data":{}},{"seq":13,"type":"dispatch_updated","data":{"state":"interrupted"}}]}';
  const parsed = parseTaskActivity(message);
  assert.equal(parsed.kind, "task_events");
  assert.equal(parsed.code, "TASK-3");
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.events[0].label, "提交了交付");
  assert.equal(parsed.events[0].actorLabel, "Agent");
  assert.equal(parsed.events[1].label, "运行状态更新");
  assert.equal(parsed.events[1].stateLabel, "已中断");
});

test("parseTaskActivity falls back safely for malformed JSON and unknown object shapes", () => {
  const plain = parseTaskActivity(`${TASK_ACTIVITY_PREFIX}\nnot valid json`);
  assert.equal(plain.kind, "fallback");
  assert.equal(plain.raw, "not valid json");
  assert.equal(plain.prettyJson, null);

  const unknownObj = parseTaskActivity(`${TASK_ACTIVITY_PREFIX}\n{"code":"TASK-9","title":"测试","foo":1}`);
  assert.equal(unknownObj.kind, "fallback");
  assert.equal(unknownObj.code, "TASK-9");
  assert.equal(unknownObj.title, "测试");
  assert.ok(unknownObj.prettyJson?.includes('"foo": 1'));
});
