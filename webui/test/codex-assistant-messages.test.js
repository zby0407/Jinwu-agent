import assert from "node:assert/strict";
import test from "node:test";

async function loadConverter() {
  return import("../src/lib/codexAssistantMessages.ts");
}

const taskHeader = "请处理以下任务，并把进度和最终结果写回任务卡片。\n\n任务上下文 JSON\n";
const dispatch = {
  task_id: "task-id", code: "TASK-12", dispatch_id: "run-id", workspace: "/private/run",
  title: "[SWARM-2·median] 计算中位数",
  description: [
    "# 并行研究集群 SWARM-2 — 分支 `median`", "",
    "**研究总目标**：比较 {2, 4, 6} 的统计量。", "**本分支题目**：计算中位数",
    "**所属课题**：`default`（完整课题章程与置顶基准由运行环境按会话冻结前缀自动注入）",
    "**探索角度**：只算中位数。", "", "## 交付", "- 说明差值方向。",
  ].join("\n"),
  instructions: "本任务是并行研究集群 SWARM-2 的分支 `median`。请附上计算过程。",
  network: false, inputs: ["inputs/数据.csv"], project_context_digest: "internal-digest",
};

test("a dispatch opens a turn as 金乌 bot and keeps only the readable task in copies and references", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const prompt = taskHeader + JSON.stringify(dispatch, null, 2) + "\n\n请先调用 jw_task_get 读取最新任务。";
  const items = [
    { type: "userMessage", id: "u", turnId: "run", content: [{ type: "text", text: prompt }] },
    { type: "commandExecution", id: "c", command: "check" },
    { type: "agentMessage", id: "a", phase: "final_answer", text: "已完成" },
    { type: "userMessage", id: "next", content: "再核对一次" },
  ];
  for (const runId of ["run", null]) {
    const [first, trace, answer, next] = codexItemsToThreadMessages(items, [], runId);
    assert.equal(first.role, "assistant");
    assert.equal(first.metadata.custom.jwKind, "task-dispatch");
    assert.equal(first.metadata.custom.dispatch.taskId, "task-id");
    assert.equal(first.status.type, "complete");
    const text = first.content[0].text;
    assert.match(text, /^TASK-12 计算中位数\n\nSWARM-2 · 课题 default · 离线执行/);
    assert.match(text, /数据\.csv/);
    assert.match(text, /\{2, 4, 6\} 的统计量。\n\n\*\*探索角度/);
    assert.match(text, /说明差值方向。\n\n## 派发要求\n\n请附上计算过程。/);
    assert.doesNotMatch(text, /task-id|run-id|private|digest|任务上下文|jw_task|本分支题目|median|自动注入/);
    assert.equal(trace.metadata.custom.jwKind, "codex-trace");
    assert.equal(answer.content[0].text, "已完成");
    assert.equal(next.role, "user");
    assert.equal(items[0].content[0].text, prompt);
  }
});

test("only valid dispatch envelopes change speaker, leaving ordinary JSON and examples editable", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const ordinary = { ...dispatch, title: "核对数据", description: "原样保留\n\n## 实验", instructions: "", network: true };
  const json = JSON.stringify(ordinary);
  const convert = text => codexItemsToThreadMessages([{ type: "userMessage", id: "u", content: text }])[0];
  const task = convert((taskHeader + json).replaceAll("\n", "\r\n")).metadata.custom.dispatch;
  assert.equal(task.body, ordinary.description);
  assert.equal(task.context, "允许联网");
  for (const text of [json, "看看这个示例\n" + taskHeader + json, taskHeader + "{", taskHeader + "null",
    taskHeader + JSON.stringify({ ...ordinary, dispatch_id: null }), taskHeader + json + "\n我想改一下"]) {
    assert.equal(convert(text).role, "user");
    assert.equal(convert(text).content[0].text, text);
  }
});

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


test("preserves MCP arguments as visible tool input", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "mcpToolCall",
      id: "mcp1",
      server: "jw",
      tool: "jw_data_sources_list",
      status: "completed",
      arguments: { includeDisabled: false, filter: { kind: "literature" } },
      result: { content: [{ type: "text", text: "ok" }] },
    },
  ]);

  const part = messages[0].content[0];
  assert.equal(part.type, "tool-call");
  assert.deepEqual(part.args, {
    includeDisabled: false,
    filter: { kind: "literature" },
  });
  assert.equal(part.argsText, JSON.stringify(part.args));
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

test("folds commentary agent messages into the execution trace and keeps only the final answer visible", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "userMessage",
      id: "u1",
      content: [{ type: "text", text: "make a chart" }],
    },
    {
      type: "agentMessage",
      id: "a-commentary",
      phase: "commentary",
      text: "I will inspect the data first.",
    },
    {
      type: "commandExecution",
      id: "cmd1",
      command: "python chart.py",
      status: "completed",
      aggregatedOutput: "wrote chart.png",
    },
    {
      type: "agentMessage",
      id: "a-final",
      phase: "final_answer",
      text: "Done — the chart is ready.",
      completedAtMs: 10,
    },
  ]);

  assert.equal(messages.length, 3);
  assert.equal(messages[1].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    messages[1].content.map((part) => part.type),
    ["text", "tool-call"]
  );
  assert.equal(messages[1].content[0].text, "I will inspect the data first.");
  assert.equal(messages[2].content[0].text, "Done — the chart is ready.");
  assert.equal(
    messages.some((message) =>
      message.content.some(
        (part) => part.type === "text" && part.text === "I will inspect the data first." && message.metadata.custom.jwKind !== "codex-trace"
      )
    ),
    false
  );
});

