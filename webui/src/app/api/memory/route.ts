// API for Jinwu's 3-layer memory files (`~/.jw/memories`).
//   GET                  → list memory files + resolved projects & bots metadata
//   GET ?path=<rel>      → read one text file's content (404 if not yet created)
//   PUT  {path, content} → create or overwrite a text file (atomic, locked)
//   DELETE ?path=<rel>   → delete a file
//
// All requests are same-origin only (loopback dev UI, no auth) and pass through
// the traversal/symlink guards in lib/server/memory.ts.

import { NextRequest, NextResponse } from "next/server";
import {
  listMemory,
  readMemory,
  writeMemory,
  deleteMemory,
  isCrossOrigin,
  MemoryPathError,
  MemoryNotFoundError,
} from "@/lib/server/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

// Reject oversized request bodies before buffering/parsing them. The precise
// per-content cap lives in writeMemory; this is a coarse upfront guard (a 1MB
// content string JSON-encodes larger, so allow generous headroom).
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function fail(error: unknown, fallbackStatus = 400) {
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
      error: error instanceof Error ? error.message : "记忆请求失败。",
    },
    { status: fallbackStatus, headers: NO_STORE_HEADERS }
  );
}

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return fail(
        new MemoryPathError(
          "OUTSIDE_ROOT",
          "Cross-origin memory access is not allowed.",
          403
        )
      );
    }
    const path = request.nextUrl.searchParams.get("path");
    if (path) {
      const file = await readMemory(path);
      return NextResponse.json(file, { headers: NO_STORE_HEADERS });
    }
    return NextResponse.json(await listMemory(), { headers: NO_STORE_HEADERS });
  } catch (error) {
    return fail(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return fail(
        new MemoryPathError(
          "OUTSIDE_ROOT",
          "Cross-origin memory access is not allowed.",
          403
        )
      );
    }
    const declaredLen = Number(request.headers.get("content-length") || 0);
    if (declaredLen > MAX_BODY_BYTES) {
      return fail(new Error("请求内容过大。"), 413);
    }
    const body = (await request.json().catch(() => null)) as {
      path?: unknown;
      content?: unknown;
    } | null;
    if (!body || typeof body.path !== "string") {
      return fail(new Error("必须提供文件路径。"));
    }
    if (typeof body.content !== "string") {
      return fail(new Error("必须提供文件内容。"));
    }
    const file = await writeMemory(body.path, body.content);
    return NextResponse.json(file, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return fail(
        new MemoryPathError(
          "OUTSIDE_ROOT",
          "Cross-origin memory access is not allowed.",
          403
        )
      );
    }
    const path = request.nextUrl.searchParams.get("path");
    if (!path) return fail(new Error("必须提供文件路径。"));
    await deleteMemory(path);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return fail(error);
  }
}
