"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  RotateCcw,
  Search,
  Server,
} from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BrandLogoSvg, modelBrandIcon } from "@/lib/providerIcons";

export interface ManagedModelOption {
  model: string;
  model_provider?: string;
}

interface ModelPickerDialogProps {
  dispatch?: boolean;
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
      className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground"
    >
      {brand ? (
        <BrandLogoSvg
          icon={brand}
          className="size-3.5"
        />
      ) : (
        <Icon className="size-3.5" />
      )}
    </span>
  );
}

function sameModel(
  a: ManagedModelOption | null,
  b: ManagedModelOption
): boolean {
  return (
    a?.model === b.model &&
    (a.model_provider ?? null) === (b.model_provider ?? null)
  );
}

function groupModels(models: ReadonlyArray<ManagedModelOption>): ModelGroup[] {
  const groups = new Map<string, ManagedModelOption[]>();
  for (const model of models) {
    const group = model.model_provider
      ? providerLabel(model.model_provider)
      : familyOf(model);
    const existing = groups.get(group);
    if (existing) existing.push(model);
    else groups.set(group, [model]);
  }
  return [...groups.entries()].map(([family, grouped]) => ({
    family,
    models: grouped,
  }));
}

export function ModelPickerDialog({
  dispatch = false,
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
  const [selectedProvider, setSelectedProvider] = useState("");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setSearch("");
      setSelectedProvider("");
    }
  }, [open]);

  useEffect(() => {
    if (!open || dispatch) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node))
        onOpenChange(false);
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
  }, [open, onOpenChange, dispatch]);

  const availableProviders = useMemo(
    () =>
      [
        ...new Set(
          models
            .map((model) => model.model_provider)
            .filter((provider): provider is string => Boolean(provider))
        ),
      ].sort((a, b) => providerLabel(a).localeCompare(providerLabel(b))),
    [models]
  );

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    return models.filter(
      (model) =>
        (!selectedProvider || model.model_provider === selectedProvider) &&
        (!query ||
          `${model.model} ${model.model_provider ?? ""}`
            .toLowerCase()
            .includes(query))
    );
  }, [models, search, selectedProvider]);

  const groups = useMemo(() => groupModels(filteredModels), [filteredModels]);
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
      role={dispatch ? "group" : "dialog"}
      aria-modal={dispatch ? undefined : false}
      aria-label={dispatch ? "选择执行模型" : "选择当前会话使用的模型"}
      className={dispatch ? "flex min-w-0 flex-col" : "absolute bottom-full left-0 z-50 mb-2 flex w-[min(34rem,calc(100vw-5rem))] flex-col overflow-hidden rounded-xl border border-border/80 bg-background/95 shadow-xl shadow-black/10 backdrop-blur-xl dark:shadow-black/35"}
    >
      <div className="flex h-12 items-center gap-2.5 border-b border-border/80 px-3">
        <Search
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索模型"
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          className={cn("min-w-0 flex-1 border-0 bg-transparent text-sm outline-none ring-0 placeholder:text-muted-foreground/70 focus:outline-none focus:ring-0", dispatch ? "h-8 rounded-md px-1" : "h-full")}
        />
        {loading && (
          <span className="text-[11px] text-muted-foreground">加载中…</span>
        )}
        {!dispatch && <label className="relative flex h-8 shrink-0 items-center">
          <span className="sr-only">按提供方筛选</span>
          <select
            aria-label="按提供方筛选"
            value={selectedProvider}
            onChange={(event) => setSelectedProvider(event.target.value)}
            className="h-8 max-w-[min(9rem,32vw)] appearance-none rounded-md border border-border/70 bg-muted/35 py-0 pl-2.5 pr-7 text-xs text-foreground outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">全部提供方</option>
            {availableProviders.map((item) => (
              <option
                key={item}
                value={item}
              >
                {providerShortLabel(item)}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-2 size-3 text-muted-foreground"
            aria-hidden="true"
          />
        </label>}
      </div>

      <div className="max-h-[min(22rem,calc(100dvh-12rem))] overflow-y-auto px-1.5 py-1.5">
        {empty && (
          <div className="px-3.5 py-6 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">
              模型管理中没有可选模型
            </p>
            <p className="mt-1.5 leading-5">
              请先在“模型与 API”中完成配置或检查连接
              {error ? `：${error}` : "。"}
            </p>
          </div>
        )}
        {!empty && error && (
          <div className="border-[var(--color-warning)]/30 bg-[var(--color-warning)]/5 mx-1.5 mb-1.5 rounded-md border px-2.5 py-2 text-[11px] leading-4 text-foreground">
            在线模型列表刷新失败，当前显示已保存的模型配置。{error}
          </div>
        )}
        {!empty && groups.length === 0 && (
          <div className="px-3.5 py-6 text-sm text-muted-foreground">
            没有匹配“{search}”的模型。
          </div>
        )}
        {groups.map((group) => (
          <section
            key={group.family}
            className="py-0.5"
          >
            <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold tracking-[0.08em] text-muted-foreground/80">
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
                      model.model_provider
                        ? `，提供方 ${model.model_provider}`
                        : ""
                    }${isDefault ? "（默认）" : ""}`}
                    aria-pressed={isActive}
                    disabled={pendingKey !== null}
                    onClick={() => void choose(model)}
                    className={cn(
                      "grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-accent/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60",
                      isActive && "bg-accent/55"
                    )}
                  >
                    <ModelBrandBadge model={model} />
                    <span className="min-w-0">
                      <span className={cn("block text-[13px] font-medium text-foreground", dispatch ? "[overflow-wrap:anywhere]" : "truncate")}>
                        {dispatch ? model.model : displayModelName(model)}
                      </span>
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {hint}
                    </span>
                    <span className="flex size-4 items-center justify-center">
                      {isActive ? (
                        <Check
                          className="size-3.5 text-[var(--brand)]"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <div className={cn("flex h-11 items-center gap-2.5 border-t border-border/80 px-3", dispatch ? "justify-end" : "justify-between bg-muted/20")}>
        {!dispatch && <div className="hidden min-w-0 truncate text-[11px] text-muted-foreground sm:block">
          仅对当前研究会话生效
        </div>}
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void reset()}
            disabled={!canReset || pendingKey !== null}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <RotateCcw
              className="size-3"
              aria-hidden="true"
            />
            {dispatch ? "取消指定" : "恢复默认"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-7 px-2.5 text-xs"
          >
            {dispatch ? "返回" : "完成"}
          </Button>
        </div>
      </div>
    </div>
  );
}