test("infers the trailing unphased agent message as the visible answer in legacy threads", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages([
    {
      type: "userMessage",
      id: "u1",
      content: [{ type: "text", text: "run task" }],
    },
    { type: "agentMessage", id: "a-progress", text: "Working on it." },
    {
      type: "commandExecution",
      id: "cmd1",
      command: "python run.py",
      status: "completed",
    },
    { type: "agentMessage", id: "a-final", text: "Finished." },
  ]);

  assert.equal(messages.length, 3);
  assert.equal(messages[1].metadata.custom.jwKind, "codex-trace");
  assert.equal(messages[1].content[0].text, "Working on it.");
  assert.equal(messages[2].content[0].text, "Finished.");
});

test("converts Codex imageView items into native image parts", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const path = "/Users/me/project/runs/run_1/outputs/lightcurve.png";
  const messages = codexItemsToThreadMessages([
    { type: "imageView", id: "img1", path },
  ]);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].metadata.custom.jwKind, "codex-trace");
  const part = messages[0].content[0];
  assert.equal(part.type, "data");
  assert.equal(part.name, "jw-image");
  assert.equal(part.data.path, path);
  assert.equal(part.data.filename, "lightcurve.png");
});

test("surfaces active-turn commentary as standalone messages outside the trace", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const items = [
    {
      type: "userMessage",
      id: "u1",
      content: [{ type: "text", text: "make a chart" }],
    },
    {
      type: "commandExecution",
      id: "cmd1",
      turnId: "turn-1",
      command: "python prepare.py",
      status: "completed",
      aggregatedOutput: "ok",
    },
    {
      type: "agentMessage",
      id: "a-commentary",
      turnId: "turn-1",
      phase: "commentary",
      text: "Data ready, plotting now.",
    },
    {
      type: "commandExecution",
      id: "cmd2",
      turnId: "turn-1",
      command: "python plot.py",
      status: "completed",
      aggregatedOutput: "wrote chart.png",
    },
    {
      type: "agentMessage",
      id: "a-final",
      turnId: "turn-1",
      phase: "final_answer",
      text: "Done — the chart is ready.",
      completedAtMs: 10,
    },
  ];

  const streaming = codexItemsToThreadMessages(items, [], "turn-1");
  assert.equal(streaming.length, 5);
  assert.equal(streaming[1].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    streaming[1].content.map((part) => part.type),
    ["tool-call"]
  );
  const update = streaming[2];
  assert.equal(update.metadata.custom.jwKind, "codex-update");
  assert.equal(update.role, "assistant");
  assert.equal(update.content[0].text, "Data ready, plotting now.");
  assert.equal(streaming[3].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    streaming[3].content.map((part) => part.type),
    ["tool-call"]
  );
  assert.equal(streaming[3].content[0].toolName, "commandExecution");
  assert.equal(streaming[4].content[0].text, "Done — the chart is ready.");

  // Once the turn settles (no active run), the same items fold back into one
  // trace in original order — commentary included.
  const settled = codexItemsToThreadMessages(items, [], null);
  assert.equal(settled.length, 3);
  assert.equal(settled[1].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    settled[1].content.map((part) => part.type),
    ["tool-call", "text", "tool-call"]
  );
  assert.equal(settled[1].content[1].text, "Data ready, plotting now.");
});

test("keeps commentary inside the trace when its turn is not the active one", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const messages = codexItemsToThreadMessages(
    [
      {
        type: "agentMessage",
        id: "a-commentary",
        turnId: "turn-old",
        phase: "commentary",
        text: "Earlier turn narration.",
      },
      {
        type: "commandExecution",
        id: "cmd1",
        turnId: "turn-old",
        command: "python plot.py",
        status: "completed",
      },
    ],
    [],
    "turn-new"
  );

  assert.equal(messages.length, 1);
  assert.equal(messages[0].metadata.custom.jwKind, "codex-trace");
  assert.deepEqual(
    messages[0].content.map((part) => part.type),
    ["text", "tool-call"]
  );
});

