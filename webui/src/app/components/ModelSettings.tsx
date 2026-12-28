"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle as Loader2,
  Plus,
  RotateCw as RefreshCw,
  Search,
  Server,
} from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";
import { ChatGPTAccount } from "./ChatGPTAccount";
import { cn } from "@/lib/utils";
import { BrandLogoSvg, PROVIDER_ICONS } from "@/lib/providerIcons";
import { CUSTOM_OPENAI, customAccounts, isScopedModel, type ModelAccount } from "@/lib/modelAccounts";
import { REASONING_LEVELS } from "@/lib/reasoningEffort";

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
  credentialProviders: string[];
  reasoningEffort: string;
  agentModelOverrides: string;
  accounts?: ModelAccount[];
  defaultAccountId: string | null;
}

type Feedback = { tone: "success" | "error" | "pending"; text: string };

function SaveNotice({ feedback }: { feedback: Feedback }) {
  return (
    <p
      role={feedback.tone === "error" ? "alert" : "status"}
      className={cn(
        "text-sm",
        feedback.tone === "error"
          ? "text-red-600 dark:text-red-400"
          : feedback.tone === "pending"
          ? "text-muted-foreground"
          : "text-emerald-700 dark:text-emerald-400"
      )}
    >
      {feedback.text}
    </p>
  );
}

function normalizeSpecs(raw: unknown): ProviderSpec[] {
  if (!Array.isArray(raw)) return [];
  const specs: ProviderSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const spec = item as Record<string, unknown>;
    if (typeof spec.id !== "string" || !spec.id) continue;
    specs.push({
      id: spec.id,
      label: typeof spec.label === "string" ? spec.label.replace("，默认）", "）") : spec.id,
      defaultModel: typeof spec.defaultModel === "string" ? spec.defaultModel : "",
      requiresApiKey: Boolean(spec.requiresApiKey),
      requiresBaseUrl: Boolean(spec.requiresBaseUrl),
      placeholder: typeof spec.placeholder === "string" ? spec.placeholder : undefined,
    });
  }
  return specs;
}

function providerKind(spec: ProviderSpec): "local" | "custom" | "cloud" {
  if (spec.id === "ollama") return "local";
  if (spec.id.startsWith("custom-")) return "custom";
  return "cloud";
}

function ProviderMark({ spec }: { spec: ProviderSpec }) {
  const icon = providerKind(spec) === "custom" ? undefined : PROVIDER_ICONS[spec.id];
  return icon ? (
    <BrandLogoSvg
      icon={icon}
      className="size-5 shrink-0"
    />
  ) : (
    <Server className="size-5 shrink-0 text-muted-foreground" />
  );
}

function endpointHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return "";
  }
}

type Connection = { id: string; spec: ProviderSpec; account?: ModelAccount; active: boolean };

function connections(status: ModelConfigStatus): Connection[] {
  const result: Connection[] = [];
  for (const spec of status.schema) {
    const active = status.configured && status.provider === spec.id;
    if (spec.id === CUSTOM_OPENAI && status.accounts) {
      for (const account of status.accounts) {
        result.push({
          id: account.id,
          spec,
          account,
          active: active && status.defaultAccountId === account.id,
        });
      }
    } else if (active || status.credentialProviders.includes(spec.id)) {
      result.push({ id: spec.id, spec, active });
    }
  }
  return result.sort((a, b) => Number(b.active) - Number(a.active));
}

