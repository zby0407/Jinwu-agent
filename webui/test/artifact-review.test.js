import assert from "node:assert/strict";
import test from "node:test";
import { locateExcerpt, parseReview } from "../src/app/components/artifacts/artifactReview.ts";

const doc = {
  id: "A1", key: "task:r1", kind: "result", code: "TASK-12",
  versions: [{ title: "结果分析 · 中位数", author: "金乌", body: "" }],
};
const docs = new Map([[doc.id, doc]]);
const old = "结果批注（TASK-12 · A1 · v1 · 结果分析 · 中位数 · 金乌）\n\n1. 原文\n> 变化前\n> 变化后\n\n评论\n请复核\n\n单位也需要标注。";

test("old and new annotation bodies preserve multiline excerpts and feedback", () => {
  const raw = old + "\n\n2. 原文（位置 0）\n> 变化前\n\n评论\n补充对照组";
  const notes = parseReview(raw.replaceAll("\n", "\r\n"), "response-1", docs, "sent");
  assert.deepEqual(notes[0], {
    docKey: "task:r1", ref: { id: "A1", version: 1 }, number: 1, id: "response-1:1",
    quote: "变化前\n变化后", text: "请复核\n\n单位也需要标注。", status: "sent", offset: undefined,
  });
  assert.equal(notes[1].offset, 0);
  assert.equal(notes[1].text, "补充对照组");
  assert.notEqual(notes[1].id, notes[0].id);
});

test("local plan revisions without a task code can carry annotations", () => {
  const plan = { ...doc, kind: "plan", code: undefined, versions: [...doc.versions, { title: "本地方案", author: "你" }] };
  const raw = "方案批注（A1 · v2 · 本地方案 · 你）\n\n1. 原文（位置 7）\n> 研究对象\n\n评论\n限定范围";
  const [note] = parseReview(raw, "m2", new Map([["A1", plan]]), "queued");
  assert.equal(note.ref.version, 2);
  assert.equal(note.status, "queued");
  assert.equal(note.offset, 7);
});

test("unrelated text, malformed reviews and different sources stay plain", () => {
  for (const message of ["说明\n" + old, old.replace("1. 原文", "2. 原文"), old.replace("评论", "示例"),
    old.replace("TASK-12", "TASK-8"), old.replace("v1", "v2"), old.replace("中位数", "均值"),
    old.replace("结果批注", "方案批注"), old.replace("A1", "A2")]) {
    assert.equal(parseReview(message, "m", docs, "sent"), undefined);
  }
});

test("quoted content is verified even when an offset is provided", () => {
  const content = "前为6后为6前为6";
  assert.deepEqual(locateExcerpt(content, "前为 6", 6), [6, 9]);
  assert.deepEqual(locateExcerpt(content, "后\n为 6", 0), [3, 6]);
  assert.equal(locateExcerpt(content, "前为6"), undefined);
  assert.equal(locateExcerpt(content, "不存在", 1), undefined);
});
