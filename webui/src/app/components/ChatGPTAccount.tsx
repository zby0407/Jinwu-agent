"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ExternalLink as ArrowUpRight,
  LoaderCircle as Loader2,
  RotateCw as RefreshCw,
} from "@/components/kubai-icons";
import { BrandLogoSvg, PROVIDER_ICONS } from "@/lib/providerIcons";
import { Button } from "@/components/ui/button";
import {
  CHATGPT,
  SUBSCRIPTION_PROVIDERS,
  subscriptionAccount,
  subscriptionProviders,
  type SubscriptionProvider,
  type ChatGPTStatus,
} from "@/lib/chatgpt";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";

const actionStyle =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] text-foreground hover:bg-muted disabled:opacity-50";

export function SubscriptionAccounts() {
  return (
    <>
      {subscriptionProviders.map((provider) => (
        <AccountRow
          key={provider}
          provider={provider}
        />
      ))}
      <p className="py-3 text-xs leading-5 text-muted-foreground">
        订阅仅用于本机新会话，各账号独立。额外用量按厂商设置结算。断开后需新建会话。
      </p>
    </>
  );
}

const kimiRegions = [
  { value: "mainland-cn", label: "国内站" },
  { value: "global", label: "国际站" },
] as const;
type KimiRegion = (typeof kimiRegions)[number]["value"];

