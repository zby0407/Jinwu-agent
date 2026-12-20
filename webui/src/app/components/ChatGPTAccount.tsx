"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ExternalLink as ArrowUpRight,
  LoaderCircle as Loader2,
  RotateCw as RefreshCw,
} from "@/components/kubai-icons";
import { chatgptAccount, type ChatGPTStatus } from "@/lib/chatgpt";
import { MODEL_MANAGEMENT_CHANGED_EVENT } from "@/app/hooks/useAvailableModels";

const actionStyle =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-[var(--brand)] hover:bg-muted disabled:opacity-50";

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
      className="mb-6 border-b border-border pb-5 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h3 className="text-base font-semibold">ChatGPT</h3>
          <span
            role="status"
            className={connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}
          >
            {connected
              ? `已连接${account.plan ? ` · ${account.plan}` : ""}`
              : pending
              ? "等待浏览器授权…"
              : unavailable
              ? "暂不可用"
              : account
              ? "未连接"
              : error
              ? "暂不可用"
              : "正在检查…"}
          </span>
        </div>
        <div className="flex items-center gap-1">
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
            <button
              className={actionStyle}
              disabled={busy}
              onClick={() => void manage("start")}
            >
              使用 ChatGPT 登录
              <ArrowUpRight className="size-4" />
            </button>
          )}
          {(connected || error) && (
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
      </div>
      <p className="mt-1 leading-6 text-muted-foreground">
        使用 ChatGPT 套餐内的 Codex 额度，模型和用量以账号权限为准。OpenAI API 单独计费，不会自动切换。
      </p>
      {connected && (
        <>
          <p className="mt-2 leading-6">
            在新会话的模型菜单选择 ChatGPT。现有会话、后台任务和默认账号不变。
          </p>
          <p className="mt-1 break-words text-xs leading-5 text-muted-foreground">
            {account.models?.length ? account.models.join(" · ") : "暂无可用模型，请刷新或检查套餐权限。"}
          </p>
          {account.available !== undefined && (
            <p
              className={`mt-2 text-xs ${account.available ? "text-muted-foreground" : "text-amber-600"}`}
            >
              {account.available ? "套餐额度可用" : "套餐额度暂不可用"}
              {account.resetsAt
                ? ` · 主额度窗口重置：${new Date(account.resetsAt * 1000).toLocaleString()}`
                : ""}
            </p>
          )}
        </>
      )}
      {error && (
        <p
          role="alert"
          className="mt-2 text-sm text-red-600"
        >
          {error}
        </p>
      )}
    </section>
  );
}
