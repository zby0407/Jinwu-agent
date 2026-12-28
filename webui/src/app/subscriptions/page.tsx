"use client";

import { useState, useEffect, useRef } from "react";
import { codexFetch } from "@/lib/chatgpt";
import { Button } from "@/components/ui/button";
import "@xterm/xterm/css/xterm.css";

const sources = {
  kimi: {
    name: "Kimi Code",
    install: "npm i -g @moonshot-ai/kimi-code",
    login: "kimi login",
    hint: "使用 Kimi Code 会员登录。只保留官方 OAuth 提供商，额度与其他客户端共享。",
  },
  copilot: {
    name: "GitHub Copilot",
    install: "npm i -g @github/copilot",
    login: "copilot login",
    hint: "登录有 Copilot 席位的 GitHub 账号。请确认组织策略、AI Credits 和额外用量预算，勿配置 BYOK。",
  },
  claude: {
    name: "Claude Code",
    install: "npm i -g @anthropic-ai/claude-code",
    login: "claude",
    hint: "直接在下方原版终端中完成内置认证和工具审批。用 /status 核对 Claude 订阅，API 账号及额外用量可能收费。按 Esc 中断。",
  },
  qwen: {
    name: "Qwen Code",
    install: "npm i -g @qwen-code/qwen-code",
    login: "qwen",
    hint: "用 /auth 选择 Qwen Account with Subscription（chat.qwen.ai Plus / Pro）。旧免费 OAuth 已停止。连接成功也可能尚未登录。",
  },
  grok: {
    name: "Grok Build",
    install: "curl -fsSL https://x.ai/cli/unified/install.sh | bash",
    login: "grok login",
    hint: "登录有 Build 权益的账号。请使用第一方 Grok 模型，第三方模型可能直接消耗额外积分。",
  },
  go: {
    name: "OpenCode Go",
    install: "npm i -g opencode-ai",
    login: "opencode",
    hint: "在 /connect 选 OpenCode 登录（或按官方提示配置 Go 订阅 Key），/models 选 opencode-go/ 模型。请关闭 Go 的 Use balance，Teams 默认开启，超额可扣余额。不要选 Zen 按量模型。",
  },
};
type Source = keyof typeof sources;
type Update = {
  type: string;
  text: string;
  key?: string;
  title?: string;
  detail?: string;
  option?: string;
  reason?: string;
};
type Connection = {
  source: Source;
  token: string;
  model?: string;
  terminal?: boolean;
};
const loginLabels = {
  oauth: "官方 OAuth 已配置，有效期和套餐待核实",
  unverified: "未确认独立的 Kimi Code 会员登录",
  signedOut: "客户端报告未登录",
  signedIn: "客户端报告已登录，套餐待核实",
  other: "已登录其他认证方式，请先核对计费",
  unknown: "登录状态未知，请在官方客户端核对",
};
type Status = {
  installed: boolean;
  supported: boolean;
  login: keyof typeof loginLabels;
};
async function call<T = void>(params: object): Promise<T> {
  const res = await codexFetch(
    "/be/api/codex/local-agent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      cache: "no-store",
      keepalive: "action" in params && params.action === "close",
    },
    true
  );
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "连接失败");
  return result;
}

