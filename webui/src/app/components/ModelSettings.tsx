"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleAlert as AlertCircle, CircleCheck as CheckCircle2, Cloud, Cpu, Eye, EyeOff, KeyRound, LoaderCircle as Loader2, RotateCw as RefreshCw, Search, Server } from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";
import { ChatGPTAccount } from "./ChatGPTAccount";
import { cn } from "@/lib/utils";
import { BrandLogoSvg, PROVIDER_ICONS } from "@/lib/providerIcons";
import { CUSTOM_OPENAI, customAccounts, isScopedModel, type ModelAccount } from "@/lib/modelAccounts";
import { REASONING_LEVELS } from "@/lib/reasoningEffort";
import { ModelAccountTabs } from "./ModelAccountTabs";

interface ProviderSpec {
  id: string;
  label: string;
  defaultModel: string;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  placeholder?: string;
}

interface ModelConfigStatus {
  available: boolean;
  configured: boolean;
  provider: string | null;
  model: string | null;
  schema: ProviderSpec[];
  hasCredential: boolean;
  credentialProviders: string[];
  configPath: string | null;
  reasoningEffort: string;
  agentModelOverrides: string;
  accounts?: ModelAccount[];
  defaultAccountId: string | null;
}

type Feedback = { tone: "success" | "error" | "info"; text: string };

function normalizeSpecs(raw: unknown): ProviderSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: ProviderSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const spec = item as Record<string, unknown>;
    if (typeof spec.id !== "string" || !spec.id) continue;
    specs.push({
      id: spec.id,
      label: typeof spec.label === "string" ? spec.label : spec.id,
      defaultModel:
        typeof spec.defaultModel === "string" ? spec.defaultModel : "",
      requiresApiKey: Boolean(spec.requiresApiKey),
      requiresBaseUrl: Boolean(spec.requiresBaseUrl),
      placeholder:
        typeof spec.placeholder === "string" ? spec.placeholder : undefined,
    });
  }
  return specs;
}

function providerKind(spec: ProviderSpec): "local" | "custom" | "cloud" {
  if (spec.id === "ollama") return "local";
  if (spec.id.startsWith("custom-")) return "custom";
  return "cloud";
}

function providerDescription(spec: ProviderSpec): string {
  if (spec.id === "ollama") {
    return "连接本机或局域网内的 Ollama 服务，无需云端 API Key；保留本地模型接口与 Base URL 配置。";
  }
  if (spec.id === "custom-openai") {
    return "接入任意 OpenAI 兼容服务，适合自建网关、私有部署或第三方聚合接口。";
  }
  if (spec.id === "custom-anthropic") {
    return "接入 Anthropic 兼容服务，适合企业网关或私有代理。";
  }
  const descriptions: Record<string, string> = {
    dashscope: "阿里云百炼提供的 Qwen 系列模型，也是当前桌面部件的默认推荐。",
    openai: "OpenAI 的 GPT 系列模型。",
    anthropic: "Anthropic 的 Claude 系列模型。",
    "google-genai": "Google Gemini 系列模型。",
    deepseek: "DeepSeek 官方推理与对话模型。",
    siliconflow: "SiliconFlow 聚合的多品牌开源与商业模型。",
    openrouter: "OpenRouter 聚合的多提供方模型接口。",
    minimax: "MiniMax 系列模型。",
    moonshot: "Moonshot Kimi 系列模型。",
    nvidia: "NVIDIA NIM 托管的企业推理模型。",
  };
  return descriptions[spec.id] ?? "配置该提供商的模型、凭证与连接地址。";
}

function providerInitials(spec: ProviderSpec): string {
  return spec.label.slice(0, 2);
}

function ProviderAvatar({ spec, large = false }: { spec: ProviderSpec; large?: boolean }) {
  const icon = PROVIDER_ICONS[spec.id];
  if (!icon) {
    const kind = providerKind(spec);
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl border font-semibold",
          large ? "size-11 text-sm" : "size-8 text-[11px]",
          kind === "local" && "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200",
          kind === "custom" && "border-violet-200 bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-200",
          kind === "cloud" && "border-border bg-accent text-[var(--brand)]"
        )}
      >
        {providerInitials(spec)}
      </span>
    );
  }
  const color = `#${icon.hex}`;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl border",
        large ? "size-11" : "size-8"
      )}
      style={{
        color,
        backgroundColor: `${color}10`,
        borderColor: `${color}30`,
      }}
    >
      <BrandLogoSvg icon={icon} className={large ? "size-5" : "size-4"} />
    </span>
  );
}

