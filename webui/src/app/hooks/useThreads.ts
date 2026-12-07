import useSWRInfinite from "swr/infinite";
import type { Thread } from "@langchain/langgraph-sdk";
import { Client } from "@langchain/langgraph-sdk";
import { getConfig } from "@/lib/config";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import {
  createThreadTitleManager,
  type ThreadTitlePatch,
  type ThreadTitleRuntime,
  type ThreadTitleSnapshot,
} from "@/lib/threadTitleOperations";

export interface ThreadItem {
  id: string;
  updatedAt: Date;
  status: Thread["status"];
  title: string;
  description: string;
  assistantId?: string;
  pinned: boolean;
  titleSource?: string;
  titleGenerationStatus?: string;
  /** True when any of the thread's pending interrupts is an `ask_user` —
   *  i.e. the agent is asking the user a question that auto-approve can't
   *  resolve. Used by the sidebar to keep these threads in "Requiring
   *  Attention" even when auto-approve is on. */
  needsUserInput: boolean;
}

const DEFAULT_PAGE_SIZE = 20;

export function useThreads(props: {
  enabled?: boolean;
  status?: Thread["status"];
  limit?: number;
  runtime?: string;
}) {
  const pageSize = props.limit || DEFAULT_PAGE_SIZE;
  const contextRuntime = useRuntimeStatus().agentRuntime;
  const effectiveRuntime = props.runtime ?? contextRuntime;

  return useSWRInfinite(
    (pageIndex: number, previousPageData: ThreadItem[] | null) => {
      if (props.enabled === false || effectiveRuntime == null) return null;

      const config = getConfig();
      const apiKey =
        config?.langsmithApiKey ||
        process.env.NEXT_PUBLIC_LANGSMITH_API_KEY ||
        "";

      if (!config) {
        return null;
      }

      // If the previous page returned no items, we've reached the end
      if (previousPageData && previousPageData.length === 0) {
        return null;
      }

      return {
        kind: "threads" as const,
        pageIndex,
        pageSize,
        deploymentUrl: config.deploymentUrl,
        assistantId: config.assistantId,
        apiKey,
        status: props?.status,
        runtime: effectiveRuntime,
      };
    },
    async ({
      deploymentUrl,
      assistantId,
      apiKey,
      status,
      pageIndex,
      pageSize,
      runtime,
    }: {
      kind: "threads";
      pageIndex: number;
      pageSize: number;
      deploymentUrl: string;
      assistantId: string;
      apiKey: string;
      status?: Thread["status"];
      runtime?: string;
    }) => {
      if (runtime === "codex") {
        const params = new URLSearchParams({
          limit: String(pageSize),
          offset: String(pageIndex * pageSize),
        });
        if (status) params.set("status", status);
        const response = await fetch(
          `${deploymentUrl.replace(/\/+$/, "")}/api/codex/threads/list?${params}`,
          { cache: "no-store" }
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as { threads?: any[] };
        return (payload.threads ?? []).map((row): ThreadItem => ({
          id: String(row.id),
          updatedAt: new Date(Number(row.updatedAt || 0) * 1000),
          status: (row.status || "idle") as Thread["status"],
          title: String(row.title || `任务 ${String(row.id).slice(0, 8)}`),
          description: String(row.description || ""),
          assistantId,
          pinned: row.pinned === true,
          titleSource: typeof row.titleSource === "string" ? row.titleSource : undefined,
          titleGenerationStatus:
            typeof row.titleGenerationStatus === "string"
              ? row.titleGenerationStatus
              : undefined,
          needsUserInput: row.needsUserInput === true,
        }));
      }

      const client = new Client({
        apiUrl: deploymentUrl,
        defaultHeaders: apiKey ? { "X-Api-Key": apiKey } : {},
      });

      // Always scope the thread list to the selected assistant so we never
      // show threads spawned by async sub-agents (e.g. writing-agent,
      // data-analysis-agent) that share the same deployment store.
      //
      // Every thread carries both `graph_id` (the graph name) and
      // `assistant_id` (a deterministic UUID per graph) in its metadata.
      // A deployed UUID is matched against `assistant_id`; a graph name
      // (the local-dev case, e.g. "JW") is matched against
      // `graph_id`.
      const isUUID =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          assistantId
        );
      const metadata = isUUID
        ? { assistant_id: assistantId }
        : { graph_id: assistantId };

      const threads = await client.threads.search({
        limit: pageSize,
        offset: pageIndex * pageSize,
        sortBy: "updated_at" as const,
        sortOrder: "desc" as const,
        status,
        metadata,
        // The default response includes every thread's full state values.
        // Research threads can carry megabytes of messages and private
        // interpreter snapshots, even though the sidebar only needs identity,
        // status, metadata, and interrupts.
        select: [
          "thread_id",
          "updated_at",
          "status",
          "metadata",
          "interrupts",
        ],
      });

      return threads.map((thread): ThreadItem => {
    let title = "未命名研究会话";
        let description = "";

        try {
          if (thread.values && typeof thread.values === "object") {
            const values = thread.values as any;
            const messages: any[] = Array.isArray(values.messages)
              ? values.messages
              : [];
            // Extract readable text from a string OR an array of content blocks
            // (the latter is common for multi-part / attachment messages).
            const textOf = (content: any): string => {
              if (typeof content === "string") return content;
              if (Array.isArray(content))
                return content
                  .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
                  .join("");
              return "";
            };
            const firstHumanMessage = messages.find(
              (m: any) => m.type === "human"
            );
            const humanText = textOf(firstHumanMessage?.content).trim();
            if (humanText) {
              title =
                humanText.slice(0, 50) + (humanText.length > 50 ? "…" : "");
            }
            // Preview = the first AI message that actually has text. Agentic
            // threads often open with tool-call-only AI messages (empty
            // content), so picking the literal first AI message would leave the
            // row blank (looking like an "empty" thread). Also join all text
            // parts rather than just content[0].
            for (const m of messages) {
              if (m?.type !== "ai") continue;
              const t = textOf(m.content).trim();
              if (t) {
                description = t.slice(0, 100);
                break;
              }
            }
            // If the first human message yielded no text (odd/attachment-only
            // shape), fall back to the AI preview so the row isn't an opaque
            // "Untitled Thread".
    if (title === "未命名研究会话" && description) {
              title =
                description.slice(0, 50) + (description.length > 50 ? "…" : "");
            }
          }
        } catch {
          // Fallback to thread ID
      title = `研究会话 ${thread.thread_id.slice(0, 8)}`;
        }

        // A user-set custom title (stored in metadata via rename) always wins.
        const customTitle = (
          thread.metadata as Record<string, unknown> | undefined
        )?.title;
        if (typeof customTitle === "string" && customTitle.trim()) {
          title = customTitle.trim();
        } else if (title === "未命名研究会话") {
          title = `任务 ${thread.thread_id.slice(0, 8)}`;
        }

        const metadata = thread.metadata as
          | Record<string, unknown>
          | undefined;
        // Pinned state is stored in thread metadata (like the custom title),
        // so it persists across reloads/devices via the backend store.
        const pinned =
          (thread.metadata as Record<string, unknown> | undefined)?.pinned ===
          true;

        // Walk `thread.interrupts` (Record<task_id, Interrupt[]>) and flag any
        // value with `type: "ask_user"`. The auto-approver can't resolve those,
        // so the sidebar should keep the row in "Requiring Attention" even when
        // auto-approve is on for the thread.
        let needsUserInput = false;
        const interrupts = thread.interrupts as
          | Record<string, Array<{ value?: unknown }>>
          | undefined;
        if (interrupts && typeof interrupts === "object") {
          for (const list of Object.values(interrupts)) {
            if (!Array.isArray(list)) continue;
            for (const ir of list) {
              const value = ir?.value as { type?: unknown } | undefined;
              if (value && value.type === "ask_user") {
                needsUserInput = true;
                break;
              }
            }
            if (needsUserInput) break;
          }
        }

        return {
          id: thread.thread_id,
          updatedAt: new Date(thread.updated_at),
          status: thread.status,
          title,
          description,
          assistantId,
          pinned,
          titleSource:
            typeof metadata?.title_source === "string"
              ? metadata.title_source
              : undefined,
          titleGenerationStatus:
            typeof metadata?.title_generation_status === "string"
              ? metadata.title_generation_status
              : undefined,
          needsUserInput,
        };
      });
    },
    {
      revalidateFirstPage: true,
      revalidateOnFocus: true,
    }
  );
}

