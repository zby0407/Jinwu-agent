import { NextRequest, NextResponse } from "next/server";
import { getBaseWorkspaceDir, isCrossOrigin } from "@/lib/server/workspace";
import {
  createProject,
  listProjects,
  ProjectStoreError,
} from "@/lib/server/projects-store.js";

export const runtime = "nodejs";

function errorResponse(error: unknown, fallback: string) {
  if (error instanceof ProjectStoreError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 400 }
  );
}

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin project listing is not allowed." },
        { status: 403 }
      );
    }
    const base = await getBaseWorkspaceDir();
    const projects = await listProjects(base);
    return NextResponse.json(
      { projects },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "读取项目列表失败。");
  }
}

interface CreateProjectRequest {
  name?: unknown;
  id?: unknown;
  description?: unknown;
}

export async function POST(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin project creation is not allowed." },
        { status: 403 }
      );
    }

    let body: CreateProjectRequest;
    try {
      body = (await request.json()) as CreateProjectRequest;
    } catch {
      return NextResponse.json(
        { error: "A JSON request body is required." },
        { status: 400 }
      );
    }

    if (typeof body.name !== "string") {
      return NextResponse.json(
        { error: "需要有效的项目名称。" },
        { status: 400 }
      );
    }
    if (body.id !== undefined && body.id !== null && typeof body.id !== "string") {
      return NextResponse.json(
        { error: "项目目录 ID 无效。" },
        { status: 400 }
      );
    }
    if (
      body.description !== undefined &&
      body.description !== null &&
      typeof body.description !== "string"
    ) {
      return NextResponse.json(
        { error: "项目简介格式无效。" },
        { status: 400 }
      );
    }

    const base = await getBaseWorkspaceDir();
    const project = await createProject(base, {
      name: body.name,
      ...(typeof body.id === "string" ? { id: body.id } : {}),
      ...(typeof body.description === "string"
        ? { description: body.description }
        : {}),
    });
    return NextResponse.json({ project });
  } catch (error) {
    return errorResponse(error, "创建项目失败。");
  }
}