function KimiRegionPicker({
  value,
  onChange,
  disabled,
}: {
  value: KimiRegion;
  onChange: (region: KimiRegion) => void;
  disabled: boolean;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label="Kimi 账号地区"
      aria-disabled={disabled}
      className="mr-2 h-8 shrink-0 rounded-lg bg-muted p-[3px] shadow-[inset_0_0_0_1px_rgba(15,23,42,0.06)] aria-disabled:opacity-50 dark:bg-white/[0.07] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
    >
      <div className="relative grid h-full w-28 grid-cols-2">
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 left-0 w-1/2 rounded-[9px] bg-background shadow-[0_1px_3px_rgba(15,23,42,0.12),0_0_0_1px_rgba(15,23,42,0.04)] motion-safe:transition-transform motion-safe:duration-150 dark:bg-white/15 ${
            value === "global" ? "translate-x-full" : ""
          }`}
        />
        {kimiRegions.map((region) => (
          <label
            key={region.value}
            className="relative"
          >
            <input
              type="radio"
              className="peer sr-only"
              name={name}
              value={region.value}
              checked={value === region.value}
              disabled={disabled}
              onChange={() => onChange(region.value)}
            />
            <span className="grid h-full cursor-pointer select-none place-items-center rounded-[9px] text-xs text-muted-foreground transition-colors hover:text-foreground peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-wait">
              {region.label}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function AccountRow({ provider }: { provider: SubscriptionProvider }) {
  const spec = SUBSCRIPTION_PROVIDERS[provider];
  const [region, setRegion] = useState<KimiRegion>("mainland-cn");
  const opening = useRef(false);
  const tab = useRef<Window | null>(null);
  const [account, setAccount] = useState<ChatGPTStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const link = useRef("");
  const request = useRef(0);
  const previous = useRef<string | undefined>(undefined);
  const manage = useCallback(
    async (
      action: Parameters<typeof subscriptionAccount>[1],
      loginRegion?: KimiRegion
    ) => {
      const current = ++request.current;
      if (action !== "status") setBusy(true);
      if (action === "start") {
        opening.current = true;
        // Device login can take several polling cycles. Reserve a tab within the
        // click gesture, then navigate only after checking the provider origin.
        if (provider !== CHATGPT) {
          const popup = window.open("about:blank", "_blank");
          if (popup) {
            popup.opener = null;
            popup.document.title = spec.name;
            popup.document.body.textContent = `正在打开 ${spec.name} 授权页，请稍候…`;
            tab.current = popup;
          }
        }
      }
      try {
        const { authUrl, ...next } = await subscriptionAccount(
          provider,
          action,
          loginRegion
        );
        if (current !== request.current) return;
        if (next.state === "pending" && authUrl) {
          const url = new URL(authUrl);
          if (
            url.protocol !== "https:" ||
            !spec.hosts.includes(url.host) ||
            (provider === CHATGPT && url.pathname !== "/oauth/authorize") ||
            (provider === "copilot-sub" && url.pathname !== "/login/device") ||
            url.username ||
            url.password
          )
            throw new Error("授权地址无效，请取消后重试。");
          link.current = authUrl;
          if (opening.current) {
            opening.current = false;
            const popup = tab.current;
            tab.current = null;
            if (popup && !popup.closed) popup.location.replace(url.href);
            else window.open(url.href, "_blank", "noopener,noreferrer");
          }
        }
        if (next.state !== "pending") {
          tab.current?.close();
          tab.current = null;
          link.current = "";
          opening.current = false;
        }
        if (
          previous.current &&
          (previous.current !== next.state || next.state === "connected")
        ) {
          window.dispatchEvent(new Event(MODEL_MANAGEMENT_CHANGED_EVENT));
        }
        previous.current = next.state;
        setAccount(next);
        setError(
          next.error ||
            (next.state === "failed" ? "授权未完成或已过期，请重试。" : "")
        );
      } catch (e) {
        if (current === request.current) {
          tab.current?.close();
          tab.current = null;
          setError(e instanceof Error ? e.message : "连接失败，请重试。");
        }
      } finally {
        if (current === request.current) setBusy(false);
      }
    },
    [provider, spec]
  );
  useEffect(() => {
    void manage("status");
    const active = request;
    const popup = tab;
    return () => {
      active.current++;
      popup.current?.close();
      popup.current = null;
    };
  }, [manage]);
  useEffect(() => {
    if (busy || error || account?.state !== "pending") return;
    const timer = window.setTimeout(() => void manage("status"), 1800);
    return () => window.clearTimeout(timer);
  }, [account, busy, error, manage]);

  const connected = account?.state === "connected";
  const unavailable = account?.state === "unavailable";
  const pending = account?.state === "pending";

  return (
    <section
      aria-label={`${spec.name} 账号`}
      className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-border py-5 text-sm"
    >
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <BrandLogoSvg
          icon={PROVIDER_ICONS[provider]}
          className="size-5 shrink-0"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h4 className="text-sm font-medium">{spec.name}</h4>
            <span
              role="status"
              className={
                connected
                  ? "text-xs text-emerald-700 dark:text-emerald-400"
                  : "text-xs text-muted-foreground"
              }
            >
              {connected
                ? `已连接${account.plan ? ` · ${account.plan}` : ""}`
                : pending
                ? "等待浏览器授权…"
                : unavailable
                ? "暂不可用"
                : account
                ? ""
                : error
                ? "暂不可用"
                : "正在检查…"}
            </span>
          </div>
          {connected ? (
            <>
              <p className="mt-1 text-[13px] leading-5">
                新会话中打开模型菜单，选择 {spec.name}。
                {provider === CHATGPT
                  ? "使用 Codex 额度，不改变系统默认。"
                  : "使用官方客户端运行。"}
              </p>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
                {account.available !== undefined && (
                  <span
                    className={
                      account.available
                        ? ""
                        : "text-amber-700 dark:text-amber-400"
                    }
                  >
                    {account.available ? "套餐额度可用" : "套餐额度暂不可用"}
                    {account.resetsAt
                      ? ` · 重置时间：${new Date(
                          account.resetsAt * 1000
                        ).toLocaleString()}`
                      : ""}
                  </span>
                )}
                {account.models?.length ? (
                  account.models.length > 3 ? (
                    <details className="basis-full">
                      <summary className="cursor-pointer hover:text-foreground">
                        查看 {account.models.length} 个模型
                      </summary>
                      <p className="break-all">{account.models.join(" · ")}</p>
                    </details>
                  ) : (
                    <span className="break-all">
                      {account.models.join(" · ")}
                    </span>
                  )
                ) : (
                  "暂无可用模型，请刷新或检查套餐权限。"
                )}
              </div>
            </>
          ) : (
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              {spec.hint}
              {pending && account.userCode && (
                <span className="mt-1 block">
                  在授权页输入设备码{" "}
                  <code className="select-all rounded bg-muted px-2 py-1 text-sm font-semibold">
                    {account.userCode}
                  </code>
                </span>
              )}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="mt-2 break-words text-sm text-red-600 dark:text-red-400"
            >
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {busy && <Loader2 className="size-4 animate-spin" />}
        {pending && link.current && (
          <button
            className={actionStyle}
            disabled={busy}
            onClick={() =>
              window.open(link.current, "_blank", "noopener,noreferrer")
            }
          >
            重新打开授权页
            <ArrowUpRight className="size-4" />
          </button>
        )}
        {pending && (
          <button
            className={actionStyle}
            disabled={busy}
            onClick={() => void manage("cancel")}
          >
            取消登录
          </button>
        )}
        {unavailable && spec.install && (
          <a
            className={actionStyle}
            href={spec.install}
            target="_blank"
            rel="noopener noreferrer"
          >
            安装客户端 <ArrowUpRight className="size-4" />
          </a>
        )}
        {provider === "kimi-code-sub" &&
          account &&
          !connected &&
          !pending &&
          !unavailable && (
            <KimiRegionPicker
              value={region}
              onChange={setRegion}
              disabled={busy}
            />
          )}
        {(connected || (unavailable && provider === CHATGPT)) && (
          <button
            className={actionStyle}
            disabled={busy}
            onClick={() => void manage("logout")}
          >
            断开连接
          </button>
        )}
        {account && !connected && !pending && !unavailable && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void manage(
                "start",
                provider === "kimi-code-sub" ? region : undefined
              )
            }
          >
            使用 {spec.name} 登录
            <ArrowUpRight className="size-3.5" />
          </Button>
        )}
        {(connected || unavailable || error) && (
          <button
            className={actionStyle}
            disabled={busy}
            onClick={() => void manage(connected ? "refresh" : "status")}
          >
            <RefreshCw className="size-3.5" />
            {error ? "重试" : "刷新"}
          </button>
        )}
      </div>
    </section>
  );
}
