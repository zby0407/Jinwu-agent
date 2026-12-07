export type ThreadTitleRuntime = "codex" | "deepagents";

export interface ThreadTitleSnapshot {
  title?: string;
  source?: string;
  status?: string;
  operationId?: string;
  messages?: unknown[];
  modelOverride?: { model?: string; model_provider?: string } | null;
}

export interface ThreadTitlePatch {
  title?: string;
  source?: string;
  status?: string;
  operationId?: string | null;
}

export interface ThreadTitleAdapter {
  requireCrossContextLock?: boolean;
  readMetadata(
    threadId: string,
    runtime: ThreadTitleRuntime
  ): Promise<ThreadTitleSnapshot>;
  readMessages(
    threadId: string,
    runtime: ThreadTitleRuntime
  ): Promise<unknown[]>;
  update(
    threadId: string,
    runtime: ThreadTitleRuntime,
    patch: ThreadTitlePatch,
    options?: {
      claim?: boolean;
      expectedOperationId?: string;
      protectUserTitle?: boolean;
    }
  ): Promise<boolean>;
  generate(
    context: string,
    runtime: ThreadTitleRuntime,
    modelOverride?: ThreadTitleSnapshot["modelOverride"]
  ): Promise<string>;
  newOperationId?: () => string;
}

export class EmptyThreadTitleContextError extends Error {
  constructor() {
    super("空会话还没有可用消息，无法生成标题。");
    this.name = "EmptyThreadTitleContextError";
  }
}

export class ThreadTitleCoordinationUnavailableError extends Error {
  constructor() {
    super("当前浏览器不支持安全的跨标签页标题操作。请改用支持 Web Locks 的浏览器。");
    this.name = "ThreadTitleCoordinationUnavailableError";
  }
}

const MAX_CONTEXT_CHARS = 8_000;
const MAX_TITLE_LENGTH = 32;
const threadLocks = new Map<string, Promise<void>>();

export function supportsThreadTitleCoordination() {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.locks && typeof navigator.locks.request === "function")
  );
}

function withThreadLock<T>(threadId: string, operation: () => Promise<T>) {
  const previous = threadLocks.get(threadId) ?? Promise.resolve();
  let release = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  threadLocks.set(threadId, current);

  const runWithBrowserLock = async (): Promise<T> => {
    if (
      typeof navigator !== "undefined" &&
      navigator.locks &&
      typeof navigator.locks.request === "function"
    ) {
      return await navigator.locks.request(
        `jw-thread-title:${threadId}`,
        { mode: "exclusive" },
        operation
      );
    }
    return await operation();
  };

  return previous
    .catch(() => {})
    .then(runWithBrowserLock)
    .finally(() => {
      release();
      if (threadLocks.get(threadId) === current) threadLocks.delete(threadId);
    });
}

