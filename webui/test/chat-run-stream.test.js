import assert from "node:assert/strict";
import test from "node:test";

import { createChatStreamClient } from "../src/lib/chatRunStream.ts";

test("chat stream resumes within a shared event ID and hides only router output", async () => {
  const chunk = (id, content, node = "model") => ({
    id,
    event: "messages",
    data: [{ content }, { langgraph_node: node }],
  });
  const frames = [
    chunk("1000-0", "内部路由", "research_router.before_agent"),
    chunk("1001-0", "一"),
    chunk("1001-0", "二"),
    chunk("1001-0", '{"result":"三"}'),
    chunk("1002-0", "四"),
  ];
  const cursors = [];
  const client = {
    runs: {
      async *stream(threadId, _assistantId, options) {
        options.onRunCreated({ thread_id: threadId, run_id: "run" });
        yield* frames.slice(0, 3);
      },
      async *joinStream(_threadId, _runId, { lastEventId }) {
        cursors.push(lastEventId);
        yield* frames.filter(({ id }) => id > lastEventId);
      },
    },
  };
  const chat = createChatStreamClient(client);
  const received = [];
  for await (const event of chat.runs.stream("thread", "JW")) {
    received.push(event.data[0].content);
  }
  assert.deepEqual(received, ["一", "二"]);
  for await (const event of chat.runs.joinStream("thread", "run", { lastEventId: "-1" })) {
    received.push(event.data[0].content);
  }
  assert.deepEqual(cursors, ["1000-0"]);
  assert.deepEqual(received, ["一", "二", '{"result":"三"}', "四"]);
});
