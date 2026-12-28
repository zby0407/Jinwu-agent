"use client";

import { useEffect, useState } from "react";
import { CHATGPT, SUBSCRIPTION_PROVIDERS, subscriptionProviders, subscriptionAccount } from "@/lib/chatgpt";
import { CUSTOM_OPENAI, customAccounts, type ModelAccount } from "@/lib/modelAccounts";
import { parseReasoningEffort, type ReasoningEffort } from "@/lib/reasoningEffort";

export const MODEL_MANAGEMENT_CHANGED_EVENT = "jw:model-management-changed";

export interface ModelRegistryEntry {
  /** Provider-native model ID shown by model management. */
  name: string;
  /** Kept for compatibility with existing picker callers; identical to `name`
   *  for managed provider-native entries. */
  model_id: string;
  /** Provider key the backend uses to route the call. */
  provider: string;
  accountName?: string;
}

export interface ModelRegistry {
  entries: ReadonlyArray<ModelRegistryEntry>;
  /** The deployment default saved in model management. */
  defaultEntry: { name: string; provider: string | null } | null;
  reasoningEffort: ReasoningEffort;
  /** Non-fatal model-list retrieval warning shown instead of a hard failure. */
  warning?: string | null;
  accounts?: ModelAccount[];
}

interface RegistryStatusResponse {
  ok?: unknown;
  available?: unknown;
  configured?: unknown;
  provider?: unknown;
  model?: unknown;
  reasoningEffort?: unknown;
  schema?: unknown;
  error?: unknown;
  customOpenAIAccounts?: unknown;
  defaultAccountId?: unknown;
}

interface ProviderModelsResponse {
  ok?: unknown;
  models?: unknown;
  error?: unknown;
}

const EMPTY: ModelRegistry = { entries: [], defaultEntry: null, reasoningEffort: "high" };

function errorMessage(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function schemaDefaultModel(schema: unknown, provider: string): string {
  if (!Array.isArray(schema)) return "";
  for (const item of schema) {
    if (!item || typeof item !== "object") continue;
    const spec = item as Record<string, unknown>;
    if (spec.id !== provider) continue;
    return typeof spec.defaultModel === "string" ? spec.defaultModel.trim() : "";
  }
  return "";
}

async function fetchManagedRegistry(): Promise<ModelRegistry> {
  const subscriptions = Promise.all(subscriptionProviders.map(async (id) => ({
    id, account: await subscriptionAccount(id, "status").catch(() => null),
  })));
  const statusResponse = await fetch("/api/model-config", { cache: "no-store" });
  const status = (await statusResponse.json().catch(() => ({}))) as RegistryStatusResponse;
  if (!statusResponse.ok || status.ok === false || status.available === false) {
    throw new Error(errorMessage(status.error, "模型管理不可用。"));
  }

  const provider = status.provider === CUSTOM_OPENAI && typeof status.defaultAccountId === "string"
    ? status.defaultAccountId
    : typeof status.provider === "string" ? status.provider.trim() : "";
  const configuredModel = typeof status.model === "string" ? status.model.trim() : "";
  const accounts = customAccounts(status.customOpenAIAccounts);
  const catalogs = accounts.map((a) => ({
    provider: a.id, name: a.name, model: a.model, custom: true,
  }));
  if (provider && status.configured === true && !catalogs.some((c) => c.provider === provider)) {
    catalogs.unshift({ provider, name: "", model: configuredModel, custom: false });
  }
  const results = await Promise.all(catalogs.map(async (catalog) => {
    const names = new Set<string>();
    if (catalog.model) names.add(catalog.model);
    if (!catalog.custom) {
      const fallback = schemaDefaultModel(status.schema, catalog.provider);
      if (fallback) names.add(fallback);
    }
    let warning: string | null = null;
    try {
      const response = await fetch("/api/model-config/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(catalog.custom
          ? { provider: CUSTOM_OPENAI, account_id: catalog.provider }
          : { provider: catalog.provider }),
        cache: "no-store",
      });
      const payload = (await response.json()) as ProviderModelsResponse;
      if (!response.ok || payload.ok === false || !Array.isArray(payload.models)) {
        throw new Error(errorMessage(payload.error, "获取在线模型列表失败。"));
      }
      for (const item of payload.models) {
        if (typeof item === "string" && item.trim()) names.add(item.trim());
      }
    } catch {
      warning = `${catalog.name || catalog.provider}：无法获取在线列表。`;
    }
    return {
      entries: [...names].map((name) => ({
        name, model_id: name, provider: catalog.provider, accountName: catalog.name || undefined,
      })),
      warning,
    };
  }));

  const entries = results.flatMap((r) => r.entries);
  for (const { id, account } of await subscriptions) {
    if (account?.state !== "connected" || !Array.isArray(account.models)) continue;
    if (id === CHATGPT) {
      for (const entry of entries) {
        if (entry.provider === "openai") entry.accountName = "OpenAI API";
      }
    }
    entries.push(...account.models.map((name) => ({
      name, model_id: name, provider: id, accountName: SUBSCRIPTION_PROVIDERS[id].name,
    })));
  }
  return {
    entries,
    accounts,
    defaultEntry: configuredModel && status.configured === true ? { name: configuredModel, provider } : null,
    reasoningEffort: parseReasoningEffort(status.reasoningEffort) ?? EMPTY.reasoningEffort,
    warning: results.map((r) => r.warning).filter(Boolean).join(" ") || null,
  };
}

/**
 * Load the only model list the WebUI exposes: the saved model, provider default
 * and provider-native online models shown by model management. There is no static
 * registry or curated fallback here; if model management is unavailable or unconfigured,
 * the picker stays empty and asks the user to configure the provider first.
 */
export function useAvailableModels(): {
  registry: ModelRegistry;
  loading: boolean;
  error: string | null;
} {
  const [registry, setRegistry] = useState<ModelRegistry>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let requestId = 0;

    const loadRegistry = () => {
      const currentRequest = ++requestId;
      setLoading(true);
      fetchManagedRegistry()
        .then((result) => {
          if (cancelled || currentRequest !== requestId) return;
          setRegistry(result);
          setError(result.warning ?? null);
        })
        .catch((err: unknown) => {
          if (cancelled || currentRequest !== requestId) return;
          setError(err instanceof Error ? err.message : "加载模型管理中的模型失败。");
          setRegistry(EMPTY);
        })
        .finally(() => {
          if (!cancelled && currentRequest === requestId) setLoading(false);
        });
    };

    loadRegistry();
    window.addEventListener(MODEL_MANAGEMENT_CHANGED_EVENT, loadRegistry);
    return () => {
      cancelled = true;
      window.removeEventListener(MODEL_MANAGEMENT_CHANGED_EVENT, loadRegistry);
    };
  }, []);

  return { registry, loading, error };
}
