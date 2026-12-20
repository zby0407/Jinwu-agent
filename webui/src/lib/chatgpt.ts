export const CHATGPT = "chatgpt";

export type ChatGPTStatus = {
  state: "disconnected" | "pending" | "connected" | "failed" | "unavailable";
  models?: string[];
  plan?: string;
  available?: boolean;
  resetsAt?: number;
  error?: string;
  authUrl?: string;
};

export function codexFetch(url: string, init: RequestInit, local: boolean) {
  if (!local) return fetch(url, init);
  const target = new URL(url, window.location.origin);
  if (target.origin !== window.location.origin || !target.pathname.startsWith("/be/api/codex/")) {
    throw new Error("请使用本机金乌连接 ChatGPT。");
  }
  return fetch(url, { ...init, headers: { ...init.headers, "x-jw-local": "1" } });
}

export async function chatgptAccount(action: "status" | "start" | "cancel" | "logout") {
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
  const data = (await response.json().catch(() => null)) as ChatGPTStatus | null;
  if (!response.ok || !data?.state) throw new Error(data?.error || "无法连接本机 Codex，请重试。");
  return data;
}