function statusDot(spec: ProviderSpec, active: boolean, credential: boolean): string {
  if (active) return "bg-sky-500";
  if (spec.id === "ollama") return "bg-emerald-500";
  if (credential) return "bg-emerald-500";
  return "bg-slate-300";
}

function providerMeta(spec: ProviderSpec, active: boolean, credential: boolean): string {
  if (active) return "当前默认";
  if (spec.id === "ollama") return "本地接口";
  if (credential) return "密钥已配置";
  return "未配置";
}

/**
 * 模型与 API 设置（桌面版）。
 *
 * 通过 `/api/model-config` 走主进程的设置桥接：密钥只提交给本机 Electron，
 * 不写入浏览器存储，也不会回显到前端。保存后桌面壳会重启后端并保留当前会话。
 */
export function ModelSettings({ embedded = false }: { embedded?: boolean }) {
  const [status, setStatus] = useState<ModelConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [reasoningEffort, setReasoningEffort] = useState("high");
  const [agentModelOverrides, setAgentModelOverrides] = useState("");
  const [accountId, setAccountId] = useState("initial");
  const [accountName, setAccountName] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [onlineModels, setOnlineModels] = useState<string[]>([]);
  const [modelsProvider, setModelsProvider] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [providerSearch, setProviderSearch] = useState("");
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false);
  const [activeModelIndex, setActiveModelIndex] = useState(0);
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const credentialsRef = useRef({ apiKey: "", baseUrl: "" });
  credentialsRef.current = { apiKey, baseUrl };
  const listRequest = useRef(0);
  const isCustom = provider === CUSTOM_OPENAI && status?.accounts !== undefined;
  const savedAccount = isCustom ? status.accounts?.find((a) => a.id === accountId) : undefined;
  const separate = isCustom && accountId !== status.defaultAccountId && accountId !== "initial";
  const addressChanged = savedAccount && savedAccount.baseUrl !== baseUrl.trim().replace(/\/+$/, "");
  const source = isCustom ? accountId : provider;

  const load = useCallback(async (savedName?: string) => {
    ++listRequest.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/model-config", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(typeof data.error === "string" ? data.error : `HTTP ${response.status}`);
      }
      const next: ModelConfigStatus = {
        available: Boolean(data.available),
        configured: Boolean(data.configured),
        provider: typeof data.provider === "string" ? data.provider : null,
        model: typeof data.model === "string" ? data.model : null,
        schema: normalizeSpecs(data.schema),
        hasCredential: Boolean(data.hasCredential),
        credentialProviders: Array.isArray(data.credentialProviders)
          ? data.credentialProviders.filter((item): item is string => typeof item === "string")
          : [],
        configPath: typeof data.configPath === "string" ? data.configPath : null,
        reasoningEffort: typeof data.reasoningEffort === "string" ? data.reasoningEffort : "high",
        agentModelOverrides: typeof data.agentModelOverrides === "string" ? data.agentModelOverrides : "",
        accounts: Array.isArray(data.customOpenAIAccounts) ? customAccounts(data.customOpenAIAccounts) : undefined,
        defaultAccountId: typeof data.defaultAccountId === "string" ? data.defaultAccountId
          : data.provider === CUSTOM_OPENAI ? CUSTOM_OPENAI : null,
      };
      setStatus(next);
      const selected = savedName ? next.accounts?.find((a) => a.name === savedName) : undefined;
      const target = selected ? CUSTOM_OPENAI : next.provider ?? next.schema[0]?.id ?? "";
      const account = selected ?? next.accounts?.find((a) => a.id === next.defaultAccountId);
      setProvider(target);
      setAccountId(account?.id ?? "initial");
      setAccountName(account?.name ?? "主账号");
      setModel(account?.model || next.model || "");
      setApiKey("");
      setReasoningEffort(next.reasoningEffort);
      setAgentModelOverrides(next.agentModelOverrides);
      setShowApiKey(false);
      setBaseUrl(account?.baseUrl ?? "");
      setModelOptionsOpen(false);
      setOnlineModels([]);
      setModelsProvider(null);
      setModelsLoading(false);
      setModelsError(null);
    } catch (error) {
      setStatus(null);
      setLoadError(error instanceof Error ? error.message : "读取模型配置失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const specs = useMemo(() => status?.schema ?? [], [status]);
  const currentSpec = specs.find((spec) => spec.id === provider) ?? null;
  const isLocalProvider = currentSpec?.id === "ollama";
  const showBaseUrl = Boolean(currentSpec?.requiresBaseUrl || isLocalProvider);
  const knownCredential = isCustom ? !!savedAccount : Boolean(
    currentSpec && (status?.credentialProviders ?? []).includes(currentSpec.id)
  );

  const filteredSpecs = useMemo(() => {
    const query = providerSearch.trim().toLowerCase();
    if (!query) return specs;
    return specs.filter((spec) =>
      `${spec.label} ${spec.id}`.toLowerCase().includes(query)
    );
  }, [providerSearch, specs]);

  const providerGroups = useMemo(() => {
    const groups = [
      { id: "cloud", title: "云端模型服务", specs: [] as ProviderSpec[] },
      { id: "custom", title: "自定义接口", specs: [] as ProviderSpec[] },
      { id: "local", title: "本地模型", specs: [] as ProviderSpec[] },
    ];
    for (const spec of filteredSpecs) {
      groups.find((group) => group.id === providerKind(spec))?.specs.push(spec);
    }
    return groups.filter((group) => group.specs.length > 0);
  }, [filteredSpecs]);

  const suggestions = useMemo(() => {
    const names = new Set<string>();
    if (savedAccount?.model) names.add(savedAccount.model);
    if (!isCustom && currentSpec?.defaultModel) names.add(currentSpec.defaultModel);
    if (modelsProvider === source) {
      for (const name of onlineModels) names.add(name);
    }
    return [...names].slice(0, 200);
  }, [source, savedAccount, isCustom, currentSpec?.defaultModel, modelsProvider, onlineModels]);

  const visibleModelSuggestions = useMemo(() => {
    const query = model.trim().toLowerCase();
    const exactSelection = query.length > 0 && suggestions.some((name) => name.toLowerCase() === query);
    const filtered = !query || exactSelection
      ? suggestions
      : suggestions.filter((name) => name.toLowerCase().includes(query));
    return filtered.slice(0, 100);
  }, [model, suggestions]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!modelPickerRef.current?.contains(event.target as Node)) {
        setModelOptionsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  const chooseModel = useCallback((name: string) => {
    setModel(name);
    setModelOptionsOpen(false);
    setActiveModelIndex(0);
    setFeedback(null);
  }, []);

  const loadOnlineModels = useCallback(async (targetProvider: string) => {
    if (!targetProvider) return;
    const request = ++listRequest.current;
    const { apiKey: typedKey, baseUrl: typedBase } = credentialsRef.current;
    setModelsLoading(true);
    setModelsError(null);
    try {
      const payload: Record<string, string> = { provider: targetProvider };
      if (isCustom) payload.account_id = accountId;
      if (typedKey.trim()) payload.api_key = typedKey.trim();
      if (typedBase.trim()) payload.base_url = typedBase.trim();
      const response = await fetch("/api/model-config/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok || data.ok === false) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : `获取模型列表失败（HTTP ${response.status}）`
        );
      }
      const list = Array.isArray(data.models)
        ? data.models.filter((item): item is string => typeof item === "string" && (!isCustom || isScopedModel(item)))
        : [];
      if (!list.length) throw new Error("接口没有返回可用的对话模型。");
      if (request !== listRequest.current) return;
      setOnlineModels(list);
      setModelsProvider(source);
    } catch (error) {
      if (request !== listRequest.current) return;
      setOnlineModels([]);
      setModelsProvider(null);
      setModelsError(error instanceof Error ? error.message : "获取模型列表失败。");
    } finally {
      if (request === listRequest.current) setModelsLoading(false);
    }
  }, [accountId, isCustom, source]);

  useEffect(() => {
    if (!status || !provider) return;
    const spec = status.schema.find((item) => item.id === provider);
    if (!spec) return;
    if (spec.requiresApiKey && !knownCredential) return;
    void loadOnlineModels(provider);
  }, [status, provider, knownCredential, loadOnlineModels]);

  const clearModels = () => {
    ++listRequest.current;
    setOnlineModels([]);
    setModelsProvider(null);
    setModelsError(null);
    setModelsLoading(false);
  };

  const onProviderChange = (nextProvider: string, id = status?.defaultAccountId ?? CUSTOM_OPENAI) => {
    if (saving) return;
    clearModels();
    setProvider(nextProvider);
    setFeedback(null);
    const spec = specs.find((item) => item.id === nextProvider);
    const custom = nextProvider === CUSTOM_OPENAI && status?.accounts;
    const account = custom ? custom.find((a) => a.id === id) : undefined;
    setAccountId(account?.id ?? (id === "new" ? id : "initial"));
    setAccountName(account?.name ?? (id === "new" ? "" : "主账号"));
    setModel(custom ? account?.model ?? "" : spec?.defaultModel ?? "");
    setModelOptionsOpen(false);
    setActiveModelIndex(0);
    setApiKey("");
    setBaseUrl(account?.baseUrl ?? "");
    setShowApiKey(false);
  };

  const handleSave = async (apply = false) => {
    if (!provider) {
      setFeedback({ tone: "error", text: "请选择模型提供商。" });
      return;
    }
    if (isCustom && !accountName.trim()) {
      setFeedback({ tone: "error", text: "请填写账号名称。" });
      return;
    }
    if (!model.trim()) {
      setFeedback({ tone: "error", text: "请填写模型名称。" });
      return;
    }
    if (isCustom && model.trim() !== savedAccount?.model && !isScopedModel(model.trim())) {
      setFeedback({ tone: "error", text: "请填写提供方/模型格式的模型 ID，例如 lab/research。" });
      return;
    }
    if (addressChanged && !apiKey.trim()) {
      setFeedback({ tone: "error", text: "更改接口地址后，请重新填写 API Key。" });
      return;
    }
    if (currentSpec?.requiresApiKey && !apiKey.trim() && !knownCredential) {
      setFeedback({ tone: "error", text: "请填写 API 密钥。" });
      return;
    }
    if (currentSpec?.requiresBaseUrl && !baseUrl.trim()) {
      setFeedback({ tone: "error", text: "请填写 Base URL。" });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const payload: Record<string, string> = {
        provider,
        model: model.trim(),
      };
      if (reasoningEffort !== status?.reasoningEffort) {
        payload.reasoning_effort = reasoningEffort;
      }
      if (agentModelOverrides.trim() !== status?.agentModelOverrides.trim()) {
        payload.agent_model_overrides = agentModelOverrides.trim();
      }
      if (isCustom) {
        payload.account_id = accountId;
        payload.account_name = accountName.trim();
        if (apply) payload.account_action = "apply";
      }
      if (apiKey.trim()) payload.api_key = apiKey.trim();
      if (showBaseUrl && baseUrl.trim()) payload.base_url = baseUrl.trim();
      const response = await fetch("/api/model-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok || data.ok === false) {
        throw new Error(
          typeof data.error === "string" ? data.error : `保存失败（HTTP ${response.status}）`
        );
      }
      setApiKey("");
      setFeedback({
        tone: "success",
        text:
          data.pending === true
            ? "已保存。服务空闲时会自动应用新配置。"
            : "已保存，正在重启模型服务以应用新配置；当前界面与草稿会保留。",
      });
      window.dispatchEvent(new Event(MODEL_MANAGEMENT_CHANGED_EVENT));
      if (isCustom) {
        if (data.pending !== true) await load(accountName.trim());
        return;
      }
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              configured: true,
              provider,
              defaultAccountId: null,
              model: model.trim(),
              reasoningEffort,
              agentModelOverrides: agentModelOverrides.trim(),
              hasCredential:
                prev.hasCredential || Boolean(apiKey.trim()) || !currentSpec?.requiresApiKey,
              credentialProviders: apiKey.trim()
                ? [...new Set([...prev.credentialProviders, provider])]
                : prev.credentialProviders,
            }
          : prev
      );
    } catch (error) {
      setFeedback({
        tone: "error",
        text: error instanceof Error ? error.message : "保存失败。",
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-full items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        正在读取模型配置…
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-3 bg-background text-center">
        <AlertCircle className="size-5 text-red-600" />
        <p className="text-sm text-red-600">{loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className="mr-2 size-3.5" />
          重试
        </Button>
      </div>
    );
  }

  if (!status?.available) {
    const notice = (
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-800">
        <AlertCircle className="mt-0.5 size-4 shrink-0" />
        <span>
          当前 WebUI 未连接可用的模型配置服务，因此不能修改模型与 API。
          服务恢复后，可配置云端提供商、自定义接口和本地 Ollama 模型。
        </span>
      </div>
    );
    if (embedded) return notice;
    return (
      <div className="min-h-full bg-background px-6 py-8 text-foreground">
        <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-card p-8 shadow-sm">
          <p className="text-xs font-semibold tracking-[0.16em] text-[var(--brand)]">MODEL PROVIDERS</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight">模型管理</h2>
          <div className="mt-6">{notice}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? "text-foreground" : "min-h-full bg-background text-foreground"}>
      <div className={embedded ? "" : "mx-auto max-w-7xl px-4 py-5 sm:px-7 sm:py-7"}>
        {!embedded && <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-[0.16em] text-[var(--brand)]">MODEL PROVIDERS</p>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight">模型管理</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              管理云端提供商、自定义兼容接口和本地模型。密钥只写入本机受保护配置，不会保存在浏览器中。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={saving}>
            <RefreshCw className="mr-2 size-3.5" />
            重新读取
          </Button>
        </header>}

        <ChatGPTAccount />
        <div className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:grid-cols-[290px_minmax(0,1fr)]">
          <aside className="border-b border-border bg-background/80 lg:border-b-0 lg:border-r">
            <div className="border-b border-border p-3">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
                <input
                  value={providerSearch}
                  onChange={(event) => setProviderSearch(event.target.value)}
                  placeholder="搜索提供商…"
                  className="h-10 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-sm outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                />
              </label>
            </div>
            <div className="max-h-[680px] overflow-y-auto p-2.5">
              {providerGroups.length === 0 ? (
                <p className="px-2 py-8 text-center text-sm text-muted-foreground">没有匹配的提供商</p>
              ) : (
                providerGroups.map((group) => (
                  <section key={group.id} className="mb-4 last:mb-0">
                    <h3 className="px-2 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground">{group.title}</h3>
                    <div className="grid gap-1">
                      {group.specs.map((spec) => {
                        const active = status.provider === spec.id;
                        const credential = status.credentialProviders.includes(spec.id);
                        const selected = provider === spec.id;
                        return (
                          <button
                            key={spec.id}
                            type="button"
                            onClick={() => onProviderChange(spec.id)}
                            aria-current={selected ? "true" : undefined}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2.5 text-left transition",
                              selected
                                ? "border-primary/40 bg-accent shadow-sm"
                                : "border-transparent hover:border-border hover:bg-card"
                            )}
                          >
                            <ProviderAvatar spec={spec} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-foreground">{spec.label}</span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <span className={cn("size-1.5 rounded-full", statusDot(spec, active, credential))} />
                                {providerMeta(spec, active, credential)}
                              </span>
                            </span>
                            <ChevronRight className={cn("size-4", selected ? "text-sky-600" : "text-tertiary")} />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
            <p className="border-t border-border px-4 py-3 text-xs leading-5 text-muted-foreground">
              自定义 OpenAI / Anthropic 兼容接口和本地 Ollama 已保留在列表中。
            </p>
          </aside>

          <section className="min-w-0 bg-card">
            {currentSpec ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-5 sm:px-7">
                  <div className="flex min-w-0 items-start gap-3">
                    <ProviderAvatar spec={currentSpec} large />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-xl font-semibold tracking-tight">{currentSpec.label}</h3>
                        {!isCustom && status.provider === currentSpec.id && (
                          <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-[var(--brand)]">当前默认</span>
                        )}
                        {isLocalProvider && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">本地模型</span>
                        )}
                        {!isLocalProvider && (
                          <span className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-semibold",
                            knownCredential ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"
                          )}>
                            {knownCredential ? "密钥已配置" : "待配置"}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">{providerDescription(currentSpec)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
                    {isLocalProvider ? <Server className="size-3.5" /> : <Cloud className="size-3.5" />}
                    {isLocalProvider ? "本地接口" : currentSpec.requiresApiKey ? "需要 API Key" : "无需 API Key"}
                  </div>
                </div>

                <div className="grid max-w-3xl gap-5 px-5 py-6 sm:px-7">
                  {isCustom && (
                    <ModelAccountTabs
                      accounts={status.accounts ?? []}
                      selected={accountId}
                      name={accountName}
                      defaultId={status.defaultAccountId}
                      disabled={saving}
                      onChange={(id) => onProviderChange(provider, id)}
                      onName={(value) => { setAccountName(value); setFeedback(null); }}
                    />
                  )}
                  <div className="grid gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="model-name">模型</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => void loadOnlineModels(provider)}
                        disabled={!provider || modelsLoading || saving}
                      >
                        <RefreshCw className={cn("mr-1.5 size-3", modelsLoading && "animate-spin")} />
                        {modelsLoading ? "获取中…" : isLocalProvider ? "检测本地模型" : "获取在线模型"}
                      </Button>
                    </div>
                    <div ref={modelPickerRef} className="relative">
                      <Input
                        id="model-name"
                        name="model"
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={modelOptionsOpen}
                        aria-controls="model-name-options"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={isCustom ? "例如 lab/research" : currentSpec.defaultModel || "例如 qwen3:8b"}
                        value={model}
                        className="pr-9"
                        onFocus={() => setModelOptionsOpen(true)}
                        onChange={(event) => {
                          setModel(event.target.value);
                          setModelOptionsOpen(true);
                          setActiveModelIndex(0);
                          if (feedback) setFeedback(null);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowDown") {
                            event.preventDefault();
                            setModelOptionsOpen(true);
                            setActiveModelIndex((index) =>
                              Math.min(index + 1, Math.max(visibleModelSuggestions.length - 1, 0))
                            );
                          } else if (event.key === "ArrowUp") {
                            event.preventDefault();
                            setModelOptionsOpen(true);
                            setActiveModelIndex((index) => Math.max(index - 1, 0));
                          } else if (event.key === "Enter" && modelOptionsOpen && visibleModelSuggestions[activeModelIndex]) {
                            event.preventDefault();
                            chooseModel(visibleModelSuggestions[activeModelIndex]);
                          } else if (event.key === "Escape") {
                            setModelOptionsOpen(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        aria-label="展开模型建议"
                        aria-expanded={modelOptionsOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setModelOptionsOpen((open) => !open)}
                        className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                      >
                        <ChevronDown className={cn("size-4 transition-transform", modelOptionsOpen && "rotate-180")} />
                      </button>
                      {modelOptionsOpen && (
                        <div
                          id="model-name-options"
                          role="listbox"
                          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-xl"
                        >
                          {visibleModelSuggestions.length > 0 ? (
                            visibleModelSuggestions.map((name, index) => {
                              const selected = name === model.trim();
                              return (
                                <button
                                  key={name}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  onMouseDown={(event) => event.preventDefault()}
                                  onMouseEnter={() => setActiveModelIndex(index)}
                                  onClick={() => chooseModel(name)}
                                  className={cn(
                                    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition",
                                    index === activeModelIndex && "bg-muted",
                                    selected ? "font-medium text-[var(--brand)]" : "text-foreground"
                                  )}
                                >
                                  <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{name}</span>
                                  {selected && <Check className="size-4 shrink-0" />}
                                </button>
                              );
                            })
                          ) : (
                            <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                              没有匹配的模型建议；仍可手动输入模型 ID。
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {modelsLoading
                        ? `正在从 ${currentSpec.label} 获取模型列表…`
                        : modelsProvider === source && onlineModels.length > 0
                          ? `已获取 ${onlineModels.length} 个可用模型，也可直接输入任意受支持的模型 ID。`
                          : modelsError
                            ? modelsError
                            : isCustom ? "填写提供方/模型格式的模型 ID，例如 lab/research。" : "可填写提供商支持的任意模型 ID。"}
                    </p>
                  </div>

                  {currentSpec.requiresApiKey && (
                    <div className="grid gap-2">
                      <Label htmlFor="model-api-key">
                        API Key
                        {knownCredential && !apiKey ? (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">已保存</span>
                        ) : null}
                      </Label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" />
                        <Input
                          id="model-api-key"
                          name="api-key"
                          type={showApiKey ? "text" : "password"}
                          autoComplete="new-password"
                          spellCheck={false}
                          className="pl-9 pr-10"
                          placeholder={
                            knownCredential && !addressChanged
                              ? "留空则沿用已保存的密钥"
                              : currentSpec.placeholder ?? "sk-..."
                          }
                          value={apiKey}
                          onChange={(event) => {
                            setApiKey(event.target.value);
                            clearModels();
                            if (feedback) setFeedback(null);
                          }}
                        />
                        <button
                          type="button"
                          aria-label={showApiKey ? "隐藏 API Key" : "显示 API Key"}
                          onClick={() => setShowApiKey((value) => !value)}
                          className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                        >
                          {showApiKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        密钥只提交给本机后端配置服务并写入受保护的配置文件，不会保存在浏览器中。
                      </p>
                    </div>
                  )}

                  {showBaseUrl && (
                    <div className="grid gap-2">
                      <Label htmlFor="model-base-url">Base URL{isLocalProvider ? "（本地接口）" : ""}</Label>
                      <Input
                        id="model-base-url"
                        name="base-url"
                        type="url"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={isLocalProvider ? "http://127.0.0.1:11434" : "https://api.example.com/v1"}
                        value={baseUrl}
                        onChange={(event) => {
                          setBaseUrl(event.target.value);
                          clearModels();
                          if (feedback) setFeedback(null);
                        }}
                      />
                      <p className="text-xs leading-5 text-muted-foreground">
                        {savedAccount ? "更改接口地址时，请重新填写 API Key。" : isLocalProvider
                          ? "留空则沿用已保存地址；未保存时使用默认本机 Ollama 地址 http://127.0.0.1:11434，也可填写局域网或自定义本地推理服务地址。"
                          : "自定义兼容接口必须填写 Base URL。"}
                      </p>
                    </div>
                  )}

                  <div className="grid gap-2 border-t border-border pt-5">
                    <Label htmlFor="model-reasoning-effort">默认推理强度</Label>
                    <select
                      id="model-reasoning-effort"
                      value={reasoningEffort}
                      onChange={(event) => setReasoningEffort(event.target.value)}
                      className="h-10 rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                    >
                      {REASONING_LEVELS.map(([value, label]) => (
                        <option key={value} value={value}>{label}（{value}）</option>
                      ))}
                    </select>
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="agent-model-overrides">团队分工模型映射</Label>
                    <textarea
                      id="agent-model-overrides"
                      value={agentModelOverrides}
                      onChange={(event) => setAgentModelOverrides(event.target.value)}
                      placeholder="solar-planner:qwen3.8-max:dashscope-code:high, solar-data:qwen-plus:dashscope:medium"
                      rows={3}
                      className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs leading-5 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
                    />
                    <p className="text-xs leading-5 text-muted-foreground">
                      每项使用 角色:model:provider:推理强度，逗号分隔。省略 provider 或推理强度时继承默认设置，留空则所有角色继承默认模型。
                    </p>
                  </div>

                  <div className="flex items-start gap-3 rounded-xl border border-border bg-background px-4 py-3 text-xs leading-5 text-muted-foreground">
                    <Cpu className="mt-0.5 size-4 shrink-0 text-[var(--brand)]" />
                    <div>
                      {separate ? "保存账号不会更改默认模型。你可以在会话中按账号选择模型。" : "保存后会把该配置设为本机金乌的默认模型，并重启后端应用配置。"}
                      {status.configPath ? <span className="mt-1 block break-all">配置文件：{status.configPath}</span> : null}
                    </div>
                  </div>

                  {feedback && (
                    <div
                      role="status"
                      aria-live="polite"
                      className={cn(
                        "flex items-start gap-2 rounded-xl border px-4 py-3 text-sm leading-6",
                        feedback.tone === "success" && "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200",
                        feedback.tone === "error" && "border-red-200 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200",
                        feedback.tone === "info" && "border-border bg-background text-muted-foreground"
                      )}
                    >
                      {feedback.tone === "success" ? (
                        <CheckCircle2 className="mt-1 size-4 shrink-0" />
                      ) : (
                        <AlertCircle className="mt-1 size-4 shrink-0" />
                      )}
                      <span>{feedback.text}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border bg-background/70 px-5 py-4 sm:px-7">
                  <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
                    {saving ? <Loader2 className="mr-2 size-3.5 animate-spin" /> : null}
                    {separate ? "保存账号" : "保存并应用"}
                  </Button>
                  {separate && (
                    <Button variant="outline" size="sm" onClick={() => void handleSave(true)} disabled={saving}>
                      保存并设为默认
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => void load()} disabled={saving}>
                    <RefreshCw className="mr-2 size-3.5" />
                    重新读取
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex min-h-[420px] items-center justify-center text-sm text-muted-foreground">
                请选择左侧的模型提供商。
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