function defaultOperationId() {
  return globalThis.crypto?.randomUUID?.() ??
    `title-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function titleIsUserOwned(snapshot: ThreadTitleSnapshot) {
  return (
    snapshot.source === "user" ||
    (Boolean(snapshot.title?.trim()) &&
      snapshot.source !== "preview" &&
      snapshot.source !== "generated")
  );
}

function currentOperation(snapshot: ThreadTitleSnapshot, operationId: string) {
  return (
    snapshot.operationId === operationId &&
    snapshot.status === "pending"
  );
}

function normalizeGeneratedTitle(title: string) {
  return Array.from(title.trim()).slice(0, MAX_TITLE_LENGTH).join("").trim();
}

export function buildThreadTitleContext(messages: unknown[]) {
  const userTexts = messages
    .filter((message) => {
      if (!message || typeof message !== "object") return false;
      const item = message as { type?: unknown; withdrawn?: unknown };
      return (
        (item.type === "human" || item.type === "user") &&
        item.withdrawn !== true
      );
    })
    .map((message) => {
      const content = (message as { content?: unknown }).content;
      if (typeof content === "string") return content.trim();
      if (!Array.isArray(content)) return "";
      return content
        .map((part) => {
          if (typeof part === "string") return part;
          if (!part || typeof part !== "object") return "";
          const block = part as { type?: unknown; text?: unknown };
          return typeof block.text === "string" &&
            (block.type === "text" || block.type == null)
            ? block.text
            : "";
        })
        .join("")
        .trim();
    })
    .filter(Boolean);

  if (userTexts.length === 0) return "";
  const selected =
    userTexts.length <= 8
      ? userTexts
      : [...userTexts.slice(0, 4), ...userTexts.slice(-4)];
  let context = selected.map((text, index) => `用户消息 ${index + 1}：${text}`).join("\n\n");
  if (context.length > MAX_CONTEXT_CHARS) {
    context = `${context.slice(0, MAX_CONTEXT_CHARS - 1)}…`;
  }
  return context;
}

export function createThreadTitleManager(adapter: ThreadTitleAdapter) {
  const manualInFlight = new Set<string>();
  const operationId = () => adapter.newOperationId?.() ?? defaultOperationId();
  const requireCrossContextLock = () => {
    if (
      adapter.requireCrossContextLock &&
      !supportsThreadTitleCoordination()
    ) {
      throw new ThreadTitleCoordinationUnavailableError();
    }
  };

  async function markFailed(
    threadId: string,
    runtime: ThreadTitleRuntime,
    id: string
  ) {
    try {
      const current = await adapter.readMetadata(threadId, runtime);
      if (!currentOperation(current, id)) return;
      await adapter.update(
        threadId,
        runtime,
        { status: "failed" },
        { expectedOperationId: id, protectUserTitle: true }
      );
    } catch {
      // A title failure must never affect the conversation or erase its fallback.
    }
  }

  async function generateAndSave(
    threadId: string,
    runtime: ThreadTitleRuntime,
    context: string,
    id: string,
    modelOverride: ThreadTitleSnapshot["modelOverride"],
    protectUserTitle: boolean
  ) {
    try {
      const title = normalizeGeneratedTitle(
        await adapter.generate(context.slice(0, MAX_CONTEXT_CHARS), runtime, modelOverride)
      );
      if (!title) throw new Error("模型未生成有效标题。");
      const latest = await adapter.readMetadata(threadId, runtime);
      if (!currentOperation(latest, id)) return false;
      return adapter.update(
        threadId,
        runtime,
        { title, source: "generated", status: "generated" },
        { expectedOperationId: id, protectUserTitle }
      );
    } catch (error) {
      await markFailed(threadId, runtime, id);
      throw error;
    }
  }

  return {
    async rename(
      threadId: string,
      runtime: ThreadTitleRuntime,
      title: string
    ) {
      return withThreadLock(threadId, async () => {
        const id = operationId();
        return adapter.update(threadId, runtime, {
          title: title.trim(),
          source: "user",
          status: "idle",
          operationId: id,
        });
      });
    },

    async automatic(
      threadId: string,
      context: string,
      runtime: ThreadTitleRuntime,
      modelOverride?: ThreadTitleSnapshot["modelOverride"]
    ) {
      if (
        adapter.requireCrossContextLock &&
        !supportsThreadTitleCoordination()
      ) {
        return false;
      }
      if (!context.trim()) return false;
      return withThreadLock(threadId, async () => {
        const current = await adapter.readMetadata(threadId, runtime);
        if (
          titleIsUserOwned(current) ||
          current.status === "pending" ||
          current.status === "generated" ||
          current.status === "failed"
        ) {
          return false;
        }

        const id = operationId();
        const claimed = await adapter.update(
          threadId,
          runtime,
          {
            source: current.source ?? (current.title ? "preview" : undefined),
            status: "pending",
            operationId: id,
          },
          { claim: true }
        );
        if (!claimed) return false;
        try {
          return await generateAndSave(
            threadId,
            runtime,
            context,
            id,
            modelOverride ?? current.modelOverride,
            true
          );
        } catch {
          return false;
        }
      });
    },

    async regenerate(threadId: string, runtime: ThreadTitleRuntime) {
      requireCrossContextLock();
      if (manualInFlight.has(threadId)) return false;
      manualInFlight.add(threadId);
      try {
        return await withThreadLock(threadId, async () => {
          const [current, messages] = await Promise.all([
            adapter.readMetadata(threadId, runtime),
            adapter.readMessages(threadId, runtime),
          ]);
          const context = buildThreadTitleContext(messages);
          if (!context) throw new EmptyThreadTitleContextError();

          const id = operationId();
          await adapter.update(threadId, runtime, {
            status: "pending",
            operationId: id,
          });
          return await generateAndSave(
            threadId,
            runtime,
            context,
            id,
            current.modelOverride,
            false
          );
        });
      } finally {
        manualInFlight.delete(threadId);
      }
    },
  };
}
