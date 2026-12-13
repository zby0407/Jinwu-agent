import { NextRequest, NextResponse } from "next/server";
import { getBaseWorkspaceDir, isCrossOrigin } from "@/lib/server/workspace";
import {
  deleteProject,
  ProjectStoreError,
  updateProject,
} from "@/lib/server/projects-store.js";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof ProjectStoreError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 400 }
  );
}

interface UpdateProjectRequest {
  name?: unknown;
  description?: unknown;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin project update is not allowed." },
        { status: 403 }
      );
    }
    let body: UpdateProjectRequest;
    try {
      body = (await request.json()) as UpdateProjectRequest;
    } catch {
      return NextResponse.json(
        { error: "A JSON request body is required." },
        { status: 400 }
      );
    }
    if ("name" in body && typeof body.name !== "string") {
      return NextResponse.json(
        { error: "需要有效的项目名称。" },
        { status: 400 }
      );
    }
    if (
      "description" in body &&
      body.description !== null &&
      typeof body.description !== "string"
    ) {
      return NextResponse.json(
        { error: "项目简介格式无效。" },
        { status: 400 }
      );
    }
    const { id } = await context.params;
    const base = await getBaseWorkspaceDir();
    const patch: { name?: string; description?: string } = {};
    if (typeof body.name === "string") {
      patch.name = body.name;
    }
    if ("description" in body) {
      patch.description =
        typeof body.description === "string" ? body.description : "";
    }
    const project = await updateProject(base, id, patch);
    return NextResponse.json({ project });
  } catch (error) {
    return errorResponse(error, "更新项目失败。");
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin project deletion is not allowed." },
        { status: 403 }
      );
    }
    const { id } = await context.params;
    const base = await getBaseWorkspaceDir();
    const result = await deleteProject(base, id);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error, "删除项目失败。");
  }
}
