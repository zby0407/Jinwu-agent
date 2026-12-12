import { promises as fs } from "fs";
import { join } from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  getBaseWorkspaceDir,
  hasControlChar,
  isCrossOrigin,
} from "@/lib/server/workspace";
import { projectSlug } from "@/lib/server/workspace-binding-registry.js";

export const runtime = "nodejs";

const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

interface ProjectRow {
  id: string;
  createdAt: string;
  runs: number;
}

async function readProjectRow(
  base: string,
  entryName: string
): Promise<ProjectRow | null> {
  if (!PROJECT_ID.test(entryName)) return null;
  let createdAt = "";
  try {
    const raw = JSON.parse(
      await fs.readFile(join(base, "projects", entryName, "project.json"), "utf-8")
    );
    if (raw && typeof raw.created_at === "string") createdAt = raw.created_at;
  } catch {
    // Projects without a readable project.json still show up.
  }
  let runs = 0;
  try {
    const entries = await fs.readdir(join(base, "projects", entryName, "runs"), {
      withFileTypes: true,
    });
    runs = entries.filter((e) => e.isDirectory() && e.name.startsWith("run_"))
      .length;
  } catch {
    // No runs directory yet.
  }
  return { id: entryName, createdAt, runs };
}

export async function GET(_request: NextRequest) {
  try {
    if (isCrossOrigin(_request)) {
      return NextResponse.json(
        { error: "Cross-origin project listing is not allowed." },
        { status: 403 }
      );
    }
    const base = await getBaseWorkspaceDir();
    let entries: import("fs").Dirent[] = [];
    try {
      entries = await fs.readdir(join(base, "projects"), { withFileTypes: true });
    } catch {
      entries = [];
    }
    const rows: ProjectRow[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const row = await readProjectRow(base, entry.name);
      if (row) rows.push(row);
    }
    rows.sort((a, b) => a.id.localeCompare(b.id));
    return NextResponse.json(
      { projects: rows },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
          : "读取项目列表失败。",
      },
      { status: 400 }
    );
  }
}

interface CreateProjectRequest {
  name?: unknown;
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

    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || hasControlChar(name)) {
      return NextResponse.json(
        { error: "需要有效的项目名称。" },
        { status: 400 }
      );
    }
    const projectId = projectSlug(name);
    if (!PROJECT_ID.test(projectId)) {
      return NextResponse.json(
        { error: "项目名称只能包含字母、数字、点、下划线和中划线。" },
        { status: 400 }
      );
    }

    const base = await getBaseWorkspaceDir();
    // Ensure the projects root exists on fresh deployments, then create the
    // project itself non-recursively so an existing project still 409s.
    await fs.mkdir(join(base, "projects"), { recursive: true });
    const projectRoot = join(base, "projects", projectId);
    try {
      await fs.mkdir(projectRoot, { recursive: false });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        return NextResponse.json(
          { error: `项目 ${projectId} 已存在。` },
          { status: 409 }
        );
      }
      throw error;
    }
    const createdAt = new Date().toISOString();
    await fs.writeFile(
      join(projectRoot, "project.json"),
      JSON.stringify(
        {
          schema_version: 2,
          project_id: projectId,
          created_at: createdAt,
          continuity_policy: {
            shared_root: "shared",
            task_runs_are_isolated: false,
            prior_runs_are_not_implicitly_loaded: true,
          },
        },
        null,
        2
      ) + "\n",
      { encoding: "utf8", flag: "wx" }
    );
    await fs.mkdir(join(projectRoot, "runs"), { recursive: true });
    return NextResponse.json({ project: { id: projectId, createdAt } });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
          : "创建项目失败。",
      },
      { status: 400 }
    );
  }
}