export default function Subscriptions() {
  const [source, select] = useState<Source>("kimi");
  const [conn, setConn] = useState<Connection>();
  const [status, setStatus] = useState<Status>();
  const [refresh, reload] = useState(0);
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<Update[]>([]);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [requests, setRequests] = useState<Update[]>([]);
  const terminal = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const spec = sources[source];

  useEffect(() => {
    let live = true;
    call<Status>({ source, action: "status" })
      .then((data) => {
        if (live) setStatus(data);
      })
      .catch(() => {
        if (live) setError("请使用本机 localhost 金乌页面并检查后端连接。");
      });
    return () => {
      live = false;
    };
  }, [source, refresh]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [history, requests]);

  function end(message = "") {
    setConn(undefined);
    if (!message) setHistory([]);
    setPrompt("");
    reload((n) => n + 1);
    setRunning(false);
    confirm(false);
    setRequests([]);
    setError(message);
  }
  async function open() {
    setBusy(true);
    setError("");
    setHistory([]);
    try {
      const data = await call<Connection>({
        action: "open",
        source,
        confirmed,
      });
      setConn({ ...data, source });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!conn) return;
    let active = true;
    const { token, source } = conn;
    const send = (action: string, params = {}) =>
      call<{ events: Update[] }>({ source, token, action, ...params });
    const close = () => {
      if (active) {
        active = false;
        void send("close").catch(() => {});
      }
    };
    window.addEventListener("pagehide", close);
    let dispose = () => {};
    async function stream() {
      let write: ((text: string) => void) | undefined;
      if (conn?.terminal) {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
        ]);
        if (!active || !terminal.current) return;
        const term = new Terminal({
          fontSize: 14,
          scrollback: 1500,
          allowProposedApi: false,
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(terminal.current);
        let chain = Promise.resolve();
        function enqueue(action: string, params: object) {
          chain = chain
            .then(async () => {
              if (active) await send(action, params);
            })
            .catch((e) => {
              if (active) end(e.message);
            });
        }
        term.onResize((size) => enqueue("resize", size));
        term.onData((text) => enqueue("input", { text }));
        const observer = new ResizeObserver(() => fit.fit());
        observer.observe(terminal.current);
        fit.fit();
        term.focus();
        write = (text) => term.write(text);
        dispose = () => {
          observer.disconnect();
          term.dispose();
        };
      }
      while (active) {
        const { events } = await send("poll");
        if (!active) return;
        for (const event of events) {
          if (event.type === "error") {
            end(event.text);
            return;
          }
          if (event.type === "terminal") {
            write?.(event.text);
            continue;
          }
          if (event.type === "permission") {
            setRequests((old) => [...old, event]);
            continue;
          }
          if (event.type === "done") {
            setRunning(false);
            setRequests([]);
            if (event.reason === "end_turn") continue;
            event.text = "本轮结束 · " + event.reason;
          }
          setHistory((old) => {
            const last = old.at(-1);
            if (event.type === "text" && last?.type === "text")
              return [
                ...old.slice(0, -1),
                { ...last, text: last.text + event.text },
              ];
            return [...old, event];
          });
        }
      }
    }
    void stream().catch((e) => {
      if (active) end(e.message);
    });
    return () => {
      window.removeEventListener("pagehide", close);
      close();
      dispose();
    };
  }, [conn]);

  async function submit() {
    if (!conn || running || !prompt.trim()) return;
    setError("");
    setRunning(true);
    setHistory((old) => [...old, { type: "user", text: prompt }]);
    setPrompt("");
    try {
      await call({ action: "prompt", source, token: conn.token, text: prompt });
    } catch (e) {
      end((e as Error).message);
    }
  }
  function approve(key: string, allow: boolean) {
    setRequests((old) => old.filter((r) => r.key !== key));
    void call({
      action: "approve",
      source,
      token: conn?.token,
      key,
      allow,
    }).catch((e) => end(e.message));
  }
  const home = '"$HOME/.jw-subscriptions/' + source + '"';
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-5 py-8 text-sm text-foreground">
      <header className="flex items-center justify-between">
        <div>
          <p className="mb-1 text-xs text-muted-foreground">金乌 / 本人交互</p>
          <h1 className="text-2xl font-semibold">
            {conn ? spec.name : "本机订阅会话"}
          </h1>
        </div>
        {conn && (
          <Button
            variant="outline"
            onClick={() => end()}
          >
            {running ? "停止并结束会话" : "结束会话"}
          </Button>
        )}
      </header>
      {!conn ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(Object.keys(sources) as Source[]).map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={source === id}
                disabled={busy}
                onClick={() => {
                  select(id);
                  setStatus(undefined);
                  reload((n) => n + 1);
                  setHistory([]);
                  setPrompt("");
                  confirm(false);
                  setError("");
                }}
                className="aria-pressed:bg-primary/10 rounded-xl border px-4 py-3 text-left font-medium hover:bg-muted aria-pressed:border-primary"
              >
                {sources[id].name}
              </button>
            ))}
          </div>
          <section className="space-y-3 rounded-2xl border p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">
                {spec.name} ·{" "}
                {status
                  ? !status.supported
                    ? "需要 macOS 或 Linux"
                    : status.installed
                    ? "已找到客户端"
                    : "未在后端 PATH 找到客户端"
                  : "检测中"}
              </h2>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setStatus(undefined);
                  reload((n) => n + 1);
                }}
              >
                重新检测
              </Button>
            </div>
            {status?.installed && (
              <p role="status">{loginLabels[status.login]}</p>
            )}
            {status && !status.installed && (
              <code className="block break-all rounded-lg bg-muted p-3">
                {spec.install}
              </code>
            )}
            <p>
              {source === "claude"
                ? "可在原版终端内登录，也可先在本机执行"
                : "首次使用请在本机终端执行，完成登录后退出客户端，点击「重新检测」"}
            </p>
            <code className="block select-all break-all rounded-lg bg-muted p-3 text-xs leading-6">
              mkdir -p -m 700 {home} &amp;&amp; (cd {home} &amp;&amp; env -i
              HOME="$PWD" PATH="$PATH" TERM="$TERM" LANG="$LANG" {spec.login})
            </code>
            <p className="leading-6">{spec.hint}</p>
            <p className="text-xs leading-5 text-muted-foreground">
              登录和额度以官方客户端为准。专用目录请勿添加其他账号、自动审批或插件。每个窗口使用独立空目录，客户端仍有本机用户权限，可能读取文件并向云端发送内容。关闭后金乌不保留记录，官方客户端可能留存。
            </p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
                disabled={busy}
              />
              我会核对本人订阅和计费设置，知悉可能产生额外费用。
            </label>
            <Button
              onClick={open}
              disabled={
                busy || !confirmed || !status?.installed || !status.supported
              }
            >
              {busy
                ? "正在连接…"
                : source === "claude"
                ? "打开原版 Claude Code"
                : "连接官方客户端"}
            </Button>
          </section>
        </>
      ) : (
        <p className="break-all text-muted-foreground">
          {conn.terminal
            ? spec.hint
            : `已连接 · ${
                conn.model || "客户端默认模型"
              } · 登录与剩余额度未独立核实`}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-destructive/10 p-3 text-destructive"
        >
          {error}
        </p>
      )}
      {conn?.terminal ? (
        <div
          ref={terminal}
          className="h-[68vh] rounded-xl bg-black p-3"
        />
      ) : (
        <>
          {(conn || history.length > 0) && (
            <div
              className="h-[48vh] space-y-4 overflow-y-auto rounded-xl border p-4"
              aria-live="polite"
            >
              {!history.length && (
                <p className="text-muted-foreground">
                  新会话 · 仅发送你在这里输入的文字
                </p>
              )}
              {history.map((e, i) => (
                <p
                  key={i}
                  className={`whitespace-pre-wrap break-words ${
                    e.type === "user"
                      ? "ml-auto w-fit max-w-[85%] rounded-xl bg-muted px-4 py-2"
                      : e.type === "text"
                      ? "leading-7"
                      : "text-xs text-muted-foreground"
                  }`}
                >
                  {e.text}
                </p>
              ))}
              {running && (
                <p className="text-muted-foreground">
                  {requests.length ? "等待工具审批" : "处理中…"}
                </p>
              )}
              <div ref={bottom} />
            </div>
          )}
          {requests.map((r) => (
            <section
              key={r.key}
              className="space-y-2 rounded-xl border p-4"
            >
              <strong>{r.title}</strong>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all text-xs">
                {r.detail}
              </pre>
              <div className="flex gap-3">
                <Button
                  variant="outline"
                  onClick={() => approve(r.key!, false)}
                >
                  拒绝
                </Button>
                <Button onClick={() => approve(r.key!, true)}>
                  仅允许一次 · {r.option}
                </Button>
              </div>
            </section>
          ))}
          {conn && (
            <form
              className="flex items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                aria-label="消息"
                placeholder="输入消息"
                maxLength={32000}
                className="min-h-20 flex-1 rounded-xl border bg-background p-3"
              />
              <Button
                disabled={running || !prompt.trim()}
                type="submit"
              >
                发送
              </Button>
            </form>
          )}
        </>
      )}
    </main>
  );
}
