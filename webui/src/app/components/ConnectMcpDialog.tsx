"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, Check, ChevronDown, Loader2, X } from "lucide-react";
import { ToggleSwitch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { McpCatalogItem } from "@/lib/mcpConnections";

/**
 * Stepped connect modal, modelled on the kitesmotion "connect an app" clip:
 * step 1 collects credentials ("sign in"), step 2 picks tool capabilities,
 * then the modal morphs into a success state. 220ms ease-out transitions,
 * transform/opacity only, fully interruptible, reduced-motion aware.
 */

export interface ConnectSubmitInput {
  env: Record<string, string>;
  headers: Record<string, string>;
  tools: string[];
  exposeTo: string[];
}

type DialogPhase = "steps" | "success";

interface CapabilityRow {
  capability: string;
  write: boolean;
  enabled: boolean;
}

function writeish(capability: string): boolean {
  return /写|更新|发送|添加|管理|创建|修改/.test(capability);
}

function buildCapabilityRows(entry: McpCatalogItem): CapabilityRow[] {
  return entry.capabilities.map((capability) => ({
    capability,
    write: writeish(capability),
    enabled: !writeish(capability),
  }));
}

function StepNumber({
  step,
  state,
  reduced,
}: {
  step: number;
  state: "active" | "done" | "todo";
  reduced: boolean;
}) {
  return (
    <span
      className={cn(
        "relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium transition-colors duration-200",
        state === "active" && "bg-white ring-2 ring-blue-500 text-blue-600",
        state === "done" && "bg-neutral-100 text-neutral-600 ring-1 ring-neutral-200",
        state === "todo" && "bg-white text-neutral-400 ring-1 ring-neutral-200"
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        {state === "done" ? (
          <motion.span
            key="check"
            initial={reduced ? false : { scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { scale: 0.4, opacity: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="flex"
          >
            <Check className="size-3.5" strokeWidth={3} aria-hidden="true" alt="" />
          </motion.span>
        ) : (
          <motion.span
            key={`num-${step}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          >
            {step}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function SuccessCheck({ reduced }: { reduced: boolean }) {
  return (
    <motion.span
      initial={reduced ? false : { scale: 0.5, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={
        reduced
          ? { duration: 0.12 }
          : { type: "spring", stiffness: 480, damping: 26, delay: 0.05 }
      }
      className="mx-auto flex size-12 items-center justify-center rounded-full bg-blue-500 shadow-lg shadow-blue-500/25"
    >
      <Check className="size-6 text-white" strokeWidth={3} aria-hidden="true" alt="" />
    </motion.span>
  );
}

export function ConnectMcpDialog({
  entry,
  open,
  onOpenChange,
  onInstall,
  onUpdate,
  onSuccessClosed,
}: {
  entry: McpCatalogItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Install the connection (step 1 credential validation). */
  onInstall: (input: ConnectSubmitInput) => Promise<void>;
  /** Save the final configuration (step 2 tool selection). */
  onUpdate: (input: ConnectSubmitInput) => Promise<void>;
  /** Fired after the success state closes so the page can refresh. */
  onSuccessClosed: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const [phase, setPhase] = useState<DialogPhase>("steps");
  const [signedIn, setSignedIn] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [envValues, setEnvValues] = useState<Record<string, string>>({});
  const [headerValues, setHeaderValues] = useState<Record<string, string>>({});
  const [capRows, setCapRows] = useState<CapabilityRow[]>([]);
  const [exposeText, setExposeText] = useState("main");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const aliveRef = useRef(true);

  const editing = Boolean(entry?.installed);
  const secretFields = useMemo(() => {
    if (!entry) return [];
    return [
      ...(entry.headerFields ?? []).map((field) => ({ kind: "header" as const, field })),
      ...entry.envFields
        .filter((field) => field.required || field.secret)
        .map((field) => ({ kind: "env" as const, field })),
    ];
  }, [entry]);

  const missingRequired = useMemo(() => {
    for (const item of secretFields) {
      if (!item.field.required) continue;
      const configured =
        item.kind === "header"
          ? entry?.server?.headers.some(
              (header) => header.name === item.field.name && header.configured
            )
          : entry?.server?.env.some(
              (env) => env.name === item.field.name && env.configured
            );
      const value =
        item.kind === "header"
          ? headerValues[item.field.name]
          : envValues[item.field.name];
      if (!configured && !(value ?? "").trim()) return item.field.label;
    }
    return null;
  }, [secretFields, headerValues, envValues, entry]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!entry || !open) return;
    setPhase("steps");
    setSignedIn(false);
    setAuthorizing(false);
    setConnecting(false);
    setAuthError(null);
    setEnvValues({});
    setHeaderValues({});
    setCapRows(buildCapabilityRows(entry));
    setExposeText(entry.server?.exposeTo.join(", ") ?? "main");
    setAdvancedOpen(false);
  }, [entry, open]);

  const beginAuth = useCallback(async () => {
    if (!entry || authorizing || connecting) return;
    setAuthError(null);
    setAuthorizing(true);
    try {
      const input: ConnectSubmitInput = {
        env: Object.fromEntries(
          Object.entries(envValues).filter(([, value]) => value.trim() !== "")
        ),
        headers: Object.fromEntries(
          Object.entries(headerValues).filter(([, value]) => value.trim() !== "")
        ),
        tools: [],
        exposeTo: exposeText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      };
      // Step 1 validates credentials by performing the install; step 2 then
      // saves the final tool whitelist with a follow-up update.
      input.tools = capRows.filter((row) => !row.write).map((row) => row.capability);
      await onInstall(input);
      if (!aliveRef.current) return;
      setSignedIn(true);
      setAuthorizing(false);
    } catch (error) {
      if (!aliveRef.current) return;
      setAuthorizing(false);
      setAuthError(error instanceof Error ? error.message : "连接失败，请重试。");
    }
  }, [entry, authorizing, connecting, envValues, headerValues, capRows, exposeText, onInstall]);

  const finishConnect = useCallback(async () => {
    if (!entry || connecting || authorizing) return;
    setConnecting(true);
    setAuthError(null);
    try {
      const tools = capRows.filter((row) => row.enabled).map((row) => row.capability);
      await onUpdate({
        env: envValues,
        headers: headerValues,
        tools,
        exposeTo: exposeText
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      });
      if (!aliveRef.current) return;
      setConnecting(false);
      setPhase("success");
    } catch (error) {
      if (!aliveRef.current) return;
      setConnecting(false);
      setAuthError(error instanceof Error ? error.message : "保存工具配置失败，请重试。");
    }
  }, [entry, connecting, authorizing, capRows, envValues, headerValues, exposeText, onUpdate]);

  const close = useCallback(() => {
    if (connecting) return;
    if (phase === "success") onSuccessClosed();
    onOpenChange(false);
  }, [connecting, phase, onOpenChange, onSuccessClosed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  if (!entry) return null;

  const enabledCapabilities = capRows.filter((row) => row.enabled);
  const stepTransition = reduced
    ? { duration: 0.12, ease: "easeOut" as const }
    : { duration: 0.22, ease: "easeOut" as const };
  const hasCredentials = secretFields.length > 0;

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="absolute inset-0 bg-white/70 backdrop-blur-[2px] dark:bg-black/50"
            onClick={close}
            aria-hidden="true"
          />
          <motion.div
            key="panel"
            role="dialog"
            aria-modal="true"
            aria-label={`连接 ${entry.label}`}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="relative w-[min(420px,94vw)] overflow-hidden rounded-2xl border border-neutral-200/80 bg-white shadow-2xl shadow-neutral-900/10 dark:border-neutral-700 dark:bg-neutral-900"
          >
            <button
              type="button"
              onClick={close}
              aria-label="关闭"
              className="absolute right-4 top-4 rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-600 dark:hover:bg-neutral-800"
            >
              <X className="size-4" aria-hidden="true" alt="" />
            </button>

            <motion.div layout={!reduced} transition={stepTransition} className="px-6 pb-6 pt-5">
              <div className="flex size-9 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-800">
                <img src={`/mcp-logos/${entry.id}.png`} className="size-6 object-contain" aria-hidden="true" alt="" />
              </div>
              <AnimatePresence mode="wait" initial={false}>
                {phase === "steps" ? (
                  <motion.div
                    key="steps"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                  >
                    <h3 className="mt-3 text-lg font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                      连接 {entry.label}
                    </h3>
                    <p className="mt-0.5 text-sm text-neutral-500">
                      连接后你的智能体将新增 {entry.capabilities.length} 项工具能力
                    </p>

                    <div className="relative mt-5">
                      {/* vertical connector line */}
                      <span
                        aria-hidden="true"
                        className="absolute bottom-8 left-3 top-8 w-px border-l border-dashed border-neutral-200 dark:border-neutral-700"
                      />

                      {/* Step 1: sign in */}
                      <div className="relative flex gap-3">
                        <StepNumber step={1} state={signedIn || editing ? "done" : "active"} reduced={reduced} />
                        <div className="min-w-0 flex-1 pb-5">
                          <div className="pt-0.5 text-sm font-medium text-neutral-900 dark:text-neutral-50">
                            {editing ? "凭据" : "登录授权"}
                          </div>
                          <motion.div layout={!reduced} transition={stepTransition} className="overflow-hidden">
                            <AnimatePresence mode="wait" initial={false}>
                              {editing || signedIn ? (
                                <motion.p
                                  key="done"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.15 }}
                                  className="mt-1 text-xs text-neutral-400"
                                >
                                  {editing ? "已保存的凭据可直接更新" : "凭据已就绪"}
                                </motion.p>
                              ) : authorizing ? (
                                <motion.div
                                  key="authorizing"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.15 }}
                                >
                                  <div className="mt-2 flex items-center gap-2.5 rounded-lg border border-neutral-200 px-3.5 py-2.5 text-sm text-neutral-700 dark:border-neutral-700 dark:text-neutral-200">
                                    <Loader2 className="size-4 animate-spin text-neutral-400" aria-hidden="true" alt="" />
                                    正在连接 {entry.label}…
                                  </div>
                                  <p className="mt-2 text-xs text-neutral-500">
                                    首次连接要安装依赖，可能需要一分钟。
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAuthorizing(false);
                                        setAuthError("已取消本次连接，可重新发起。");
                                      }}
                                      className="ml-1 font-medium text-blue-600 hover:underline"
                                    >
                                      取消重试
                                    </button>
                                  </p>
                                </motion.div>
                              ) : (
                                <motion.div
                                  key="form"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.15 }}
                                >
                                  <p className="mt-1 text-xs leading-5 text-neutral-500">
                                    {hasCredentials
                                      ? "凭据只保存在本机后端配置，界面不会回显已保存的值。"
                                      : "此连接不需要账号或密钥，直接授权即可。"}
                                  </p>
                                  {hasCredentials && (
                                    <div className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-700">
                                      {secretFields.map(({ kind, field }) => {
                                        const configured =
                                          kind === "header"
                                            ? entry.server?.headers.some(
                                                (header) => header.name === field.name && header.configured
                                              )
                                            : entry.server?.env.some(
                                                (env) => env.name === field.name && env.configured
                                              );
                                        const value =
                                          kind === "header"
                                            ? headerValues[field.name] ?? ""
                                            : envValues[field.name] ?? "";
                                        return (
                                          <div key={field.name} className="px-3 py-2">
                                            <div className="flex items-baseline justify-between gap-2">
                                              <label
                                                htmlFor={`connect-${field.name}`}
                                                className="text-xs font-medium text-neutral-700 dark:text-neutral-200"
                                              >
                                                {field.label}
                                                {field.required && <span className="text-red-500"> *</span>}
                                              </label>
                                              {configured && (
                                                <span className="text-[11px] text-emerald-600">已保存</span>
                                              )}
                                            </div>
                                            <Input
                                              id={`connect-${field.name}`}
                                              type={field.secret ? "password" : "text"}
                                              autoComplete="off"
                                              value={value}
                                              placeholder={configured ? "留空则保留已保存值" : field.name}
                                              className="mt-1 h-8 border-neutral-200 text-xs dark:border-neutral-700"
                                              onChange={(event) => {
                                                const next = event.target.value;
                                                if (kind === "header") {
                                                  setHeaderValues((current) => ({ ...current, [field.name]: next }));
                                                } else {
                                                  setEnvValues((current) => ({ ...current, [field.name]: next }));
                                                }
                                              }}
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                  {authError && (
                                    <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" alt="" />
                                      <span className="min-w-0 break-all">{authError}</span>
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void beginAuth()}
                                    disabled={Boolean(missingRequired)}
                                    className={cn(
                                      "mt-3 inline-flex h-9 items-center rounded-lg bg-neutral-900 px-4 text-sm font-medium text-white transition-colors",
                                      "hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                                    )}
                                  >
                                    {hasCredentials ? `验证并连接 ${entry.label}` : `连接 ${entry.label}`}
                                  </button>
                                  {missingRequired && (
                                    <p className="mt-1.5 text-[11px] text-neutral-400">
                                      请先填写{missingRequired}
                                    </p>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        </div>
                      </div>

                      {/* Step 2: tools */}
                      <div className="relative flex gap-3">
                        <StepNumber
                          step={2}
                          state={signedIn ? "active" : editing ? "active" : "todo"}
                          reduced={reduced}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="pt-0.5 text-sm font-medium text-neutral-900 dark:text-neutral-50">工具</div>
                          <motion.div layout={!reduced} transition={stepTransition} className="overflow-hidden">
                            <AnimatePresence initial={false}>
                              {(signedIn || editing) && (
                                <motion.div
                                  key="tools"
                                  initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
                                  exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  transition={stepTransition}
                                >
                                  <div className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-700">
                                    {capRows.map((row) => (
                                      <div key={row.capability} className="flex items-center gap-2 px-3 py-2.5">
                                        <span className="min-w-0 flex-1 truncate text-sm text-neutral-800 dark:text-neutral-100">
                                          {row.capability}
                                        </span>
                                        <span
                                          className={cn(
                                            "shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] leading-4",
                                            row.write
                                              ? "border-blue-200 text-blue-600 dark:border-blue-800 dark:text-blue-400"
                                              : "border-neutral-200 text-neutral-500 dark:border-neutral-700"
                                          )}
                                        >
                                          {row.write ? "写" : "读"}
                                        </span>
                                        <ToggleSwitch
                                          checked={row.enabled}
                                          label={`启用 ${row.capability}`}
                                          onChange={(next) =>
                                            setCapRows((current) =>
                                              current.map((item) =>
                                                item.capability === row.capability ? { ...item, enabled: next } : item
                                              )
                                            )
                                          }
                                        />
                                      </div>
                                    ))}
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => setAdvancedOpen((current) => !current)}
                                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-neutral-400 transition-colors hover:text-neutral-600 dark:hover:text-neutral-300"
                                  >
                                    高级设置
                                    <ChevronDown
                                      className={cn("size-3 transition-transform", advancedOpen && "rotate-180")}
                                      aria-hidden="true"
                                    />
                                  </button>
                                  <AnimatePresence initial={false}>
                                    {advancedOpen && (
                                      <motion.div
                                        key="advanced"
                                        initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                        animate={reduced ? { opacity: 1 } : { opacity: 1, height: "auto" }}
                                        exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                        transition={stepTransition}
                                        className="overflow-hidden"
                                      >
                                        <div className="pt-1.5">
                                          <label htmlFor="connect-expose-to" className="text-[11px] text-neutral-500">
                                            暴露给代理（逗号分隔，默认 main）
                                          </label>
                                          <Input
                                            id="connect-expose-to"
                                            value={exposeText}
                                            onChange={(event) => setExposeText(event.target.value)}
                                            className="mt-1 h-8 border-neutral-200 text-xs dark:border-neutral-700"
                                          />
                                        </div>
                                      </motion.div>
                                    )}
                                  </AnimatePresence>

                                  {authError && (
                                    <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" alt="" />
                                      <span className="min-w-0 break-all">{authError}</span>
                                    </div>
                                  )}

                                  <div className="mt-3 flex items-center gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => void finishConnect()}
                                      disabled={connecting || enabledCapabilities.length === 0}
                                      className="inline-flex h-9 items-center gap-2 rounded-lg bg-neutral-900 px-4 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                                    >
                                      {connecting && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" alt="" />}
                                      {editing ? "保存配置" : `连接 ${entry.label}`}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={close}
                                      disabled={connecting}
                                      className="inline-flex h-9 items-center rounded-lg border border-neutral-200 px-4 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                                    >
                                      取消
                                    </button>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="success"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="pb-2 pt-6 text-center"
                  >
                    <SuccessCheck reduced={reduced} />
                    <h3 className="mt-4 text-lg font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                      {entry.label} 已连接
                    </h3>
                    <p className="mt-1 text-sm text-neutral-500">
                      已开放 {enabledCapabilities.length} 项能力，将在后续对话中生效
                    </p>
                    <div className="mx-auto mt-4 max-w-xs divide-y divide-neutral-100 rounded-lg border border-neutral-200 text-left dark:divide-neutral-800 dark:border-neutral-700">
                      {enabledCapabilities.slice(0, 4).map((row) => (
                        <div key={row.capability} className="flex items-center gap-2 px-3 py-2 text-sm text-neutral-700 dark:text-neutral-200">
                          <Check className="size-3.5 shrink-0 text-emerald-500" strokeWidth={3} aria-hidden="true" alt="" />
                          <span className="min-w-0 flex-1 truncate">{row.capability}</span>
                          <span className="text-[11px] text-neutral-400">{row.write ? "写" : "读"}</span>
                        </div>
                      ))}
                      {enabledCapabilities.length === 0 && (
                        <div className="px-3 py-2 text-sm text-neutral-400">未开放任何能力</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={close}
                      className="mt-5 inline-flex h-9 items-center rounded-lg bg-neutral-900 px-6 text-sm font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                    >
                      完成
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
