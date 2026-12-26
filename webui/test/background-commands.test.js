import assert from "node:assert/strict";
import test from "node:test";
import {
  extractCodexBackgroundCommands,
  extractKilledPidsAtIndex,
  extractLangGraphBackgroundCommands,
  extractPidAndLogFromOutput,
  fetchBackgroundProcessSnapshot,
  formatElapsedSeconds,
  isBackgroundShellCommand,
  isDetachedShellCommand,
  mergeBackgroundCommands,
  summarizeCommandName,
  unwrapShellWrapper,
} from "../src/lib/backgroundCommands.ts";

test("isDetachedShellCommand and isBackgroundShellCommand detect background commands accurately", () => {
  assert.equal(isDetachedShellCommand("python train.py > train.log 2>&1 &"), true);
  assert.equal(isDetachedShellCommand("nohup uvicorn app:app --port 8000 &"), true);
  assert.equal(isDetachedShellCommand("setsid ./worker.sh"), true);
  assert.equal(isDetachedShellCommand('tmux new -d -s exp "python run.py"'), true);
  assert.equal(isDetachedShellCommand("screen -dmS s python run.py"), true);

  assert.equal(isBackgroundShellCommand("npm run dev"), true);
  assert.equal(isBackgroundShellCommand("uvicorn jw.http_api.http:app"), true);
  assert.equal(isBackgroundShellCommand("tensorboard --logdir runs"), true);
  assert.equal(isDetachedShellCommand("npm run dev"), false);

  assert.equal(isBackgroundShellCommand("git status && git diff"), false);
  assert.equal(isBackgroundShellCommand("pytest -q"), false);
  assert.equal(isBackgroundShellCommand('echo "a & b"'), false);
  assert.equal(isBackgroundShellCommand("python run.py 2>&1"), false);
  assert.equal(isBackgroundShellCommand("ls -la"), false);
});

test("extractPidAndLogFromOutput parses PID and log path while ignoring /dev/null", () => {
  const first = extractPidAndLogFromOutput(
    'python train.py > /tmp/train.log 2>&1 & echo "PID: $!"',
    "PID: 43210\n"
  );
  assert.deepEqual(first, { pid: 43210, logPath: "/tmp/train.log" });

  const second = extractPidAndLogFromOutput(
    "nohup python serve.py > /dev/null 2>&1 &",
    "[1] 98765\n"
  );
  assert.deepEqual(second, { pid: 98765 });

  const third = extractPidAndLogFromOutput(
    "python run.py & echo $!",
    "54321\n"
  );
  assert.deepEqual(third, { pid: 54321 });
});

test("extractKilledPidsAtIndex extracts integer PIDs from kill invocations", () => {
  assert.deepEqual(extractKilledPidsAtIndex("kill 12345"), [12345]);
  assert.deepEqual(extractKilledPidsAtIndex("kill -9 111 222 && echo done"), [111, 222]);
  assert.deepEqual(extractKilledPidsAtIndex("echo kill 99"), [99]);
});

test("only background commands qualify, regardless of foreground command duration", () => {
  const nowMs = 100_000;
  const items = [
    {
      id: "c-short",
      type: "commandExecution",
      command: "ls -la",
      status: "inProgress",
      startedAtMs: nowMs - 2_000,
    },
    {
      id: "c-daemon",
      type: "commandExecution",
      command: "uvicorn app:app --reload",
      status: "inProgress",
      startedAtMs: nowMs - 1_000,
      aggregatedOutput: "INFO: Uvicorn running\n",
    },
    {
      id: "c-long",
      type: "commandExecution",
      command: "python train.py --epochs 50",
      status: "inProgress",
      startedAtMs: nowMs - 12_000,
      aggregatedOutput: "epoch 1/50\n",
    },
    {
      id: "c-det-alive",
      type: "commandExecution",
      command: 'nohup python worker.py > worker.log 2>&1 & echo "PID: $!"',
      status: "completed",
      exitCode: 0,
      startedAtMs: nowMs - 30_000,
      completedAtMs: nowMs - 29_500,
      aggregatedOutput: "PID: 77777\n",
    },
    {
      id: "c-det-killed",
      type: "commandExecution",
      command: 'nohup python old.py > old.log 2>&1 & echo "PID: $!"',
      status: "completed",
      exitCode: 0,
      startedAtMs: nowMs - 50_000,
      completedAtMs: nowMs - 49_500,
      aggregatedOutput: "PID: 88888\n",
    },
    {
      id: "c-kill",
      type: "commandExecution",
      command: "kill -15 88888",
      status: "completed",
      exitCode: 0,
      startedAtMs: nowMs - 10_000,
      completedAtMs: nowMs - 9_900,
    },
  ];

  const extracted = extractCodexBackgroundCommands(items, { nowMs, activeTurnId: "current" });
  const byId = new Map(extracted.map((item) => [item.id, item]));

  assert.equal(byId.has("codex-live:c-short"), false);
  assert.equal(byId.get("codex-live:c-daemon")?.source, "codex_live");
  assert.equal(byId.get("codex-live:c-daemon")?.status, "running");
  assert.equal(byId.has("codex-live:c-long"), false);

  const alive = byId.get("codex-detached:c-det-alive");
  assert.equal(alive?.status, "running");
  assert.equal(alive?.pid, 77777);
  assert.equal(alive?.logPath, "worker.log");

  const killed = byId.get("codex-detached:c-det-killed");
  assert.equal(killed?.status, "stopped");
  assert.equal(killed?.pid, 88888);
});

