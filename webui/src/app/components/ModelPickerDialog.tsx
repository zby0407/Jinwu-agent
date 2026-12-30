"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryState } from "nuqs";
import {
  Check,
  Plus,
  RotateCcw,
  Search,
  Server,
  X,
} from "@/components/kubai-icons";
import {
  modelBrandIcon,
  PROVIDER_ICONS,
  type BrandIcon,
} from "@/lib/providerIcons";
import { REASONING_LEVELS, type ReasoningEffort } from "@/lib/reasoningEffort";
import { cn } from "@/lib/utils";

export interface ManagedModelOption {
  model: string;
  model_provider?: string;
  accountName?: string;
}

type ModelPickerDialogProps = {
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
} & (
  | { dispatch: true }
  | {
      dispatch?: false;
      triggerRef: React.RefObject<HTMLButtonElement | null>;
      defaultEffort: ReasoningEffort;
      effort: ReasoningEffort | null;
      onEffortChange: (effort: ReasoningEffort | null) => void;
    }
);

function sameModel(a: ManagedModelOption | null, b: ManagedModelOption) {
  return a?.model === b.model && a.model_provider === b.model_provider;
}

function groupModels(models: ReadonlyArray<ManagedModelOption>) {
  const groups = new Map<
    string,
    { icon: BrandIcon | null; models: ManagedModelOption[] }
  >();
  for (const model of models) {
    const icon = modelBrandIcon(model.model, model.model_provider);
    const family =
      icon?.title ??
      (model.model.includes("/") ? model.model.split("/")[0] : "其他");
    const group = groups.get(family);
    if (group) group.models.push(model);
    else groups.set(family, { icon, models: [model] });
  }
  return Array.from(groups, ([family, group]) => ({ family, ...group }));
}

function ModelIcon({ icon }: { icon: BrandIcon | null }) {
  if (!icon)
    return (
      <Server
        className="size-4 shrink-0"
        aria-hidden="true"
      />
    );
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 shrink-0 fill-current"
      aria-hidden="true"
    >
      <path d={icon.path} />
    </svg>
  );
}

