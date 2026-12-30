// API for Jinwu's 3-layer memory audit history (read-only from `.index.sqlite3`)
// and aggregated 3-layer observability statistics.
//   GET ?scope=bot|project|global&event=ADD|...&memory_id=O-...&limit=200

import { type NextRequest, NextResponse } from "next/server";
import { isCrossOrigin, listMemoryHistory } from "@/lib/server/memory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin access not allowed." },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const sp = request.nextUrl.searchParams;
    const scope = sp.get("scope") || undefined;
    const event = sp.get("event") || undefined;
    const memoryId = sp.get("memory_id") || undefined;
    const rawLimit = Number(sp.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : undefined;

    const data = await listMemoryHistory({
      scope,
      event,
      memoryId,
      limit,
    });
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "加载记忆审计历史失败。",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
}
