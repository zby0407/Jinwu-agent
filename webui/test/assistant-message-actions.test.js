import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadActions() {
  const source = fs.readFileSync(
    new URL("../src/lib/assistantMessageActions.ts", import.meta.url),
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

test("LangGraph regeneration allows only tool-free target turns", async () => {
  const { langGraphRegenerationBlockReason } = await loadActions();
  const messages = [
    { id: "u1", type: "human", content: "first prompt" },
    { id: "a1", type: "ai", content: "plain response" },
    { id: "u2", type: "human", content: "second prompt" },
    { id: "a2", type: "ai", content: "tool-free response" },
  ];
  assert.equal(langGraphRegenerationBlockReason(messages, "a2"), null);
  assert.match(
    langGraphRegenerationBlockReason(messages, "a1"),
    /已有新消息/
  );

  const withTool = [
    ...messages.slice(0, 3),
    {
      id: "a3",
      type: "ai",
      tool_calls: [{ id: "call-1", name: "write_file" }],
    },
    { id: "t3", type: "tool", tool_call_id: "call-1" },
    { id: "a4", type: "ai", content: "file written" },
  ];
  assert.match(
    langGraphRegenerationBlockReason(withTool, "a4"),
    /避免重复副作用/
  );
});

test("fork snapshot ends exactly at the selected assistant message", async () => {
  const { findAssistantForkSnapshot } = await loadActions();
  const earlier = {
    values: {
      messages: [
        { id: "u1", type: "human" },
        { id: "a1", type: "ai" },
      ],
    },
    checkpoint: { checkpoint_id: "cp-a1" },
  };
  const later = {
    values: {
      messages: [
        { id: "u1", type: "human" },
        { id: "a1", type: "ai" },
        { id: "u2", type: "human" },
        { id: "a2", type: "ai" },
      ],
    },
    checkpoint: { checkpoint_id: "cp-a2" },
  };
  assert.equal(
    findAssistantForkSnapshot([later, earlier], "a1"),
    earlier
  );
  assert.equal(findAssistantForkSnapshot([later], "a1"), null);
});

test("Wiki candidate payload contains only the selected reply", async () => {
  const { assistantWikiCandidatePayload } = await loadActions();
  const payload = assistantWikiCandidatePayload(
    "thread-1",
    "answer-2",
    "# Selected answer\n\nOnly this reply should be reviewed."
  );
  assert.equal(payload.title, "Selected answer");
  assert.equal(payload.source_ref, "chat:thread-1:answer-2");
  assert.equal(
    payload.content.physical_notes,
    "# Selected answer\n\nOnly this reply should be reviewed."
  );
  assert.equal(payload.content.definition, payload.content.physical_notes);
});

test("Codex regeneration rejects tool turns and accepts plain text", async () => {
  const { codexRegenerationBlockReason } = await loadActions();
  const plain = [
    {
      id: "u1",
      type: "userMessage",
      turnId: "t1",
      content: [{ type: "text", text: "summarize this" }],
    },
    {
      id: "a1",
      type: "agentMessage",
      turnId: "t1",
      phase: "final_answer",
      text: "summary",
    },
  ];
  assert.equal(
    codexRegenerationBlockReason(plain, "a1", { "t1": "completed" }),
    null
  );
  assert.match(
    codexRegenerationBlockReason(plain, "a1", { "t1": "failed" }),
    /完成检查点/
  );

  const withTool = [
    plain[0],
    { type: "commandExecution", id: "cmd", turnId: "t1" },
    plain[1],
  ];
  assert.match(
    codexRegenerationBlockReason(withTool, "a1", { "t1": "completed" }),
    /避免重复副作用/
  );
});
