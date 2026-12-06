"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Cloud, Cpu, RotateCcw, Search, Server, Sparkles } from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BrandLogoSvg, modelBrandIcon, PROVIDER_ICONS } from "@/lib/providerIcons";

export interface ManagedModelOption {
  model: string;
  model_provider?: string;
}

interface ModelPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  models: ReadonlyArray<ManagedModelOption>;
  activeModel: ManagedModelOption | null;
  defaultModel: ManagedModelOption | null;
  canReset: boolean;
  loading: boolean;
  error: string | null;
  onSelect: (model: ManagedModelOption) => Promise<boolean>;
  onReset: () => Promise<boolean>;
}

interface ModelGroup {
  family: string;
  models: ManagedModelOption[];
}

function providerShortLabel(provider: string | undefined): string {
  const labels: Record<string, string> = {
    "custom-openai": "OpenAI",
    "custom-anthropic": "Claude",
    "google-genai": "Gemini",
    openai: "OpenAI",
    anthropic: "Claude",
    dashscope: "Qwen",
    ollama: "Ollama",
    openrouter: "OpenRouter",
  };
  return labels[provider ?? ""] ?? providerLabel(provider);
}

function displayModelName(model: ManagedModelOption): string {
  if (!model.model.includes("/")) return model.model;
  return model.model.split("/").at(-1) || model.model;
}

function providerLabel(provider: string | undefined): string {
  const labels: Record<string, string> = {
    "custom-openai": "OpenAI 兼容",
    "custom-anthropic": "Anthropic 兼容",
    "google-genai": "Gemini",
    openai: "OpenAI",
    anthropic: "Anthropic",
    dashscope: "Qwen",
    ollama: "Ollama",
    openrouter: "OpenRouter",
  };
  return labels[provider ?? ""] ?? provider ?? "模型";
}

function familyOf(model: ManagedModelOption): string {
  const name = model.model;
  if (name.includes("/")) return name.split("/", 1)[0];
  if (name.startsWith("claude")) return "Claude";
  if (name.startsWith("gpt") || name.startsWith("o1")) return "OpenAI";
  if (name.startsWith("qwen")) return "Qwen";
  if (name.startsWith("gemini")) return "Gemini";
  if (name.startsWith("deepseek")) return "DeepSeek";
  if (name.startsWith("kimi")) return "Kimi";
  return providerLabel(model.model_provider);
}

function modelHint(
  model: ManagedModelOption,
  isDefault: boolean,
  isActive: boolean
): string {
  if (isActive) return "当前";
  if (isDefault) return "默认";
  const lower = model.model.toLowerCase();
  if (/(fast|flash|lightning|haiku)/.test(lower)) return "Fast";
  if (/(sonnet|balanced)/.test(lower)) return "Balanced";
  if (/(opus|max|pro|ultra)/.test(lower)) return "Deep";
  return "";
}

function ProviderIcon({ provider }: { provider: string | undefined }) {
  const brand = provider ? PROVIDER_ICONS[provider] : undefined;
  const Icon = provider === "ollama" ? Cpu : provider?.startsWith("custom-") ? Server : Cloud;
  return (
    <span
      aria-hidden="true"
      className="flex size-10 items-center justify-center rounded-xl border border-border bg-background text-foreground shadow-sm"
      title={providerLabel(provider)}
    >
      {brand ? (
        <BrandLogoSvg icon={brand} className="size-5" />
      ) : (
        <Icon className="size-5" />
      )}
    </span>
  );
}

function ModelBrandBadge({ model }: { model: ManagedModelOption }) {
  const brand = modelBrandIcon(model.model, model.model_provider);
  const Icon =
    model.model_provider === "ollama"
      ? Cpu
      : model.model_provider?.startsWith("custom-")
        ? Server
        : Cloud;
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground"
    >
      {brand ? (
        <BrandLogoSvg icon={brand} className="size-4" />
      ) : (
        <Icon className="size-4" />
      )}
    </span>
  );
}

function sameModel(a: ManagedModelOption | null, b: ManagedModelOption): boolean {
  return a?.model === b.model && (a.model_provider ?? null) === (b.model_provider ?? null);
}

function groupModels(models: ReadonlyArray<ManagedModelOption>): ModelGroup[] {
  const groups = new Map<string, ManagedModelOption[]>();
  for (const model of models) {
    const family = familyOf(model);
    const existing = groups.get(family);
    if (existing) existing.push(model);
    else groups.set(family, [model]);
  }
  return [...groups.entries()].map(([family, grouped]) => ({
    family,
    models: grouped,
  }));
}

