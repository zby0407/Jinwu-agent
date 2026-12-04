import { NextResponse } from "next/server";
import { backendLoopbackUrl } from "@/lib/server/backendLoopback";

export const dynamic = "force-dynamic";

// Ask the provider's live model API through the desktop bridge. The credential
// stays inside the Electron/Python side: the browser only sends the provider
// and, optionally, an unsaved key typed into the form.
const BRIDGE_URL = process.env.JW_DESKTOP_BRIDGE_URL;
const BRIDGE_TICKET = process.env.JW_DESKTOP_BRIDGE_TICKET;
const TIMEOUT_MS = 45_000;

export async function POST(request: Request) {
  const useBridge = Boolean(BRIDGE_URL && BRIDGE_TICKET);
  if (!useBridge && !backendLoopbackUrl("/api/model-config/models")) {
    return NextResponse.json(
      {
        ok: false,
        available: false,
        error: "后端模型配置服务不可用。",
      },
      { status: 409 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求内容不是有效 JSON。" },
      { status: 400 }
    );
  }

  let modelsUrl: string;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (useBridge) {
    try {
      const parsed = new URL(BRIDGE_URL as string);
      parsed.pathname = "/provider-models";
      modelsUrl = parsed.toString();
      headers["x-jw-bridge-ticket"] = BRIDGE_TICKET as string;
    } catch {
      return NextResponse.json(
        { ok: false, error: "桌面设置服务地址无效。" },
        { status: 502 }
      );
    }
  } else {
    modelsUrl = backendLoopbackUrl("/api/model-config/models") as string;
  }

  try {
    const response = await fetch(modelsUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return NextResponse.json(payload, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "无法连接桌面设置服务。",
      },
      { status: 502 }
    );
  }
}