// --- Thread mutations (used by the thread list's rename / delete actions) ---

function makeThreadsClient(): Client | null {
  const config = getConfig();
  if (!config) return null;
  const apiKey =
    config.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  return new Client({
    apiUrl: config.deploymentUrl,
    defaultHeaders: apiKey ? { "X-Api-Key": apiKey } : {},
  });
}

async function codexRuntimeBase(): Promise<string | null> {
  const config = getConfig();
  if (!config) return null;
  const base = config.deploymentUrl.replace(/\/+$/, "");
  try {
    const response = await fetch(`${base}/api/runtime-status`, { cache: "no-store" });
    const runtime = response.ok ? ((await response.json()) as { agentRuntime?: string }) : null;
    return runtime?.agentRuntime === "codex" ? base : null;
  } catch {
    return null;
  }
}

/** Permanently delete a thread. Throws if no deployment is configured. */
export async function deleteThread(id: string): Promise<void> {
  const codexBase = await codexRuntimeBase();
  if (codexBase) {
    const response = await fetch(`${codexBase}/api/codex/threads/${encodeURIComponent(id)}/delete`, { method: "POST" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return;
  }
  const client = makeThreadsClient();
  if (!client) throw new Error("尚未配置金乌部署。" );
  await client.threads.delete(id);
}

async function patchCodexThread(id: string, patch: Record<string, unknown>): Promise<boolean> {
  const codexBase = await codexRuntimeBase();
  if (!codexBase) return false;
  const response = await fetch(`${codexBase}/api/codex/threads/${encodeURIComponent(id)}/metadata`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return true;
}

async function updateThreadMetadata(
  client: Client,
  id: string,
  patch: Record<string, unknown>
): Promise<void> {
  const config = getConfig();
  if (!config) throw new Error("尚未配置金乌部署。");
  const assistantId = config.assistantId;
  const isUUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      assistantId
    );
  const matches = await client.threads.search({
    ids: [id],
    limit: 1,
    metadata: isUUID ? { assistant_id: assistantId } : { graph_id: assistantId },
    select: ["thread_id", "metadata"],
  });
  const thread = matches.find((match) => match.thread_id === id);
  if (!thread) throw new Error("找不到当前 Agent 的会话。");
  const metadata = {
    ...((thread.metadata as Record<string, unknown> | undefined) ?? {}),
    ...patch,
  };
  await client.threads.update(id, { metadata });
}

function titleRuntimeName(runtime: string): ThreadTitleRuntime {
  return runtime === "codex" ? "codex" : "deepagents";
}

function langGraphThreadFilter(assistantId: string) {
  const isUUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      assistantId
    );
  return isUUID ? { assistant_id: assistantId } : { graph_id: assistantId };
}

async function readLangGraphThread(
  id: string,
  includeMessages: boolean
): Promise<{ metadata: Record<string, unknown>; messages: unknown[] }> {
  const config = getConfig();
  const client = makeThreadsClient();
  if (!config || !client) throw new Error("尚未配置金乌部署。");
  const matches = await client.threads.search({
    ids: [id],
    limit: 1,
    metadata: langGraphThreadFilter(config.assistantId),
    select: includeMessages
      ? ["thread_id", "metadata", "values"]
      : ["thread_id", "metadata"],
  });
  const thread = matches.find((match) => match.thread_id === id);
  if (!thread) throw new Error("找不到当前 Agent 的会话。");
  const values = (thread as { values?: { messages?: unknown[] } }).values;
  return {
    metadata:
      (thread.metadata as Record<string, unknown> | undefined) ?? {},
    messages: Array.isArray(values?.messages) ? values.messages : [],
  };
}

function titleModelOverride(
  metadata: Record<string, unknown>,
  runtime: ThreadTitleRuntime
): ThreadTitleSnapshot["modelOverride"] {
  const raw =
    runtime === "codex" ? metadata.modelOverride : metadata.model_override;
  if (raw && typeof raw === "object") {
    const override = raw as { model?: unknown; model_provider?: unknown };
    if (typeof override.model === "string") {
      return {
        model: override.model,
        model_provider:
          typeof override.model_provider === "string"
            ? override.model_provider
            : undefined,
      };
    }
  }
  if (runtime === "codex" && typeof metadata.model === "string") {
    return {
      model: metadata.model,
      model_provider:
        typeof metadata.provider === "string" ? metadata.provider : undefined,
    };
  }
  return null;
}

function mapTitleMetadata(
  raw: Record<string, unknown>,
  runtime: ThreadTitleRuntime
): ThreadTitleSnapshot {
  if (runtime === "codex") {
    return {
      title: typeof raw.title === "string" ? raw.title : undefined,
      source: typeof raw.titleSource === "string" ? raw.titleSource : undefined,
      status:
        typeof raw.titleGenerationStatus === "string"
          ? raw.titleGenerationStatus
          : undefined,
      operationId:
        typeof raw.titleOperationId === "string"
          ? raw.titleOperationId
          : undefined,
      modelOverride: titleModelOverride(raw, runtime),
    };
  }
  return {
    title: typeof raw.title === "string" ? raw.title : undefined,
    source:
      typeof raw.title_source === "string" ? raw.title_source : undefined,
    status:
      typeof raw.title_generation_status === "string"
        ? raw.title_generation_status
        : undefined,
    operationId:
      typeof raw.title_operation_id === "string"
        ? raw.title_operation_id
        : undefined,
    modelOverride: titleModelOverride(raw, runtime),
  };
}

function mapTitlePatch(
  patch: ThreadTitlePatch,
  runtime: ThreadTitleRuntime
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if ("title" in patch) result.title = patch.title;
  if ("source" in patch) {
    result[runtime === "codex" ? "titleSource" : "title_source"] =
      patch.source;
  }
  if ("status" in patch) {
    result[
      runtime === "codex" ? "titleGenerationStatus" : "title_generation_status"
    ] = patch.status;
  }
  if ("operationId" in patch) {
    result[runtime === "codex" ? "titleOperationId" : "title_operation_id"] =
      patch.operationId;
  }
  return result;
}

async function codexTitleMetadata(id: string) {
  const response = await fetch(
    `/be/api/codex/threads/${encodeURIComponent(id)}/metadata`,
    { cache: "no-store" }
  );
  const payload = (await response.json().catch(() => null)) as
    | Record<string, unknown>
    | null;
  if (!response.ok || !payload) {
    throw new Error(
      typeof payload?.error === "string" ? payload.error : "无法读取 Codex 会话。"
    );
  }
  return payload;
}

const threadTitleManager = createThreadTitleManager({
  requireCrossContextLock: true,
  async readMetadata(id, runtime) {
    const raw =
      runtime === "codex"
        ? await codexTitleMetadata(id)
        : (await readLangGraphThread(id, false)).metadata;
    return mapTitleMetadata(raw, runtime);
  },
  async readMessages(id, runtime) {
    if (runtime === "codex") {
      const response = await fetch(
        `/be/api/codex/threads/${encodeURIComponent(id)}`,
        { cache: "no-store" }
      );
      const payload = (await response.json().catch(() => null)) as
        | { messages?: unknown[]; error?: string }
        | null;
      if (!response.ok || !payload) {
        throw new Error(payload?.error || "无法读取 Codex 会话消息。");
      }
      return Array.isArray(payload.messages) ? payload.messages : [];
    }
    return (await readLangGraphThread(id, true)).messages;
  },
  async update(id, runtime, patch, options) {
    const mapped = mapTitlePatch(patch, runtime);
    if (runtime === "codex") {
      const body = {
        ...mapped,
        ...(options?.claim ? { claimTitleGeneration: true } : {}),
        ...(options?.expectedOperationId
          ? { expectedTitleOperationId: options.expectedOperationId }
          : {}),
        ...(options?.protectUserTitle ? { protectUserTitle: true } : {}),
      };
      const response = await fetch(
        `/be/api/codex/threads/${encodeURIComponent(id)}/metadata`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const payload = (await response.json().catch(() => null)) as
        | { applied?: boolean; error?: string }
        | null;
      if (!response.ok || !payload) {
        throw new Error(payload?.error || "无法保存 Codex 会话标题。");
      }
      const applied = payload.applied !== false;
      if (applied && "status" in patch) notifyThreadTitleUpdated();
      return applied;
    }

    const latest = mapTitleMetadata(
      (await readLangGraphThread(id, false)).metadata,
      runtime
    );
    if (
      (options?.claim &&
        (latest.source === "user" ||
          (Boolean(latest.title?.trim()) &&
            latest.source !== "preview" &&
            latest.source !== "generated") ||
          ["pending", "generated", "failed"].includes(latest.status ?? ""))) ||
      (options?.expectedOperationId &&
        (latest.operationId !== options.expectedOperationId ||
          (options.protectUserTitle && latest.source === "user")))
    ) {
      return false;
    }
    const client = makeThreadsClient();
    if (!client) throw new Error("尚未配置金乌部署。");
    await updateThreadMetadata(client, id, mapped);
    if ("status" in patch) notifyThreadTitleUpdated();
    return true;
  },
  async generate(context, runtime, modelOverride) {
    const response = await fetch("/be/api/thread-titles/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context,
        runtime,
        ...(modelOverride?.model ? { model: modelOverride.model } : {}),
        ...(modelOverride?.model_provider
          ? { provider: modelOverride.model_provider }
          : {}),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(35_000),
    });
    const payload = (await response.json().catch(() => null)) as
      | { title?: string; error?: string }
      | null;
    if (!response.ok || !payload || typeof payload.title !== "string") {
      throw new Error(payload?.error || "标题生成暂时不可用。");
    }
    return payload.title;
  },
});

export const THREAD_TITLE_UPDATED_EVENT = "jw:thread-title-updated";

function notifyThreadTitleUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(THREAD_TITLE_UPDATED_EVENT));
  }
}

