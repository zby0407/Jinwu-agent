import { NextRequest, NextResponse } from "next/server";
import { getWorkspaceDir, isCrossOrigin } from "@/lib/server/workspace";
import { readWorkspaceGitStatus } from "@/lib/server/workspaceGit";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin workspace access is not allowed." },
        { status: 403 }
      );
    }
    const workspaceDir = await getWorkspaceDir(
      request.nextUrl.searchParams.get("threadId")
    );
    return NextResponse.json(await readWorkspaceGitStatus(workspaceDir), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "无法读取工作区 git 状态。",
      },
      { status: 400 }
    );
  }
}