function EffortSlider({
  index,
  onChange,
  override,
}: {
  index: number;
  onChange: (effort: ReasoningEffort | null) => void;
  override: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const lastWheel = useRef(0);
  const max = REASONING_LEVELS.length - 1;
  useEffect(() => {
    const input = inputRef.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      // A single trackpad gesture generates a stream of inertial wheel events.
      const now = performance.now();
      const elapsed = now - lastWheel.current;
      lastWheel.current = now;
      if (elapsed < 100) return;
      const next = REASONING_LEVELS[index - Math.sign(event.deltaY)];
      if (next) onChange(next[0]);
    };
    input.addEventListener("wheel", wheel, { passive: false });
    return () => input.removeEventListener("wheel", wheel);
  }, [index, onChange]);

  return (
    <div className="shrink-0 border-t border-border px-5 pb-2.5 pt-3 dark:border-[#393f49]">
      <div className="flex items-center justify-between text-xs font-medium">
        <span>思考强度</span>
        {override ? (
          <button
            type="button"
            className="text-xxs text-muted-foreground hover:text-foreground"
            onClick={() => onChange(null)}
          >
            恢复默认强度
          </button>
        ) : (
          <span className="text-xxs font-normal text-muted-foreground">
            跟随默认
          </span>
        )}
      </div>
      <div className="relative mx-1 mt-1 h-7 rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500">
        <div
          className="absolute inset-x-2 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-slate-200 dark:bg-[#454d5b]"
          aria-hidden="true"
        >
          <div
            className="h-full rounded-full bg-sky-500 dark:bg-[#62b1ef]"
            style={{ width: `${(index / max) * 100}%` }}
          />
          {REASONING_LEVELS.map(([level], i) => (
            <span
              key={level}
              style={{ left: `${(i / max) * 100}%` }}
              className={cn(
                "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full",
                i === index
                  ? "size-3.5 border-[3px] border-sky-500 bg-white shadow-sm dark:border-[#62b1ef] dark:bg-[#21252b]"
                  : i < index
                  ? "size-1.5 bg-sky-500 dark:bg-[#62b1ef]"
                  : "size-1.5 bg-slate-300 dark:bg-[#586171]"
              )}
            />
          ))}
        </div>
        <input
          ref={inputRef}
          type="range"
          min={0}
          max={max}
          step={1}
          value={index}
          aria-label="思考强度"
          aria-valuetext={REASONING_LEVELS[index][1]}
          onChange={(event) =>
            onChange(REASONING_LEVELS[event.target.valueAsNumber][0])
          }
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <div className="-mx-1 flex justify-between text-xxs">
        {REASONING_LEVELS.map(([level, label], i) => (
          <button
            key={level}
            type="button"
            tabIndex={-1}
            onClick={() => onChange(level)}
            className={cn(
              "h-5 w-8 rounded hover:bg-accent",
              i === index
                ? "font-semibold text-sky-700 dark:text-sky-300"
                : "text-muted-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ModelPickerDialog(props: ModelPickerDialogProps) {
  const {
    open,
    dispatch,
    onOpenChange,
    models,
    activeModel,
    defaultModel,
    canReset,
    loading,
    error,
    onSelect,
    onReset,
  } = props;
  const triggerRef = dispatch ? null : props.triggerRef;
  const [, setView] = useQueryState("view");
  const [search, setSearch] = useState("");
  const [selectedFamily, setSelectedFamily] = useState("");
  const [selectedProvider, setSelectedProvider] = useState("");
  const [pending, setPending] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => groupModels(models), [models]);
  const providers = useMemo(() => {
    const names = new Map<string, string>();
    for (const { model_provider: id, accountName } of models) {
      if (id) names.set(id, accountName || PROVIDER_ICONS[id]?.title || id);
    }
    return names;
  }, [models]);

  useEffect(() => {
    if (!open || !triggerRef) return;
    setSearch("");
    setSelectedFamily("");
    setSelectedProvider("");
    if (window.matchMedia("(pointer: fine)").matches)
      searchRef.current?.focus({ preventScroll: true });
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        panelRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      )
        return;
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      onOpenChange(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange, triggerRef]);

  if (!open) return null;
  const searchLabel = models.some((m) => m.accountName)
    ? "搜索模型或账号"
    : "搜索模型";
  const query = search.trim().toLowerCase();
  const visibleGroups = groups
    .filter(({ family }) => !selectedFamily || family === selectedFamily)
    .map(({ models, family, icon }) => ({
      family,
      icon,
      models: models.filter(
        (m) =>
          (!selectedProvider || m.model_provider === selectedProvider) &&
          [family, m.model, m.accountName ?? m.model_provider].some((part) =>
            part?.toLowerCase().includes(query)
          )
      ),
    }))
    .filter((group) => group.models.length);
  const index = REASONING_LEVELS.findIndex(
    ([level]) => !dispatch && level === (props.effort ?? props.defaultEffort)
  );
  const choose = async (model: ManagedModelOption | null) => {
    setPending(true);
    try {
      if (await (model ? onSelect(model) : onReset())) onOpenChange(false);
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      ref={panelRef}
      role={dispatch ? "group" : "dialog"}
      aria-modal={dispatch ? undefined : false}
      aria-label={dispatch ? "选择执行模型" : "选择当前会话使用的模型"}
      className={
        dispatch
          ? "flex max-h-[min(26rem,calc(100dvh-12rem))] min-w-0 flex-col"
          : "absolute bottom-full left-0 z-50 mb-2 flex max-h-[min(32rem,calc(var(--model-picker-room,100dvh)_-_var(--bot-head-space,0px)_-_1rem))] w-[29rem] max-w-[100cqw] flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-xl shadow-black/10 dark:border-[#404754] dark:bg-[#21252b] dark:text-[#c7cdd8] dark:shadow-black/35"
      }
    >
      {/* Reserve the unfiltered list height so typing never moves the search field. */}
      <div
        className="flex min-h-0"
        style={{
          height: Math.max(156, 52 + groups.length * 28 + models.length * 42),
        }}
      >
        <div
          role="group"
          aria-label="按模型系列筛选"
          className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain border-r border-border py-2 dark:border-[#39404b]"
        >
          {[{ family: "", icon: null }, ...groups].map(({ family, icon }) => (
            <button
              key={family}
              type="button"
              aria-label={family ? `筛选 ${family}` : "全部模型"}
              title={family || "全部模型"}
              aria-pressed={selectedFamily === family}
              onClick={() => setSelectedFamily(family)}
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors",
                selectedFamily === family
                  ? "bg-sky-100 text-sky-800 dark:bg-[#62b1ef] dark:text-[#172330]"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              {family ? (
                <ModelIcon icon={icon} />
              ) : (
                <span
                  aria-hidden="true"
                  className="grid grid-cols-2 gap-0.5"
                >
                  {[0, 1, 2, 3].map((n) => (
                    <span
                      key={n}
                      className="size-1.5 rounded-[2px] border-[1.5px] border-current"
                    />
                  ))}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mx-2 mb-1 mt-2 flex h-8 shrink-0 items-center gap-2 rounded-full border border-border px-3 text-muted-foreground focus-within:border-sky-500/70 dark:border-[#414957] dark:focus-within:border-[#64768a]">
            <Search
              className="size-3.5 shrink-0"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={searchLabel}
              aria-label={searchLabel}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
              className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:ring-0"
            />
            {search && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setSearch("");
                  searchRef.current?.focus();
                }}
              >
                <X className="size-3.5" />
              </button>
            )}
            {providers.size > 1 && (
              <select
                aria-label="按提供方筛选"
                value={selectedProvider}
                onChange={(event) => setSelectedProvider(event.target.value)}
                className="-mr-2 h-5 max-w-[42%] cursor-pointer truncate border-0 border-l border-border bg-transparent py-0 pl-2 pr-7 text-xs text-foreground focus:ring-0"
              >
                <option value="">全部账号</option>
                {Array.from(providers, ([id, name]) => (
                  <option
                    key={id}
                    value={id}
                  >
                    {name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div
            key={`${selectedFamily}|${selectedProvider}`}
            className="overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:thin]"
          >
            {loading && (
              <p className="p-3 text-xs text-muted-foreground">加载中…</p>
            )}
            {!loading && !models.length && (
              <p className="p-3 text-xs leading-5 text-muted-foreground">
                模型管理中没有可选模型，请先配置模型或检查连接。{error}
              </p>
            )}
            {models.length > 0 && error && (
              <p className="p-3 text-xs text-muted-foreground">
                在线模型列表刷新失败，当前显示已保存的模型配置。{error}
              </p>
            )}
            {!loading && models.length > 0 && !visibleGroups.length && (
              <p className="break-all p-3 text-xs text-muted-foreground">
                {query
                  ? `没有匹配“${search}”的模型。`
                  : "当前筛选条件下没有模型。"}
              </p>
            )}
            {visibleGroups.map(({ family, icon, models }) => (
              <section key={family}>
                <h3 className="flex h-7 items-center px-2.5 text-xxs font-medium text-muted-foreground">
                  {family}
                </h3>
                {models.map((model) => {
                  const isDefault = sameModel(defaultModel, model);
                  const isActive = sameModel(activeModel, model);
                  const account = model.accountName
                    ? `，账号 ${model.accountName}`
                    : model.model_provider
                    ? `，提供方 ${model.model_provider}`
                    : "";
                  return (
                    <button
                      type="button"
                      key={`${model.model}|${model.model_provider ?? ""}`}
                      aria-label={`选择模型 ${model.model}${account}${
                        isDefault ? "（默认）" : ""
                      }`}
                      title={`${model.model}${account}`}
                      aria-pressed={isActive}
                      disabled={pending}
                      onClick={() => void choose(model)}
                      className={cn(
                        "flex min-h-[42px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60 dark:hover:bg-white/[0.07]",
                        isActive && "bg-slate-100 dark:bg-[#2e333c]"
                      )}
                    >
                      <ModelIcon icon={icon} />
                      <span
                        className={cn(
                          "min-w-0 flex-1 font-medium",
                          dispatch
                            ? "py-1 [overflow-wrap:anywhere]"
                            : "truncate"
                        )}
                      >
                        {dispatch || model.accountName
                          ? model.model
                          : model.model.split("/").at(-1) || model.model}
                      </span>
                      {model.accountName && (
                        <span className="max-w-[30%] truncate text-xxs text-muted-foreground">
                          {model.accountName}
                        </span>
                      )}
                      {isDefault && !isActive && (
                        <span className="text-xxs text-muted-foreground">
                          默认
                        </span>
                      )}
                      {isActive && (
                        <Check
                          className="size-3.5 shrink-0 text-sky-600 dark:text-sky-300"
                          aria-hidden="true"
                        />
                      )}
                      {!dispatch && (
                        <span className="text-xxs text-muted-foreground">
                          {REASONING_LEVELS[index][1]}
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
        </div>
      </div>
      {dispatch ? (
        <div className="task-dialog-actions shrink-0 border-t border-border pt-3">
          <button
            type="button"
            className="task-button"
            disabled={!canReset || pending}
            onClick={() => void choose(null)}
          >
            取消指定
          </button>
          <button
            type="button"
            className="task-button task-button-primary"
            onClick={() => onOpenChange(false)}
          >
            返回
          </button>
        </div>
      ) : (
        <>
          <EffortSlider
            index={index}
            override={props.effort !== null}
            onChange={props.onEffortChange}
          />
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-border px-4 text-xs text-muted-foreground dark:border-[#393f49]">
            <button
              type="button"
              className="flex items-center gap-2 hover:text-foreground"
              onClick={() => {
                onOpenChange(false);
                void setView("settings");
              }}
            >
              <Plus
                className="size-3.5"
                aria-hidden="true"
              />
              配置模型
            </button>
            {canReset ? (
              <button
                type="button"
                className="flex items-center gap-1.5 hover:text-foreground"
                onClick={() => void choose(null)}
                disabled={pending}
              >
                <RotateCcw
                  className="size-3"
                  aria-hidden="true"
                />
                恢复默认模型
              </button>
            ) : (
              <span className="text-[11px]">仅对当前研究会话生效</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