export async function generateAutomaticThreadTitle(
  id: string,
  context: string,
  runtime: string,
  modelOverride?: ThreadTitleSnapshot["modelOverride"]
): Promise<boolean> {
  const updated = await threadTitleManager.automatic(
    id,
    context,
    titleRuntimeName(runtime),
    modelOverride
  );
  return updated;
}

export async function regenerateThreadTitle(
  id: string,
  runtime: string
): Promise<boolean> {
  const updated = await threadTitleManager.regenerate(
    id,
    titleRuntimeName(runtime)
  );
  return updated;
}

/**
 * Rename a thread by storing a custom title in its metadata. The LangGraph
 * thread PATCH replaces metadata, so read + merge first to preserve graph_id /
 * assistant_id filter keys.
 */
export async function renameThread(
  id: string,
  title: string,
  runtime = "deepagents"
): Promise<void> {
  const updated = await threadTitleManager.rename(
    id,
    titleRuntimeName(runtime),
    title
  );
  if (!updated) throw new Error("会话标题已发生变化，请重新尝试。");
}

/**
 * Pin or unpin a thread by storing a `pinned` flag in its metadata. Preserve
 * the rest of the metadata for the same reason as `renameThread`.
 */
export async function pinThread(id: string, pinned: boolean): Promise<void> {
  if (await patchCodexThread(id, { pinned })) return;
  const client = makeThreadsClient();
  if (!client) throw new Error("尚未配置金乌部署。" );
  await updateThreadMetadata(client, id, { pinned });
}

