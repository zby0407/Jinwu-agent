"use client";

import { useEffect, useState } from "react";

export const MODEL_MANAGEMENT_CHANGED_EVENT = "jw:model-management-changed";

export interface ModelRegistryEntry {
  /** Provider-native model ID shown by model management. */
  name: string;
  /** Kept for compatibility with existing picker callers; identical to `name`
   *  for managed provider-native entries. */
  model_id: string;
  /** Provider key the backend uses to route the call. */
  provider: string;
}

export interface ModelRegistry {
  entries: ReadonlyArray<ModelRegistryEntry>;
  /** The deployment default saved in model management. */
  defaultEntry: { name: string; provider: string | null } | null;
  /** Non-fatal model-list retrieval warning shown instead of a hard failure. */
  warning?: string | null;
}

interface RegistryStatusResponse {
  ok?: unknown;
  available?: unknown;
  configured?: unknown;
  provider?: unknown;
  model?: unknown;
  schema?: unknown;
  error?: unknown;
}

interface ProviderModelsResponse {
  ok?: unknown;
  models?: unknown;
  error?: unknown;
}

const EMPTY: ModelRegistry = { entries: [], defaultEntry: null };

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
  const statusResponse = await fetch("/api/model-config", { cache: "no-store" });
  const status = (await statusResponse.json().catch(() => ({}))) as RegistryStatusResponse;
  if (!statusResponse.ok || status.ok === false || status.available === false) {
    throw new Error(errorMessage(status.error, "模型管理不可用。"));
  }

  const provider = typeof status.provider === "string" ? status.provider.trim() : "";
  const configuredModel = typeof status.model === "string" ? status.model.trim() : "";
  if (!provider || status.configured !== true) {
    return EMPTY;
  }

  let onlineModels: string[] = [];
  let warning: string | null = null;
  try {
    const modelsResponse = await fetch("/api/model-config/models", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider }),
      cache: "no-store",
    });
    const payload = (await modelsResponse.json().catch(() => ({}))) as ProviderModelsResponse;
    if (!modelsResponse.ok || payload.ok === false) {
      warning = errorMessage(payload.error, "获取模型管理中的在线模型列表失败。");
    } else if (Array.isArray(payload.models)) {
      onlineModels = payload.models.filter(
        (item): item is string => typeof item === "string" && Boolean(item.trim())
      );
    }
  } catch (error) {
    warning = error instanceof Error ? error.message : "获取模型管理中的在线模型列表失败。";
  }

  const names = new Set<string>();
  if (configuredModel) names.add(configuredModel);
  const providerDefaultModel = schemaDefaultModel(status.schema, provider);
  if (providerDefaultModel) names.add(providerDefaultModel);
  for (const item of onlineModels) names.add(item.trim());

  return {
    entries: [...names].map((name) => ({
      name,
      model_id: name,
      provider,
    })),
    defaultEntry: configuredModel ? { name: configuredModel, provider } : null,
    warning,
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
