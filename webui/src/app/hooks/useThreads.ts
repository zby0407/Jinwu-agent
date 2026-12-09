import useSWRInfinite from "swr/infinite";
import type { Thread } from "@langchain/langgraph-sdk";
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
      if (props.enabled === false || effectiveRuntime !== "codex") return null;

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

      return [];
    },
    {
      revalidateFirstPage: true,
      revalidateOnFocus: true,
    }
  );
}

// --- Thread mutations (used by the thread list's rename / delete actions) ---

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
  throw new Error("Codex 服务尚未就绪。");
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

function titleRuntimeName(_runtime: string): ThreadTitleRuntime {
  return "codex";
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
    return mapTitleMetadata(await codexTitleMetadata(id), runtime);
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
    throw new Error("旧版历史仅支持只读浏览。");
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

    throw new Error("旧版历史仅支持只读浏览。");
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
  runtime = "codex"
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
  throw new Error("Codex 服务尚未就绪。");
}

/**
 * Persist (or clear) the per-thread model override. Pass `null` to remove the
 * key so the thread reverts to the deployment-default model.
 */
export async function setThreadModelOverride(
  id: string,
  override: { model: string; model_provider?: string } | null
): Promise<void> {
  if (await patchCodexThread(id, { modelOverride: override })) return;
  throw new Error("Codex 服务尚未就绪。");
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
 * Download the full Codex thread snapshot as JSON.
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
    throw new Error("Codex 服务尚未就绪。");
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
