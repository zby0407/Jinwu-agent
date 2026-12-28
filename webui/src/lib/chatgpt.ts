export const CHATGPT = "chatgpt";

export type ChatGPTStatus = {
  state: "disconnected" | "pending" | "connected" | "failed" | "unavailable";
  models?: string[];
  plan?: string;
  available?: boolean;
  resetsAt?: number;
  error?: string;
  authUrl?: string;
  userCode?: string;
};

export function codexFetch(url: string, init: RequestInit, local: boolean) {
  if (!local) return fetch(url, init);
  const target = new URL(url, window.location.origin);
  if (
    target.origin !== window.location.origin ||
    !target.pathname.startsWith("/be/api/codex/")
  ) {
    throw new Error("请在本机金乌中使用订阅账号。");
  }
  return fetch(url, {
    ...init,
    headers: { ...init.headers, "x-jw-local": "1" },
  });
}

export async function chatgptAccount(
  action: "status" | "start" | "cancel" | "logout"
) {
  const response = await codexFetch(
    "/be/api/codex/chatgpt",
    {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    },
    true
  );
  const data = (await response
    .json()
    .catch(() => null)) as ChatGPTStatus | null;
  if (!response.ok || !data?.state)
    throw new Error(data?.error || "无法连接本机 Codex，请重试。");
  return data;
}

export const SUBSCRIPTION_PROVIDERS = {
  chatgpt: {
    name: "ChatGPT",
    hosts: ["auth.openai.com"],
    hint: "在新会话使用套餐内的 Codex 额度，与 API 分开计费。",
    install: "",
  },
  "grok-sub": {
    name: "Grok",
    hosts: ["auth.x.ai", "accounts.x.ai", "x.ai", "grok.com", "www.grok.com"],
    hint: "使用有 Grok Build 权限的账号登录。",
    install: "https://x.ai/build",
  },
  "kimi-code-sub": {
    name: "Kimi Code",
    hosts: [
      "www.kimi.com",
      "kimi.com",
      "auth.kimi.com",
      "www.kimi.ai",
      "kimi.ai",
      "auth.kimi.ai",
    ],
    hint: "使用 Kimi 会员的编程额度。",
    install: "https://www.kimi.com/code/docs/",
  },
  "opencode-go-sub": {
    name: "OpenCode Go",
    hosts: ["opencode.ai", "www.opencode.ai", "auth.opencode.ai"],
    hint: "授权时选择已订阅 Go 的工作区。仅列出 Go 模型。",
    install: "https://opencode.ai/download",
  },
  "copilot-sub": {
    name: "GitHub Copilot",
    hosts: ["github.com"],
    hint: "使用已开通 Copilot 的 GitHub 账号。",
    install: "https://github.com/github/copilot-cli",
  },
};

export type SubscriptionProvider = keyof typeof SUBSCRIPTION_PROVIDERS;
export const subscriptionProviders = Object.keys(
  SUBSCRIPTION_PROVIDERS
) as SubscriptionProvider[];

export function isSubscription(
  provider?: string | null
): provider is SubscriptionProvider {
  return !!provider && Object.hasOwn(SUBSCRIPTION_PROVIDERS, provider);
}

export async function subscriptionAccount(
  provider: SubscriptionProvider,
  action: Parameters<typeof chatgptAccount>[0] | "refresh",
  region?: string
): Promise<ChatGPTStatus> {
  if (provider === CHATGPT)
    return chatgptAccount(action === "refresh" ? "status" : action);
  const response = await codexFetch(
    `/be/api/codex/subscriptions/${provider}`,
    {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, region }),
    },
    true
  );
  const data = (await response
    .json()
    .catch(() => null)) as ChatGPTStatus | null;
  if (!response.ok || !data?.state)
    throw new Error(data?.error || "无法连接本机订阅服务，请检查后端版本。");
  return data;
}