test("a cancelled turn or a completed launcher is not proof of a running child", () => {
  const base = { type: "commandExecution", turnId: "current", command: "nohup python run.py &" };
  const items = [
    { ...base, id: "previous", turnId: "old", status: "inProgress" },
    { ...base, id: "no-pid", status: "completed", exitCode: 0 },
    { ...base, id: "cancel", status: "cancelled", aggregatedOutput: "PID: 123" },
    { ...base, id: "error", status: "failed", aggregatedOutput: "PID: 321" },
    { ...base, id: "active", status: "inProgress" },
    { type: "mcpToolCall", id: "tool", tool: "run_in_background", status: "completed", result: "PID: 678" },
  ];
  const running = (activeTurnId, alive) => mergeBackgroundCommands(
    [], extractCodexBackgroundCommands(items, { activeTurnId }), alive
  ).map(item => item.traceId);
  assert.deepEqual(running("current", { 123: true, 321: true }), ["active"]);
  assert.deepEqual(running(null, { 678: true }), ["tool"]);
  assert.deepEqual(running(null, { 678: false }), []);
});

test("extractLangGraphBackgroundCommands detects run_in_background tool calls", () => {
  const messages = [
    {
      role: "assistant",
      tool_calls: [
        {
          id: "tc-1",
          name: "run_in_background",
          args: { command: "python sweep.py", name: "sweep-job" },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: "tc-1",
      content: "Launched PID: 31415 Log: /tmp/sweep.log",
    },
  ];

  const result = extractLangGraphBackgroundCommands(messages);
  assert.equal(result.length, 1);
  assert.equal(result[0].name, "sweep-job");
  assert.equal(result[0].pid, 31415);
  assert.equal(result[0].logPath, "/tmp/sweep.log");
});

test("merged commands require live PIDs and exclude finished processes and their traces", () => {
  const osProcesses = [
    {
      id: "os-1",
      source: "os_process",
      name: "server",
      command: "python server.py",
      pid: 4242,
      status: "running",
      startedAtMs: 2_000,
      outputTail: "ready",
      stoppable: true,
    },
    {
      id: "os-done",
      source: "os_process",
      name: "old-job",
      command: "python done.py",
      pid: 1001,
      status: "exited",
      startedAtMs: 9_000,
      outputTail: "ok",
      stoppable: false,
    },
  ];
  const traceCommands = [
    {
      id: "codex-detached:dup",
      source: "codex_detached",
      name: "server-dup",
      command: "python server.py &",
      pid: 4242,
      status: "running",
      startedAtMs: 2_100,
      outputTail: "",
      stoppable: false,
    },
    {
      id: "codex-detached:other",
      source: "codex_detached",
      name: "worker",
      command: "python worker.py &",
      pid: 5151,
      status: "running",
      startedAtMs: 5_000,
      outputTail: "",
      stoppable: false,
    },
  ];

  traceCommands.push({ ...traceCommands[0], id: "old", pid: 1001 });
  const merged = mergeBackgroundCommands(osProcesses, traceCommands, { 4242: true, 1001: true, 5151: true });
  assert.deepEqual(
    merged.map((item) => item.id),
    ["codex-detached:other", "os-1"]
  );
  assert.deepEqual(mergeBackgroundCommands([], traceCommands, {}), []);
});

test("a snapshot checks every unique PID across the API's 32-PID limit and keeps one process log", async (t) => {
  const pids = Array.from({ length: 65 }, (_, i) => 1000 + i);
  const alive = new Set([1000, 1032, 1064]);
  t.mock.method(globalThis, "fetch", async url => {
    const { searchParams } = new URL(url);
    assert.equal(searchParams.get("thread_id"), "current");
    const batch = searchParams.get("pids").split(",").map(Number).slice(0, 32);
    return Response.json({
      processes: [{ process_id: "job", status: "running", output_tail: searchParams.get("tail_bytes") === "0" ? "" : "output" }],
      pid_alive: Object.fromEntries(batch.map(pid => [pid, alive.has(pid)])),
    });
  });
  const snapshot = await fetchBackgroundProcessSnapshot(
    { deploymentUrl: "http://localhost" },
    { threadId: "current", checkPids: [...pids, 1000, -1], tailBytes: 6000 }
  );
  assert.deepEqual(snapshot.pidAlive, Object.fromEntries(pids.map(pid => [pid, alive.has(pid)])));
  assert.deepEqual(snapshot.processes.map(item => item.outputTail), ["output"]);
});

test("unwrapShellWrapper unwraps bash -lc wrappers and excludes in-command wait fan-out", () => {
  const wrapped =
    `/bin/bash -lc 'cd /workspace && python train.py --lr 1e-4 > train.log 2>&1 & echo "PID: $!"'`;
  assert.equal(
    unwrapShellWrapper(wrapped),
    'cd /workspace && python train.py --lr 1e-4 > train.log 2>&1 & echo "PID: $!"'
  );
  assert.equal(summarizeCommandName(wrapped), "python train.py --lr 1e-4");
  assert.equal(isDetachedShellCommand(wrapped), true);

  assert.equal(
    isDetachedShellCommand("/bin/bash -lc 'python a.py & python b.py & wait'"),
    false
  );
  assert.equal(
    isDetachedShellCommand("/bin/bash -lc 'python a.py & pid=$!; wait $pid'"),
    false
  );
});

test("summarizeCommandName and formatElapsedSeconds produce clean UI strings", () => {
  assert.equal(
    summarizeCommandName('cd /app && CUDA_VISIBLE_DEVICES=0 nohup python train.py --lr 1e-4 > train.log 2>&1 & echo "PID: $!"'),
    "python train.py --lr 1e-4"
  );
  assert.equal(formatElapsedSeconds(0), "00:00");
  assert.equal(formatElapsedSeconds(84), "01:24");
  assert.equal(formatElapsedSeconds(3665), "1h 1m");
});
