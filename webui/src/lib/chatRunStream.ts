import type { Client } from "@langchain/langgraph-sdk";

type RunEvent = { event: string; data: unknown; id?: unknown };
type RunCursor = { id: string; previousId: string; count: number };
type ActiveStream = {
  threadId: string | null;
  runId: string;
  cursor?: RunCursor;
};

function isRouterOutput(event: RunEvent): boolean {
  if (
    (event.event !== "messages" && !event.event.startsWith("messages|")) ||
    !Array.isArray(event.data)
  ) {
    return false;
  }
  // Filter older resumable runs whose server already recorded classifier chunks.
  return event.data[1]?.langgraph_node === "research_router.before_agent";
}

async function* readEvents<T extends RunEvent>(
  events: AsyncIterable<T>,
  activeStream: () => ActiveStream | undefined,
  replay: RunCursor | undefined,
  signal: AbortSignal | undefined
): AsyncGenerator<T> {
  let batchSize = 0;
  let replayRemaining = replay?.count ?? 0;
  for await (const event of events) {
    if (++batchSize === 16) {
      // The SDK notifies React synchronously for each message. Yield a browser
      // task so a buffered SSE replay cannot hit React's nested update limit.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      batchSize = 0;
    }
    signal?.throwIfAborted();

    if (replayRemaining > 0 && event.id === replay?.id) {
      replayRemaining--;
      continue;
    }

    const active = activeStream();
    if (active && typeof event.id === "string" && event.id) {
      const previous = active.cursor;
      active.cursor =
        previous?.id === event.id
          ? { ...previous, count: previous.count + 1 }
          : { id: event.id, previousId: previous?.id ?? "-1", count: 1 };
    }
    if (!isRouterOutput(event)) yield event;
  }
}

export function createChatStreamClient(client: Client): Client {
  // Only this useStream instance has the partial messages these cursors refer
  // to. A remount starts with a fresh client adapter and can replay from zero.
  const scoped: Client = Object.create(client);
  scoped.runs = Object.create(client.runs);
  let active: ActiveStream | undefined;

  scoped.runs.stream = ((
    threadId: string | null,
    assistantId: string,
    options?: Parameters<Client["runs"]["stream"]>[2]
  ) => {
    let submitted: ActiveStream | undefined;
    const payload: NonNullable<typeof options> = {
      ...options,
      onRunCreated(meta) {
        submitted = {
          threadId: meta.thread_id ?? threadId,
          runId: meta.run_id,
        };
        active = submitted;
        options?.onRunCreated?.(meta);
      },
    };
    const events =
      threadId === null
        ? client.runs.stream(null, assistantId, payload)
        : client.runs.stream(threadId, assistantId, payload);
    return readEvents(events, () => submitted, undefined, options?.signal);
  }) as Client["runs"]["stream"];

  scoped.runs.joinStream = (threadId, runId, options) => {
    const request = options instanceof AbortSignal ? { signal: options } : options;
    const id = threadId ?? null;
    if (active?.threadId !== id || active.runId !== runId) {
      active = { threadId: id, runId };
    }
    const joined = active;
    const cursor = joined.cursor;
    // The dev backend can assign one SSE ID to several events in a millisecond.
    // Replay that ID from its predecessor and discard only the processed frames.
    const events = client.runs.joinStream(threadId, runId, {
      ...request,
      lastEventId: cursor?.previousId ?? request?.lastEventId,
    });
    return readEvents(events, () => joined, cursor, request?.signal);
  };

  return scoped;
}