export function ModelPickerDialog({
  open,
  onOpenChange,
  models,
  activeModel,
  defaultModel,
  canReset,
  loading,
  error,
  onSelect,
  onReset,
}: ModelPickerDialogProps) {
  const [search, setSearch] = useState("");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) setSearch("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [...models];
    return models.filter((model) =>
      `${model.model} ${model.model_provider ?? ""}`.toLowerCase().includes(query)
    );
  }, [models, search]);

  const groups = useMemo(() => groupModels(filteredModels), [filteredModels]);
  const provider = models[0]?.model_provider ?? defaultModel?.model_provider;
  const empty = !loading && models.length === 0;

  const choose = async (model: ManagedModelOption) => {
    const key = `${model.model}|${model.model_provider ?? ""}`;
    setPendingKey(key);
    try {
      if (await onSelect(model)) onOpenChange(false);
    } finally {
      setPendingKey(null);
    }
  };

  const reset = async () => {
    setPendingKey("__reset__");
    try {
      if (await onReset()) onOpenChange(false);
    } finally {
      setPendingKey(null);
    }
  };

  if (!open) return null;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="false"
      aria-label="选择当前会话使用的模型"
      className="absolute bottom-full left-0 z-50 mb-2 flex w-[min(42rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-white/50 bg-background/85 shadow-2xl shadow-black/10 backdrop-blur-2xl dark:border-white/10 dark:shadow-black/40"
    >
        <div className="flex h-14 items-center gap-3 border-b border-border px-4">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索模型"
            autoFocus
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] outline-none ring-0 placeholder:text-muted-foreground/70 focus:outline-none focus:ring-0"
          />
          {loading && <span className="text-xs text-muted-foreground">加载中…</span>}
        </div>

        <div className="grid min-h-0 grid-cols-[4.5rem_1fr]">
          <aside className="flex flex-col items-center gap-3 border-r border-border bg-muted/35 py-4">
            <span
              aria-hidden="true"
              className="flex size-10 items-center justify-center rounded-xl border border-[var(--brand)]/25 bg-[var(--brand)]/10 text-[var(--brand)]"
            >
              <Sparkles className="size-5" />
            </span>
            <ProviderIcon provider={provider} />
            <div className="mt-auto text-center text-[10px] leading-4 text-muted-foreground">
              {providerShortLabel(provider)}
            </div>
          </aside>

          <div className="max-h-[28rem] overflow-y-auto py-2">
            {empty && (
              <div className="px-5 py-8 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">模型管理中没有可选模型</p>
                <p className="mt-2 leading-6">
                  请先在“模型与 API”中完成配置或检查连接
                  {error ? `：${error}` : "。"}
                </p>
              </div>
            )}
            {!empty && error && (
              <div className="mx-3 mb-2 rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/5 px-3 py-2 text-xs leading-5 text-foreground">
                在线模型列表刷新失败，当前显示已保存的模型配置。{error}
              </div>
            )}
            {!empty && groups.length === 0 && (
              <div className="px-5 py-8 text-sm text-muted-foreground">
                没有匹配“{search}”的模型。
              </div>
            )}
            {groups.map((group) => (
              <section key={group.family} className="py-1">
                <div className="px-5 pb-1 pt-3 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground/80">
                  {group.family}
                </div>
                <div>
                  {group.models.map((model) => {
                    const isDefault = sameModel(defaultModel, model);
                    const isActive = sameModel(activeModel, model);
                    const key = `${model.model}|${model.model_provider ?? ""}`;
                    const hint = modelHint(model, isDefault, isActive);
                    return (
                      <button
                        type="button"
                        key={key}
                        aria-label={`选择模型 ${model.model}${
                          model.model_provider ? `，提供方 ${model.model_provider}` : ""
                        }${isDefault ? "（默认）" : ""}`}
                        disabled={pendingKey !== null}
                        onClick={() => void choose(model)}
                        className={cn(
                          "grid w-full grid-cols-[auto_1fr_auto_auto] items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60",
                          isActive && "bg-accent/80"
                        )}
                      >
                        <ModelBrandBadge model={model} />
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-medium text-foreground">
                            {displayModelName(model)}
                          </span>
                        </span>
                        <span className="text-sm text-muted-foreground">{hint}</span>
                        <span className="flex size-5 items-center justify-center">
                          {isActive ? (
                            <Check className="size-4 text-[var(--brand)]" aria-hidden="true" />
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>

        <div className="flex h-14 items-center justify-between gap-3 border-t border-border bg-muted/25 px-4">
          <div className="min-w-0 truncate text-xs text-muted-foreground">
            仅对当前研究会话生效
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void reset()}
              disabled={!canReset || pendingKey !== null}
              className="h-8 gap-1.5"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              恢复默认
            </Button>
            <Button type="button" size="sm" onClick={() => onOpenChange(false)} className="h-8">
              完成
            </Button>
          </div>
        </div>
    </div>
  );
}