test("extractCodexSubAgentRuns extracts both native and MCP sub-agent runs with status and progress", async () => {
  const { extractCodexSubAgentRuns } = await loadConverter();
  const childId = "child-thread-42";
  const startPayload = JSON.stringify({
    status: "ok",
    job_id: "job-99",
    state: "running",
    agent: "data-analyst",
  });
  const runs = extractCodexSubAgentRuns([
    {
      type: "collabAgentToolCall",
      id: "spawn-1",
      tool: "spawnAgent",
      receiverThreadIds: [childId],
      prompt: "JINWU_SPECIALIST:literature-reviewer\nSummarize flare papers",
      agentsStates: { [childId]: { status: "running", message: null } },
      status: "completed",
      startedAtMs: 1000,
    },
    {
      type: "collabAgentToolCall",
      id: "wait-1",
      tool: "wait",
      receiverThreadIds: [childId],
      childItemsByThreadId: {
        [childId]: [
          {
            type: "commandExecution",
            id: "c1",
            command: "ls papers",
            status: "completed",
            aggregatedOutput: "paper1.pdf",
          },
        ],
      },
      agentsStates: {
        [childId]: { status: "completed", message: "Found 3 key papers." },
      },
      status: "completed",
      completedAtMs: 4500,
    },
    {
      type: "mcpToolCall",
      id: "mcp-start",
      server: "jw",
      tool: "jw_subagent_start",
      status: "completed",
      arguments: { agent: "data-analyst", task: "Plot lightcurve" },
      result: { structuredContent: { result: startPayload } },
      startedAtMs: 5000,
    },
  ]);

  assert.equal(runs.length, 2);
  assert.equal(runs[0].id, `native-subagent-${childId}`);
  assert.equal(runs[0].agent, "literature-reviewer");
  assert.equal(runs[0].task, "Summarize flare papers");
  assert.equal(runs[0].status, "completed");
  assert.equal(runs[0].native, true);
  assert.equal(runs[0].startedAtMs, 1000);
  assert.equal(runs[0].completedAtMs, 4500);
  assert.equal(runs[0].toolCount, 1);
  assert.equal(runs[0].resultText, "Found 3 key papers.");

  assert.equal(runs[1].id, "jw-subagent-job-99");
  assert.equal(runs[1].agent, "data-analyst");
  assert.equal(runs[1].task, "Plot lightcurve");
  assert.equal(runs[1].status, "running");
  assert.equal(runs[1].native, false);
});

test("keeps the original chat order and each speaker when reopening a collaborative turn", async () => {
  const { codexItemsToThreadMessages } = await loadConverter();
  const items = [
    { type: "userMessage", id: "question", content: "比较研究进展" },
    { type: "agentMessage", id: "intro", phase: "commentary", text: "我请文献核对。" },
    { type: "commandExecution", id: "check", command: "check", status: "completed" },
    { type: "collabAgentToolCall", id: "spawn", tool: "spawnAgent", receiverThreadIds: ["papers"],
      prompt: "JINWU_SPECIALIST:research-agent\n金乌邀请 @文献\n核对证据" },
    { type: "collabAgentToolCall", id: "wait", tool: "wait", receiverThreadIds: ["papers"],
      agentsStates: { papers: { status: "completed", message: "已核对。" } } },
    { type: "agentMessage", id: "summary", phase: "final_answer", text: "汇总" },
    { type: "userMessage", id: "next", content: "谢谢" },
    { type: "agentMessage", id: "answer", phase: "final_answer", text: "不客气" },
  ];
  const messages = codexItemsToThreadMessages(items);
  assert.deepEqual(messages.map(m => m.metadata?.custom?.jwKind), [
    undefined, "codex-update", "codex-trace", "codex-experts", undefined, undefined, undefined,
  ]);
  assert.deepEqual(messages.map(m => !!m.metadata?.custom?.groupChat), [true,true,true,true,true,false,false]);
  assert.equal(messages[3].content[0].result.result.result, "已核对。");
  assert.deepEqual(messages[2].content.map(p => p.toolName), ["commandExecution"]);
  const bot = codexItemsToThreadMessages(items, [], null, { turnStatuses: {}, waiting: false });
  assert.ok(bot.every(m => !m.metadata?.custom?.groupChat));
});

test("partial waits, failures and close receipts cannot misattribute another expert's words", async () => {
  const { extractCodexSubAgentRuns } = await loadConverter();
  const spawn = { type: "collabAgentToolCall", id: "invite", tool: "spawnAgent",
    prompt: "JINWU_SPECIALIST:research-agent\n金乌邀请 @文献\n核对", receiverThreadIds: ["a", "b"] };
  const wait = { ...spawn, id: "wait", tool: "wait", agentsStates: { b: { status: "completed", message: "B 的结论" } } };
  const [a,b] = extractCodexSubAgentRuns([spawn,wait]);
  assert.equal(a.status, "running");
  assert.equal(a.resultText, "");
  assert.equal(b.resultText, "B 的结论");
  const close = { ...wait, id: "close", tool: "closeAgent",
    agentsStates: { b: { status: "shutdown" }, a: { status: "errored", message: "任务中断" } } };
  const [stopped,done] = extractCodexSubAgentRuns([spawn,wait,close]);
  assert.equal(stopped.status, "failed");
  assert.equal(stopped.resultText, "");
  assert.equal(done.status, "completed");
  assert.equal(done.resultText, "B 的结论");
  const [hydrated] = extractCodexSubAgentRuns([{ ...spawn, childItemsByThreadId: {
    a: [{type: "agentMessage", phase: "final_answer", text: "已返回", completedAtMs: 42}]
  }}]);
  assert.equal(hydrated.status, "completed");
  assert.equal(hydrated.resultText, "已返回");
});
