import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadConverter() {
  const source = fs.readFileSync(
    new URL("../src/lib/codexAssistantMessages.ts", import.meta.url),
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

test("groups consecutive Codex execution items into one assistant trace message", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "userMessage",
      id: "u1",
      content: [{ type: "text", text: "create a file" }],
    },
    { type: "reasoning", id: "r1", summary: ["inspect workspace"] },
    {
      type: "commandExecution",
      id: "cmd1",
      command: "printf hi",
      cwd: "/tmp/work",
      aggregatedOutput: "hi",
      status: "completed",
    },
    { type: "agentMessage", id: "a1", text: "done" },
  ]);

  assert.equal(messages.length, 3);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[1].role, "assistant");
  assert.equal(messages[1].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    messages[1].content.map((part) => part.type),
    ["reasoning", "tool-call"]
  );
  assert.equal(messages[1].content[1].toolName, "commandExecution");
  assert.equal(messages[1].content[1].result.output, "hi");
  assert.equal(messages[2].content[0].text, "done");
});

test("uses streamed assistant text before the agent item completes", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages(
    [{ type: "agentMessage", id: "a1", text: "" }],
    [{ type: "ai", id: "a1", content: "partial answer" }]
  );

  assert.equal(messages.length, 1);
  assert.equal(messages[0].content[0].text, "partial answer");
});

test("marks running tool calls preliminary and omits a result", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "commandExecution",
      id: "cmd1",
      command: "sleep 30",
      cwd: "/tmp/work",
      status: "inProgress",
    },
  ]);

  const part = messages[0].content[0];
  assert.equal(part.type, "tool-call");
  assert.equal(part.isPreliminary, true);
  assert.equal(part.result, undefined);
});


test("keeps streaming command output visible while the tool is still running", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "commandExecution",
      id: "cmd1",
      command: "python collect.py",
      cwd: "/tmp/work",
      aggregatedOutput: "downloaded 3 files\n",
      status: "inProgress",
    },
  ]);

  const part = messages[0].content[0];
  assert.equal(part.type, "tool-call");
  assert.equal(part.isPreliminary, true);
  assert.equal(part.result.output, "downloaded 3 files\n");
});


test("keeps legacy withdrawn-marked user messages visible after the revert migration", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "userMessage",
      id: "u1",
      withdrawn: true,
      content: [{ type: "text", text: "recalled" }],
    },
    { type: "agentMessage", id: "a1", text: "answer" },
  ]);

  assert.deepEqual(messages.map((message) => message.role), ["user", "assistant"]);
  assert.equal(messages[0].content[0].text, "recalled");
  assert.equal(messages[1].content[0].text, "answer");
});


test("collapses Jinwu subagent MCP calls into one subagent trace item", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const startPayload = JSON.stringify({ status: "ok", job_id: "job1", state: "running", agent: "research-agent" });
  const finalPayload = JSON.stringify({
    status: "ok",
    job_id: "job1",
    state: "completed",
    agent: "research-agent",
    progress: [
      { type: "tool_start", name: "web_search", input: "conference site" },
      { type: "tool_end", name: "web_search", output: "5 results" },
    ],
    result: { status: "ok", result: "research conclusion" },
  });
  const messages = codexItemsToThreadMessages([
    {
      type: "mcpToolCall",
      id: "start",
      server: "jw",
      tool: "jw_subagent_start",
      status: "completed",
      arguments: { agent: "research-agent", task: "analyze the reference site", workspace: "/tmp/work" },
      result: { structuredContent: { result: startPayload } },
    },
    {
      type: "mcpToolCall",
      id: "wait",
      server: "jw",
      tool: "jw_subagent_wait",
      status: "completed",
      arguments: { job_id: "job1" },
      result: { structuredContent: { result: finalPayload } },
    },
  ]);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].content.length, 1);
  const part = messages[0].content[0];
  assert.equal(part.toolName, "jwSubagent");
  assert.equal(part.args.agent, "research-agent");
  assert.equal(part.result.state, "completed");
  assert.equal(part.result.progress.length, 2);
  assert.equal(part.result.result.result, "research conclusion");
});


test("collapses native Codex spawn and wait calls into one subagent trace item", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const receiver = "child-thread-1";
  const messages = codexItemsToThreadMessages([
    {
      type: "collabAgentToolCall",
      id: "spawn",
      tool: "spawn_agent",
      receiverThreadIds: [receiver],
      prompt: "JINWU_SPECIALIST:research-agent\nAnalyze the reference site",
      agentsStates: { [receiver]: { status: "pendingInit", message: null } },
      status: "completed",
    },
    {
      type: "collabAgentToolCall",
      id: "wait",
      tool: "wait",
      receiverThreadIds: [receiver],
      agentsStates: { [receiver]: { status: "completed", message: "native result" } },
      status: "completed",
    },
  ]);

  assert.equal(messages.length, 1);
  const part = messages[0].content[0];
  assert.equal(part.toolName, "jwSubagent");
  assert.equal(part.args.agent, "research-agent");
  assert.equal(part.args.task, "Analyze the reference site");
  assert.equal(part.result.state, "completed");
  assert.equal(part.result.result.result, "native result");
});

test("hydrates native child progress independently for multiple receivers", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const childA = "child-a";
  const childB = "child-b";
  const messages = codexItemsToThreadMessages([
    {
      type: "collabAgentToolCall",
      id: "spawn-a",
      tool: "spawnAgent",
      receiverThreadIds: [childA],
      prompt: "JINWU_SPECIALIST:research-agent\nResearch A",
      agentsStates: { [childA]: { status: "pendingInit", message: null } },
      status: "completed",
    },
    {
      type: "collabAgentToolCall",
      id: "spawn-b",
      tool: "spawnAgent",
      receiverThreadIds: [childB],
      prompt: "JINWU_SPECIALIST:scientific-data\nCollect B",
      agentsStates: { [childB]: { status: "pendingInit", message: null } },
      status: "completed",
    },
    {
      type: "collabAgentToolCall",
      id: "wait-both",
      tool: "wait",
      receiverThreadIds: [childA, childB],
      childItemsByThreadId: {
        [childA]: [
          { type: "mcpToolCall", id: "a-tool", tool: "jw_specialist_tool_call", status: "completed", arguments: { tool_name: "think_tool" }, result: "ok" },
        ],
        [childB]: [
          { type: "commandExecution", id: "b-cmd", command: "collect", status: "completed", aggregatedOutput: "done" },
        ],
      },
      agentsStates: {
        [childA]: { status: "completed", message: "result A" },
        [childB]: { status: "completed", message: "result B" },
      },
      status: "completed",
    },
  ]);

  assert.equal(messages.length, 1);
  const first = messages[0].content[0];
  const second = messages[0].content[1];
  assert.equal(first.args.agent, "research-agent");
  assert.equal(second.args.agent, "scientific-data");
  assert.equal(first.result.progress.at(-1).name, "jw_specialist_tool_call");
  assert.equal(second.result.progress.at(-1).name, "shell command");
  assert.equal(first.result.result.result, "result A");
  assert.equal(second.result.result.result, "result B");
});