function ProviderDirectory({
  specs,
  onSelect,
}: {
  specs: ProviderSpec[];
  onSelect: (spec: ProviderSpec) => void;
}) {
  const [providerSearch, setProviderSearch] = useState("");
  const filteredSpecs = useMemo(() => {
    const query = providerSearch.trim().toLowerCase();
    if (!query) return specs;
    return specs.filter((spec) => `${spec.label} ${spec.id}`.toLowerCase().includes(query));
  }, [providerSearch, specs]);

  const providerGroups = useMemo(() => {
    const groups = [
      { id: "custom", title: "自定义接口", specs: [] as ProviderSpec[] },
      { id: "local", title: "本地模型", specs: [] as ProviderSpec[] },
      { id: "cloud", title: "云端模型服务", specs: [] as ProviderSpec[] },
    ];
    for (const spec of filteredSpecs) {
      groups.find((group) => group.id === providerKind(spec))?.specs.push(spec);
    }
    return groups.filter((group) => group.specs.length > 0);
  }, [filteredSpecs]);
  return (
    <div className="mt-5">
      <div className="relative">
        <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
        <Input
          type="search"
          className="h-10 pl-9"
          aria-label="搜索服务"
          placeholder="搜索服务名称"
          value={providerSearch}
          onChange={(event) => setProviderSearch(event.target.value)}
        />
      </div>
      {providerGroups.map((group) => (
        <section
          key={group.id}
          className="mt-6"
        >
          <h4 className="mb-1 text-xs font-medium text-muted-foreground">{group.title}</h4>
          <div className="grid gap-x-8 md:grid-cols-2">
            {group.specs.map((spec) => (
              <button
                key={spec.id}
                className="flex min-w-0 items-center gap-3 border-b border-border py-3.5 text-left text-sm hover:bg-muted/60"
                onClick={() => onSelect(spec)}
              >
                <ProviderMark spec={spec} />
                <span className="flex-1">{spec.label}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        </section>
      ))}
      {!providerGroups.length && <p className="py-6 text-sm text-muted-foreground">没有匹配的服务</p>}
    </div>
  );
}

type Draft = Record<string, string>;

export function ModelSettings() {
  const [status, setStatus] = useState<ModelConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<ProviderSpec | "directory" | null>(null);
  const statusRequest = useRef(0);
  const load = useCallback(async (saved?: { id: string; name: string }) => {
    const request = ++statusRequest.current;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/model-config", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (request !== statusRequest.current) return;
      if (!response.ok) {
        throw new Error(typeof data.error === "string" ? data.error : `HTTP ${response.status}`);
      }
      const next: ModelConfigStatus = {
        available: Boolean(data.available),
        configured: Boolean(data.configured),
        provider: typeof data.provider === "string" ? data.provider : null,
        model: typeof data.model === "string" ? data.model : null,
        schema: normalizeSpecs(data.schema),
        credentialProviders: Array.isArray(data.credentialProviders)
          ? data.credentialProviders.filter((item): item is string => typeof item === "string")
          : [],
        reasoningEffort: typeof data.reasoningEffort === "string" ? data.reasoningEffort : "high",
        agentModelOverrides: typeof data.agentModelOverrides === "string" ? data.agentModelOverrides : "",
        accounts: Array.isArray(data.customOpenAIAccounts)
          ? customAccounts(data.customOpenAIAccounts)
          : undefined,
        defaultAccountId:
          typeof data.defaultAccountId === "string"
            ? data.defaultAccountId
            : data.provider === CUSTOM_OPENAI
            ? CUSTOM_OPENAI
            : null,
      };
      setStatus(next);
      if (saved) {
        const match = next.accounts?.find(
          (a) => a.id === saved.id || (["initial", "new"].includes(saved.id) && a.name === saved.name)
        );
        setEditing(match?.id ?? null);
      }
    } catch (error) {
      if (request !== statusRequest.current) return;
      setStatus(null);
      setLoadError(error instanceof Error ? error.message : "读取模型配置失败。");
    } finally {
      if (request === statusRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (payload: Draft) => {
    setSaving(true);
    setFeedback(null);
    try {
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
      setEditing(null);
      setAdding(null);
      setFeedback({
        tone: data.pending === true ? "pending" : "success",
        text:
          data.pending === true
            ? "已保存，服务空闲时自动应用。"
            : payload.account_action === "apply"
            ? "已保存默认模型。"
            : "配置已保存。",
      });
      window.dispatchEvent(new Event(MODEL_MANAGEMENT_CHANGED_EVENT));
      if (data.pending !== true) {
        await load(
          payload.account_name && payload.account_action !== "apply"
            ? { id: payload.account_id, name: payload.account_name }
            : undefined
        );
      }
    } catch (error) {
      setFeedback({
        tone: "error",
        text: error instanceof Error ? error.message : "保存失败。",
      });
    } finally {
      setSaving(false);
    }
  };

  const rows = status ? connections(status) : [];
  const choices =
    status?.schema.filter(
      (spec) =>
        (spec.id === CUSTOM_OPENAI && status.accounts) || !rows.some((row) => row.spec.id === spec.id)
    ) ?? [];
  const close = () => {
    setAdding(null);
    setEditing(null);
    setFeedback(null);
  };
  const add = () => {
    close();
    setAdding(choices.length === 1 ? choices[0] : "directory");
  };
  const editor = (spec: ProviderSpec, row?: Connection) =>
    status && (
      <ModelEditor
        key={row?.id ?? spec.id}
        status={status}
        currentSpec={spec}
        row={row}
        saving={saving}
        feedback={feedback}
        setFeedback={setFeedback}
        onSave={save}
        onCancel={close}
      />
    );

  return (
    <div className="text-foreground">
      <div hidden={!!adding}>
        <div className="flex items-center justify-between gap-2 pb-2">
          <h3 className="text-lg font-semibold">模型账号</h3>
          {status?.available && choices.length > 0 && rows.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={add}
            >
              <Plus className="size-4" />
              添加账号
            </Button>
          )}
        </div>
        {!editing && feedback && (
          <div className="flex flex-wrap items-center gap-2 py-2">
            <SaveNotice feedback={feedback} />
            {feedback.tone === "pending" && (
              <button
                className="text-sm underline underline-offset-4"
                disabled={saving || loading}
                onClick={() => {
                  setFeedback(null);
                  setStatus(null);
                  void load();
                }}
              >
                重新读取配置
              </button>
            )}
          </div>
        )}
        {loading && (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在读取模型配置…
          </p>
        )}
        {!loading && !status?.available && (
          <div className="flex items-center justify-between gap-2 py-4 text-sm text-muted-foreground">
            {loadError || "模型配置服务暂不可用"}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void load()}
            >
              重试
            </Button>
          </div>
        )}
        {status?.configured && !rows.some((r) => r.active) && (
          <p className="py-4 text-sm">
            系统默认：{status.provider} · {status.model}
          </p>
        )}
        {rows.map((row) => {
          const { spec, account, active, id } = row;
          const name = account?.name ?? spec.label;
          const model = active ? status?.model : account?.model;
          const expanded = editing === id;
          const toggle = () => {
            close();
            if (!expanded) setEditing(id);
          };
          return (
            <section
              key={id}
              aria-label={name}
              className="border-b border-border"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-4">
                <button
                  className="flex min-w-0 flex-1 basis-48 items-start gap-3 py-1 text-left"
                  disabled={saving}
                  aria-pressed={expanded}
                  aria-label={name + (active ? " · 系统默认" : "")}
                  onClick={toggle}
                >
                  <ProviderMark spec={spec} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
                      <span className="break-all">{name}</span>
                      {active && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <Check className="size-3.5" />
                          系统默认
                        </span>
                      )}
                    </span>
                    <span className="mt-1 block break-all text-[13px] leading-5 text-muted-foreground">
                      {model || "密钥已配置，选择模型后可设为默认"}
                      {account && "  ·  " + endpointHost(account.baseUrl)}
                    </span>
                  </span>
                </button>
                <div className="ml-auto flex items-center gap-4 text-[13px]">
                  {!editing && !active && account?.model && (
                    <button
                      disabled={saving}
                      className="py-2 hover:underline"
                      onClick={() =>
                        void save({
                          provider: spec.id,
                          model: account.model,
                          account_id: id,
                          account_name: account.name,
                          account_action: "apply",
                        })
                      }
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    disabled={saving}
                    onClick={toggle}
                    className="py-2 text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {expanded ? "收起" : !active && !account ? "选择模型" : "编辑"}
                  </button>
                </div>
              </div>
              {expanded && editor(spec, row)}
            </section>
          );
        })}
        <ChatGPTAccount />
        <a href="/subscriptions" target="_blank" rel="noopener noreferrer" className="block border-b border-border py-4 text-sm font-medium hover:underline">本机订阅会话 ↗<span className="mt-1 block text-xs font-normal text-muted-foreground">Kimi Code、Copilot、Claude Code、Qwen Code、Grok Build、OpenCode Go</span></a>
        {status?.available && !rows.length && !!choices.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-5">
            <div className="flex items-start gap-3">
              <Server className="size-5 shrink-0" />
              <div>
                <h4 className="text-sm font-medium">API 与本地模型</h4>
                <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
                  云端 API、兼容接口或本机 Ollama，可设为系统默认。
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              className="ml-auto"
              onClick={add}
            >
              <Plus className="size-4" />
              添加账号
            </Button>
          </div>
        )}
      </div>
      {adding && (
        <>
          <button
            className="mb-4 inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
            onClick={() => {
              close();
              if (adding !== "directory" && choices.length > 1) setAdding("directory");
            }}
            disabled={saving}
          >
            <ArrowLeft className="size-4" />
            {adding !== "directory" && choices.length > 1 ? "返回服务列表" : "返回模型账号"}
          </button>
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            {adding === "directory" ? (
              "选择服务"
            ) : (
              <>
                <ProviderMark spec={adding} />
                {adding.label}
              </>
            )}
          </h3>
          {adding === "directory" ? (
            <ProviderDirectory
              specs={choices}
              onSelect={setAdding}
            />
          ) : (
            editor(adding)
          )}
        </>
      )}
    </div>
  );
}

function ModelEditor({
  status,
  currentSpec,
  row,
  saving,
  feedback,
  setFeedback,
  onSave,
  onCancel,
}: {
  status: ModelConfigStatus;
  currentSpec: ProviderSpec;
  row?: Connection;
  saving: boolean;
  feedback: Feedback | null;
  setFeedback: (message: Feedback | null) => void;
  onSave: (payload: Draft) => Promise<void>;
  onCancel: () => void;
}) {
  const provider = currentSpec.id;
  const savedAccount = row?.account;
  const accountId = savedAccount?.id ?? (status.accounts?.length ? "new" : "initial");
  const [accountName, setAccountName] = useState(
    savedAccount?.name ?? (accountId === "initial" ? "主账号" : "")
  );
  const isCustom = provider === CUSTOM_OPENAI && status.accounts !== undefined;
  const separate = isCustom && !row?.active && accountId !== "initial";
  const [model, setModel] = useState(
    (row?.active && status.model) || savedAccount?.model || (isCustom ? "" : currentSpec.defaultModel)
  );
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(savedAccount?.baseUrl ?? "");
  const [reasoningEffort, setReasoningEffort] = useState(status.reasoningEffort);
  const [agentModelOverrides, setAgentModelOverrides] = useState(status.agentModelOverrides);
  const [showApiKey, setShowApiKey] = useState(false);
  const [onlineModels, setOnlineModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelOptionsOpen, setModelOptionsOpen] = useState(false);
  const [activeModelIndex, setActiveModelIndex] = useState(0);
  const modelPickerRef = useRef<HTMLDivElement>(null);
  const listRequest = useRef(0);
  const isLocalProvider = provider === "ollama";
  const showBaseUrl = currentSpec.requiresBaseUrl || isLocalProvider;
  const knownCredential = isCustom
    ? !!savedAccount
    : status.credentialProviders.includes(provider) || (!!row?.active && currentSpec.requiresApiKey);
  const addressChanged = savedAccount
    ? savedAccount.baseUrl !== baseUrl.trim().replace(/\/+$/, "")
    : currentSpec.requiresBaseUrl && knownCredential && !!baseUrl.trim();
  const suggestions = useMemo(() => {
    const names = new Set<string>();
    if (savedAccount?.model) names.add(savedAccount.model);
    if (!isCustom && currentSpec.defaultModel) names.add(currentSpec.defaultModel);
    for (const name of onlineModels) names.add(name);
    return [...names].slice(0, 200);
  }, [savedAccount, isCustom, currentSpec.defaultModel, onlineModels]);

  const visibleModelSuggestions = useMemo(() => {
    const query = model.trim().toLowerCase();
    const exactSelection = query.length > 0 && suggestions.some((name) => name.toLowerCase() === query);
    const filtered =
      !query || exactSelection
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

  const chooseModel = useCallback(
    (name: string) => {
      setModel(name);
      setModelOptionsOpen(false);
      setActiveModelIndex(0);
      setFeedback(null);
    },
    [setFeedback]
  );

  const loadOnlineModels = useCallback(
    async (typedKey = "", typedBase = "") => {
      const request = ++listRequest.current;
      setModelsLoading(true);
      setModelsError(null);
      try {
        const payload: Record<string, string> = { provider };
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
            typeof data.error === "string" ? data.error : `获取模型列表失败（HTTP ${response.status}）`
          );
        }
        const list = Array.isArray(data.models)
          ? data.models.filter(
              (item): item is string => typeof item === "string" && (!isCustom || isScopedModel(item))
            )
          : [];
        if (!list.length) throw new Error("接口没有返回可用的对话模型。");
        if (request !== listRequest.current) return;
        setOnlineModels(list);
      } catch (error) {
        if (request !== listRequest.current) return;
        setOnlineModels([]);
        setModelsError(error instanceof Error ? error.message : "获取模型列表失败。");
      } finally {
        if (request === listRequest.current) setModelsLoading(false);
      }
    },
    [accountId, isCustom, provider]
  );

  useEffect(() => {
    if (currentSpec.requiresApiKey && !knownCredential) return;
    void loadOnlineModels();
  }, [currentSpec.requiresApiKey, knownCredential, loadOnlineModels]);

  const clearModels = () => {
    ++listRequest.current;
    setOnlineModels([]);
    setModelsError(null);
    setModelsLoading(false);
  };
  const handleSave = async (apply = false) => {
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
    if (currentSpec.requiresApiKey && !apiKey.trim() && !knownCredential) {
      setFeedback({ tone: "error", text: "请填写 API 密钥。" });
      return;
    }
    if (currentSpec.requiresBaseUrl && !baseUrl.trim() && (!knownCredential || !!savedAccount)) {
      setFeedback({ tone: "error", text: "请填写 Base URL。" });
      return;
    }
    const payload: Record<string, string> = {
      provider,
      model: model.trim(),
    };
    if (reasoningEffort !== status.reasoningEffort) {
      payload.reasoning_effort = reasoningEffort;
    }
    if (agentModelOverrides.trim() !== status.agentModelOverrides.trim()) {
      payload.agent_model_overrides = agentModelOverrides.trim();
    }
    if (isCustom) {
      payload.account_id = accountId;
      payload.account_name = accountName.trim();
      if (apply) payload.account_action = "apply";
    }
    if (apiKey.trim()) payload.api_key = apiKey.trim();
    if (showBaseUrl && baseUrl.trim()) payload.base_url = baseUrl.trim();
    await onSave(payload);
  };
  return (
    <fieldset
      disabled={saving}
      className={cn("grid min-w-0 max-w-2xl gap-5 pb-6", row ? "pt-1 sm:pl-8" : "pt-6")}
    >
      {isCustom && (
        <div className="grid gap-2">
          <Label htmlFor="model-account-name">账号名称</Label>
          <Input
            id="model-account-name"
            maxLength={40}
            autoComplete="off"
            placeholder="例如：研究组"
            value={accountName}
            onChange={(event) => {
              setAccountName(event.target.value);
              setFeedback(null);
            }}
          />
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
            placeholder={
              knownCredential && !savedAccount
                ? "留空沿用已保存地址"
                : isLocalProvider
                ? "http://127.0.0.1:11434"
                : "https://api.example.com/v1"
            }
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              clearModels();
              if (feedback) setFeedback(null);
            }}
          />
          {(addressChanged || isLocalProvider) && (
            <p className="text-xs leading-5 text-muted-foreground">
              {addressChanged
                ? "更改接口地址时，请重新填写 API Key。"
                : "连接本机或局域网内的 Ollama 服务，无需云端 API Key。留空沿用已保存地址。"}
            </p>
          )}
        </div>
      )}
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
        </div>
      )}
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="model-name">模型</Label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void loadOnlineModels(apiKey, baseUrl)}
            disabled={
              modelsLoading ||
              saving ||
              ((addressChanged || (currentSpec.requiresApiKey && !knownCredential)) && !apiKey.trim()) ||
              (currentSpec.requiresBaseUrl && !knownCredential && !baseUrl.trim())
            }
          >
            <RefreshCw className={cn("mr-1.5 size-3", modelsLoading && "animate-spin")} />
            {modelsLoading ? "获取中…" : isLocalProvider ? "检测本地模型" : "获取在线模型"}
          </Button>
        </div>
        <div
          ref={modelPickerRef}
          className="relative"
        >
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
              } else if (
                event.key === "Enter" &&
                modelOptionsOpen &&
                visibleModelSuggestions[activeModelIndex]
              ) {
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
            <ChevronDown
              className={cn("size-4 transition-transform", modelOptionsOpen && "rotate-180")}
            />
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
            : onlineModels.length > 0
            ? `已获取 ${onlineModels.length} 个模型，也可手动填写模型 ID。`
            : modelsError
            ? modelsError
            : isCustom
            ? "填写提供方/模型格式的模型 ID，例如 lab/research。"
            : "可填写提供商支持的任意模型 ID。"}
        </p>
      </div>
      <details className="border-y border-border py-3">
        <summary className="cursor-pointer text-sm font-medium">
          高级设置
          <span className="ml-2 text-xs font-normal text-muted-foreground">全局推理强度与团队模型</span>
        </summary>
        <div className="grid gap-5 py-4">
          <div className="grid gap-2">
            <Label htmlFor="model-reasoning-effort">默认推理强度</Label>
            <select
              id="model-reasoning-effort"
              value={reasoningEffort}
              onChange={(event) => setReasoningEffort(event.target.value)}
              className="h-10 rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
            >
              {REASONING_LEVELS.map(([value, label]) => (
                <option
                  key={value}
                  value={value}
                >
                  {label}（{value}）
                </option>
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
              每项使用 角色:model:provider:推理强度，逗号分隔。省略 provider
              或推理强度时继承默认设置，留空则所有角色继承默认模型。
            </p>
          </div>
        </div>
      </details>
      {feedback && <SaveNotice feedback={feedback} />}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
        >
          取消
        </Button>
        {separate && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleSave(true)}
          >
            保存并设为默认
          </Button>
        )}
        <Button
          size="sm"
          onClick={() => void handleSave()}
        >
          {saving ? "正在保存…" : separate ? "保存账号" : row?.active ? "保存修改" : "保存并设为默认"}
        </Button>
      </div>
    </fieldset>
  );
}
