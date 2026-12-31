import assert from "node:assert/strict";
import test from "node:test";
import {
  detectTaskLink,
  normalizeTaskCode,
  parseTaskLinkHref,
  rehypeTaskLinks,
  splitTaskLinks,
  stripSwarmPrefix,
} from "../src/lib/taskLink.ts";

test("generated labels keep the task and human title without the internal swarm key", () => {
  assert.equal(stripSwarmPrefix("[SWARM-2] 稳健性对比"), "稳健性对比");
  assert.equal(stripSwarmPrefix("[SWARM-2·mean_shift] 平均数变化"), "平均数变化");
  assert.equal(stripSwarmPrefix("TASK-11 [SWARM-2·mean_shift] 平均数变化"), "TASK-11 平均数变化");
  for (const title of ["[SWARM-2]", "[实验] 标题", "复核 [SWARM-2] 的结论"]) {
    assert.equal(stripSwarmPrefix(title), title);
  }
});

test("splitTaskLinks preserves text around multiple references and skips invalid codes", () => {
  const text = "跟进TASK-9、task-02和 TASK 3；subtask-4、/task-5、task-0、TASK-1000000 不跳转";
  const parts = splitTaskLinks(text);
  assert.equal(parts.map(part => part.text).join(""), text);
  assert.deepEqual(parts.filter(part => part.code), [
    { text: "TASK-9", code: "TASK-9" },
    { text: "task-02", code: "TASK-2" },
    { text: "TASK 3", code: "TASK-3" },
  ]);
});

test("normalizeTaskCode, detectTaskLink, and parseTaskLinkHref handle valid and invalid inputs", () => {
  assert.equal(normalizeTaskCode("TASK-2"), "TASK-2");
  assert.equal(normalizeTaskCode("task 2"), "TASK-2");
  assert.equal(normalizeTaskCode("Task 12"), "TASK-12");
  assert.equal(normalizeTaskCode("  task-03  "), "TASK-3");
  assert.equal(detectTaskLink("TASK-5"), "TASK-5");
  assert.equal(detectTaskLink("task-0"), null);
  assert.equal(detectTaskLink("subtask-2"), null);
  assert.equal(detectTaskLink("TASK-2 extra"), null);
  assert.equal(parseTaskLinkHref("#jw-task:TASK-7"), "TASK-7");
  assert.equal(parseTaskLinkHref("#jw-task:task%208"), "TASK-8");
  assert.equal(parseTaskLinkHref("#other:TASK-7"), null);
  assert.equal(parseTaskLinkHref(undefined), null);
});

test("rehypeTaskLinks converts prose and strong task mentions while skipping code, pre, and links", () => {
  const tree = {
    type: "root",
    children: [
      {
        type: "element",
        tagName: "p",
        children: [
          { type: "text", value: "请查看task 4的进展，以及 " },
          {
            type: "element",
            tagName: "strong",
            children: [{ type: "text", value: "TASK-5" }],
          },
          { type: "text", value: " 和 subtask-2 / my_task_2 / /task-2 / task-0 / TASK-2。" },
        ],
      },
      {
        type: "element",
        tagName: "code",
        children: [{ type: "text", value: "TASK-9" }],
      },
      {
        type: "element",
        tagName: "pre",
        children: [{ type: "text", value: "TASK-10" }],
      },
      {
        type: "element",
        tagName: "a",
        properties: { href: "https://example.com" },
        children: [{ type: "text", value: "TASK-11" }],
      },
    ],
  };

  rehypeTaskLinks()(tree);

  const p = tree.children[0];
  assert.equal(p.children[0].type, "text");
  assert.equal(p.children[0].value, "请查看");
  assert.equal(p.children[1].tagName, "a");
  assert.equal(p.children[1].properties.href, "#jw-task:TASK-4");
  assert.equal(p.children[1].children[0].value, "task 4");

  const strong = p.children[3];
  assert.equal(strong.tagName, "strong");
  assert.equal(strong.children[0].tagName, "a");
  assert.equal(strong.children[0].properties.href, "#jw-task:TASK-5");
  assert.equal(strong.children[0].children[0].value, "TASK-5");

  const trailingText = p.children[4];
  assert.equal(trailingText.value, " 和 subtask-2 / my_task_2 / /task-2 / task-0 / ");
  const lastLink = p.children[5];
  assert.equal(lastLink.tagName, "a");
  assert.equal(lastLink.properties.href, "#jw-task:TASK-2");
  assert.equal(lastLink.children[0].value, "TASK-2");

  // code, pre, and existing anchor children remain untouched
  assert.equal(tree.children[1].children[0].type, "text");
  assert.equal(tree.children[2].children[0].type, "text");
  assert.equal(tree.children[3].children[0].type, "text");
});
