import { useEffect } from "react";
import useSWRInfinite from "swr/infinite";
import { getConfig } from "@/lib/config";
import { useRuntimeStatus } from "@/providers/ClientProvider";
import { isSubscription, codexFetch } from "@/lib/chatgpt";
import {
  createThreadTitleManager,
  type ThreadTitlePatch,
  type ThreadTitleRuntime,
  type ThreadTitleSnapshot,
} from "@/lib/threadTitleOperations";

export interface ThreadItem {
  id: string;
  updatedAt: Date;
  status: ThreadStatus;
  title: string;
  description: string;
  assistantId?: string;
  pinned: boolean;
  titleSource?: string;
  titleGenerationStatus?: string;
  /** Working-directory path the Codex thread is bound to, when known.
   *  Used to show which project workspace a thread belongs to. */
  cwd?: string;
  /** True when any of the thread's pending interrupts is an `ask_user` —
   *  i.e. the agent is asking the user a question that auto-approve can't
   *  resolve. Used by the sidebar to keep these threads in "Requiring
   *  Attention" even when auto-approve is on. */
  needsUserInput: boolean;
  kind: "chat" | "cron" | "bot";
}

type ThreadStatus = "idle" | "busy" | "interrupted" | "error";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export function useThreads(props: {
  enabled?: boolean;
  status?: ThreadStatus;
  limit?: number;
  loadAll?: boolean;
  untilThreadId?: string;
  watchTitles?: boolean;
  runtime?: string;
}) {
  const pageSize = props.loadAll ? MAX_PAGE_SIZE : props.limit || DEFAULT_PAGE_SIZE;
  const contextRuntime = useRuntimeStatus().agentRuntime;
  const effectiveRuntime = props.runtime ?? contextRuntime;
  const enabled = props.enabled !== false && effectiveRuntime === "codex";

  const threads = useSWRInfinite(
    (pageIndex: number, previousPageData: ThreadItem[] | null) => {
      if (!enabled) return null;

      const config = getConfig();
      if (!config) {
        return null;
      }

      if (previousPageData && previousPageData.length < pageSize) {
        return null;
      }

      return {
        kind: "threads" as const,
        loadAll: props.loadAll,
        pageIndex,
        pageSize,
        deploymentUrl: config.deploymentUrl,
        assistantId: config.assistantId,
        status: props?.status,
        runtime: effectiveRuntime,
      };
    },
    async ({
      deploymentUrl,
      assistantId,
      status,
      pageIndex,
      pageSize,
    }: {
      kind: "threads";
      pageIndex: number;
      pageSize: number;
      deploymentUrl: string;
      assistantId: string;
      status?: ThreadStatus;
      runtime?: string;
    }) => {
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
        status: (row.status || "idle") as ThreadStatus,
        title: String(row.title || `任务 ${String(row.id).slice(0, 8)}`),
        description: String(row.description || ""),
        assistantId,
        pinned: row.pinned === true,
        titleSource: typeof row.titleSource === "string" ? row.titleSource : undefined,
        titleGenerationStatus:
          typeof row.titleGenerationStatus === "string"
            ? row.titleGenerationStatus
            : undefined,
        cwd: typeof row.cwd === "string" ? row.cwd : undefined,
        needsUserInput: row.needsUserInput === true,
        kind: row.kind === "bot" || row.kind === "cron" ? row.kind : "chat",
      }));
    },
    {
      revalidateFirstPage: true,
      revalidateOnFocus: true,
    }
  );

  const { data, size, setSize, isValidating, error, mutate } = threads;
  // The header and history share a cache unless the sidebar uses a different
  // sort or status filter. Refresh each query only once per title change.
  useEffect(() => {
    if (!enabled || !props.watchTitles) return;
    const historyKey = JSON.stringify([props.loadAll, pageSize, props.status]);
    const refresh = (event: Event) => {
      const refreshed = (event as CustomEvent<Set<string>>).detail;
      if (refreshed?.has(historyKey)) return;
      refreshed?.add(historyKey);
      void mutate();
    };
    window.addEventListener(THREAD_TITLE_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(THREAD_TITLE_UPDATED_EVENT, refresh);
  }, [enabled, props.watchTitles, props.loadAll, pageSize, props.status, mutate]);

  // The list API paginates globally. A project's eighth thread can be on
  // any later page, so fill grouped views progressively in full-size batches.
  useEffect(() => {
    if (!props.loadAll || isValidating || error || data?.length !== size) return;
    const last = data.at(-1);
    if (last?.length !== pageSize) return;
    // The header shares the sidebar cache, but doesn't need the remaining history.
    if (props.untilThreadId && data.some(page => page.some(t => t.id === props.untilThreadId))) return;
    // Stop if a server ignores the offset and repeats a full page.
    if (last[0].id === data.at(-2)?.[0]?.id) return;
    void setSize(size + 1);
  }, [props.loadAll, props.untilThreadId, pageSize, data, size, setSize, isValidating, error]);

  return threads;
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
    const response = await codexFetch(`${codexBase}/api/codex/threads/${encodeURIComponent(id)}/delete`,
      { method: "POST" }, ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return;
  }
  throw new Error("Codex 服务尚未就绪。");
}

async function patchCodexThread(id: string, patch: Record<string, unknown>): Promise<boolean> {
  const codexBase = await codexRuntimeBase();
  if (!codexBase) return false;
  const response = await codexFetch(`${codexBase}/api/codex/threads/${encodeURIComponent(id)}/metadata`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }, isSubscription((patch.modelOverride as { model_provider?: string } | null)?.model_provider));
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || `HTTP ${response.status}`);
  return true;
}

function titleRuntimeName(_runtime: string): ThreadTitleRuntime {
  return "codex";
}

function titleModelOverride(
  metadata: Record<string, unknown>
): ThreadTitleSnapshot["modelOverride"] {
  const raw = metadata.modelOverride;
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
  if (typeof metadata.model === "string") {
    return {
      model: metadata.model,
      model_provider:
        typeof metadata.provider === "string" ? metadata.provider : undefined,
    };
  }
  return null;
}

function mapTitleMetadata(raw: Record<string, unknown>): ThreadTitleSnapshot {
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
    modelOverride: titleModelOverride(raw),
  };
}

function mapTitlePatch(patch: ThreadTitlePatch): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if ("title" in patch) result.title = patch.title;
  if ("source" in patch) {
    result.titleSource = patch.source;
  }
  if ("status" in patch) {
    result.titleGenerationStatus = patch.status;
  }
  if ("operationId" in patch) {
    result.titleOperationId = patch.operationId;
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
  async readMetadata(id) {
    return mapTitleMetadata(await codexTitleMetadata(id));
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
    throw new Error("仅支持读取 Codex 会话消息。");
  },
  async update(id, runtime, patch, options) {
    const mapped = mapTitlePatch(patch);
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

    throw new Error("仅支持更新 Codex 会话元数据。");
  },
  async generate(context, runtime, modelOverride) {
    if (isSubscription(modelOverride?.model_provider)) return context.trim().slice(0, 32);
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

const THREAD_TITLE_UPDATED_EVENT = "jw:thread-title-updated";

function notifyThreadTitleUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(THREAD_TITLE_UPDATED_EVENT, { detail: new Set<string>() }));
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
 * Rename a thread by storing a custom title in its Codex metadata.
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
