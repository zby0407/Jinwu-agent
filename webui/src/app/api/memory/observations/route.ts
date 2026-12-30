// API for Jinwu's 3-layer observations graph and lifecycle mutations.
//   GET   ?include_invalidated=true&scope=...&project_id=...&bot_id=...
//   PATCH { path, action: "pin" | "unpin" | "invalidate" | "restore", reason? }

import { type NextRequest, NextResponse } from "next/server";
import {
  isCrossOrigin,
  listObservations,
  mutateObservation,
  MemoryNotFoundError,
  MemoryPathError,
  type ObservationAction,
} from "@/lib/server/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

const VALID_ACTIONS = new Set<ObservationAction>([
  "pin",
  "unpin",
  "invalidate",
  "restore",
]);

function fail(error: unknown, fallbackMessage: string) {
  if (error instanceof MemoryNotFoundError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }
  if (error instanceof MemoryPathError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status, headers: NO_STORE_HEADERS }
    );
  }
  return NextResponse.json(
    {
      error: error instanceof Error ? error.message : fallbackMessage,
    },
    { status: 400, headers: NO_STORE_HEADERS }
  );
}

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin access not allowed." },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const sp = request.nextUrl.searchParams;
    const rawInclude = sp.get("include_invalidated") || "";
    const includeInvalidated =
      rawInclude === "1" || rawInclude.toLowerCase() === "true";
    const scope = sp.get("scope") || undefined;
    const projectId = sp.get("project_id") || undefined;
    const botId = sp.get("bot_id") || undefined;

    return NextResponse.json(
      await listObservations({
        includeInvalidated,
        scope,
        projectId,
        projectSlug: sp.get("project_slug") ?? undefined,
        botId,
      }),
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return fail(error, "加载观察记录失败。");
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin access not allowed." },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const body = (await request.json().catch(() => null)) as {
      path?: unknown;
      action?: unknown;
      pinned?: unknown;
      status?: unknown;
      reason?: unknown;
    } | null;

    if (!body || typeof body.path !== "string" || !body.path.trim()) {
      return NextResponse.json(
        { error: "必须提供观察记录文件路径。" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const action =
      typeof body.action === "string" &&
      VALID_ACTIONS.has(body.action as ObservationAction)
        ? (body.action as ObservationAction)
        : undefined;
    const pinned = typeof body.pinned === "boolean" ? body.pinned : undefined;
    const status =
      body.status === "active" || body.status === "invalidated"
        ? body.status
        : undefined;

    if (!action && pinned === undefined && status === undefined) {
      return NextResponse.json(
        { error: "必须指定有效的操作（pin / unpin / invalidate / restore）。" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const node = await mutateObservation({
      path: body.path,
      action,
      pinned,
      status,
      reason: typeof body.reason === "string" ? body.reason : undefined,
    });

    return NextResponse.json({ node }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return fail(error, "更新观察记录状态失败。");
  }
}
