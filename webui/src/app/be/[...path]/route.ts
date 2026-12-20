/**
 * Same-origin proxy to the local JW backend.
 *
 * In gateway deployments the reverse proxy mounts the agent runtime at /be
 * before traffic reaches Next. In single-user mode there is no gateway, so
 * this route plays that role: the browser only ever talks to its own origin,
 * which eliminates CORS, saved-backend-address drift, loopback probing and
 * LAN/phone access failures in one move.
 *
 * The backend bind address is resolved server-side (env > config.yaml >
 * 127.0.0.1:6174) exactly like /api/jw-config; secrets are never touched.
 */
import { promises as fs } from "fs";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "x-jw-chat-bridge",
]);

function jwConfigPath(): string {
  const home = process.env.HOME || "";
  return `${home}/.config/jw/config.yaml`;
}

let cachedBackend: string | null = null;

async function resolveBackendBase(): Promise<string> {
  const envUrl = process.env.JW_BACKEND_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, "");
  const envPort = process.env.JW_LANGGRAPH_DEV_PORT?.trim();
  if (envPort && /^\d+$/.test(envPort)) {
    return `http://127.0.0.1:${envPort}`;
  }
  if (!cachedBackend) {
    let port = 6174;
    try {
      const yaml = await fs.readFile(jwConfigPath(), "utf-8");
      const m = yaml.match(/^\s*langgraph_dev_port:\s*(\d+)\s*$/m);
      if (m) port = parseInt(m[1], 10);
    } catch {
      // No config file — default port.
    }
    cachedBackend = `http://127.0.0.1:${port}`;
    // The port is user configuration that can change across restarts; cache
    // briefly only. In dev the server reloads on edit anyway, so a module
    // scope cache keyed forever is fine for config.yaml which rarely moves.
  }
  return cachedBackend;
}

async function proxy(request: NextRequest, path: string[]): Promise<Response> {
  const base = await resolveBackendBase();
  const suffix = path.map((segment) => encodeURIComponent(segment)).join("/");
  const search = request.nextUrl.search || "";
  const url = `${base}/${suffix}${search}`;

  const headers = new Headers();
  for (const [key, value] of request.headers.entries()) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  }

  const hasBody = !["GET", "HEAD"].includes(request.method);
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      // @ts-expect-error Node fetch requires duplex for streaming bodies
      duplex: hasBody ? "half" : undefined,
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    return new Response(
      JSON.stringify({ error: "backend unreachable" }),
      { status: 502, headers: { "content-type": "application/json" } }
    );
  }

  const responseHeaders = new Headers();
  for (const [key, value] of upstream.headers.entries()) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) responseHeaders.set(key, value);
  }
  // The proxy body is passed through untouched so SSE/ndjson streams flow
  // token by token instead of buffering to completion.
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: RouteContext) {
  return proxy(request, (await context.params).path);
}
export async function POST(request: NextRequest, context: RouteContext) {
  return proxy(request, (await context.params).path);
}
export async function PUT(request: NextRequest, context: RouteContext) {
  return proxy(request, (await context.params).path);
}
export async function PATCH(request: NextRequest, context: RouteContext) {
  return proxy(request, (await context.params).path);
}
export async function DELETE(request: NextRequest, context: RouteContext) {
  return proxy(request, (await context.params).path);
}