/**
 * Persist (or clear) the per-thread model override. Pass `null` to remove the
 * key so the thread reverts to the deployment-default model. Reads on
 * subsequent runs flow through `useChat` → `stream.submit({ config: ... })`,
 * which the backend's `configurable_model` middleware resolves per request.
 */
export async function setThreadModelOverride(
  id: string,
  override: { model: string; model_provider?: string } | null
): Promise<void> {
  if (await patchCodexThread(id, { modelOverride: override })) return;
  const client = makeThreadsClient();
  if (!client) throw new Error("尚未配置金乌部署。" );
  // Passing `null` here keeps the key present in metadata but explicitly
  // un-set, which matches how langgraph treats absence-vs-null in the
  // configurable middleware (`getattr(cfg, "model", None)` accepts both).
  await updateThreadMetadata(client, id, { model_override: override });
}

// Strip characters that are unsafe in filenames on Windows/macOS/Linux, then
// collapse whitespace. Keep this lenient — we just need a valid filename, not
// a slug.
function slugifyForFilename(input: string): string {
  return (
    input
      // Stripping control chars is the point — silence the lint rule.
      // eslint-disable-next-line no-control-regex
      .replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 80)
  );
}

/**
 * Download the full thread state as JSON. We fetch via `client.threads.get`
 * which returns the thread plus its current `values` (every message including
 * tool calls, sub-agent output, and assistant thinking) — i.e. everything the
 * backend has, suitable for debugging.
 */
export async function exportThread(
  id: string,
  filenameHint?: string
): Promise<void> {
  let thread: unknown;
  const codexBase = await codexRuntimeBase();
  if (codexBase) {
    const response = await fetch(`${codexBase}/api/codex/threads/${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    thread = await response.json();
  } else {
    const client = makeThreadsClient();
    if (!client) throw new Error("尚未配置金乌部署。" );
    thread = await client.threads.get(id);
  }
  const blob = new Blob([JSON.stringify(thread, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const safeName =
    (filenameHint && slugifyForFilename(filenameHint)) ||
    `thread-${id.slice(0, 8)}`;
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Defer URL revocation a tick so Safari/Firefox finish the download trigger.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
