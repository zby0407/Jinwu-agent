"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink as ArrowUpRight,
  LoaderCircle as Loader2,
  RotateCw as RefreshCw,
} from "@/components/kubai-icons";
import { BrandLogoSvg, OPENAI_ICON } from "@/lib/providerIcons";
import { Button } from "@/components/ui/button";
import { chatgptAccount, type ChatGPTStatus } from "@/lib/chatgpt";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";

const actionStyle =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] text-foreground hover:bg-muted disabled:opacity-50";

export function ChatGPTAccount() {
  const [account, setAccount] = useState<ChatGPTStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const link = useRef("");
  const request = useRef(0);
  const previous = useRef<string | undefined>(undefined);
  const manage = useCallback(async (action: Parameters<typeof chatgptAccount>[0]) => {
    const current = ++request.current;
    if (action !== "status") setBusy(true);
    try {
      const { authUrl, ...next } = await chatgptAccount(action);
      if (current !== request.current) return;
      if (action === "start" && authUrl) {
        const url = new URL(authUrl);
        if (
          url.origin !== "https://auth.openai.com" ||
          url.pathname !== "/oauth/authorize" ||
          url.username ||
          url.password
        )
          throw new Error("授权地址无效，请取消后重试。");
        link.current = authUrl;
        window.open(authUrl, "_blank", "noopener,noreferrer");
      }
      if (next.state !== "pending") link.current = "";
      if (previous.current && (previous.current !== next.state || next.state === "connected")) {
        window.dispatchEvent(new Event(MODEL_MANAGEMENT_CHANGED_EVENT));
      }
      previous.current = next.state;
      setAccount(next);
      setError(next.error || (next.state === "failed" ? "授权未完成或已过期，请重试。" : ""));
    } catch (e) {
      if (current === request.current) setError(e instanceof Error ? e.message : "连接失败，请重试。");
    } finally {
      if (current === request.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void manage("status");
    const active = request;
    return () => {
      active.current++;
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
      aria-label="ChatGPT 账号"
      className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-border py-5 text-sm"
    >
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <BrandLogoSvg
          icon={OPENAI_ICON}
          className="size-5 shrink-0"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h4 className="text-sm font-medium">ChatGPT</h4>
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
                新会话中打开模型菜单，选择 ChatGPT。使用 Codex 额度，不改变系统默认。
              </p>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
                {account.available !== undefined && (
                  <span className={account.available ? "" : "text-amber-700 dark:text-amber-400"}>
                    {account.available ? "套餐额度可用" : "套餐额度暂不可用"}
                    {account.resetsAt
                      ? ` · 重置时间：${new Date(account.resetsAt * 1000).toLocaleString()}`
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
                    <span className="break-all">{account.models.join(" · ")}</span>
                  )
                ) : (
                  "暂无可用模型，请刷新或检查套餐权限。"
                )}
              </div>
            </>
          ) : (
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
              在新会话使用套餐内的 Codex 额度，与 API 分开计费。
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
            onClick={() => window.open(link.current, "_blank", "noopener,noreferrer")}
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
        {(connected || unavailable) && (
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
            onClick={() => void manage("start")}
          >
            使用 ChatGPT 登录
            <ArrowUpRight className="size-3.5" />
          </Button>
        )}
        {(connected || unavailable || error) && (
          <button
            className={actionStyle}
            disabled={busy}
            onClick={() => void manage("status")}
          >
            <RefreshCw className="size-3.5" />
            {error ? "重试" : "刷新"}
          </button>
        )}
      </div>
    </section>
  );
}
