import { promises as fs } from "fs";
import { extname } from "path";
import { NextRequest, NextResponse } from "next/server";
import { getWorkspaceDir, safeResolve, isHiddenEntry, isCrossOrigin } from "@/lib/server/workspace";
import { projectSources, resolveProjectPath } from "@/lib/server/projectFiles";

export const runtime = "nodejs";

// Cap how many entries a single directory listing returns so a pathological
// directory can't stall the UI or the response.
const MAX_ENTRIES = 2000;
// Bound recursive walks (the "by type" view) by depth too.
const MAX_DEPTH = 12;

export interface WorkspaceEntry {
  name: string;
  /** Path relative to the workspace root, e.g. "artifacts/report.md". */
  path: string;
  type: "dir" | "file";
  size: number;
  /** Last-modified epoch ms. */
  mtime: number;
  /** Lowercase extension without the dot, "" for none/dirs. */
  ext: string;
  sourceRun?: string;
  sourceLabel?: string;
  readOnly?: boolean;
}

/**
 * Recursively collect *files* (not dirs) under `relDir`, skipping the hidden/
 * noise set and never following symlinks (so it can't loop or escape). Used by
 * the artifacts "by type" view. Bounded by MAX_DEPTH and MAX_ENTRIES.
 */
async function walkFiles(
  workspaceDir: string,
  relDir: string,
  depth: number,
  out: WorkspaceEntry[],
  project = false
): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_ENTRIES) return;
  let dir: string;
  try {
    dir = project
      ? await resolveProjectPath(workspaceDir, relDir, true)
      : await safeResolve(workspaceDir, relDir || "");
  } catch {
    return;
  }
  let dirents;
  try {
    dirents = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const dirent of dirents) {
    if (out.length >= MAX_ENTRIES) break;
    if (isHiddenEntry(dirent.name)) continue;
    // Don't follow symlinks during the recursive walk — avoids loops and any
    // escape; a symlinked file is simply omitted from the by-type view.
    if (dirent.isSymbolicLink()) continue;
    const childRel = relDir ? `${relDir}/${dirent.name}` : dirent.name;
    if (dirent.isDirectory()) {
      await walkFiles(workspaceDir, childRel, depth + 1, out, project);
    } else if (dirent.isFile()) {
      try {
        const st = await fs.stat(
          project
            ? await resolveProjectPath(workspaceDir, childRel, false)
            : await safeResolve(workspaceDir, childRel)
        );
        out.push({
          name: dirent.name,
          path: childRel,
          type: "file",
          size: st.size,
          mtime: st.mtimeMs,
          ext: extname(dirent.name).slice(1).toLowerCase(),
        });
      } catch {
        continue;
      }
    }
  }
}

async function listDirectory(
  workspaceDir: string,
  relPath: string,
  entries: WorkspaceEntry[],
  project = false
) {
  const dir = project
    ? await resolveProjectPath(workspaceDir, relPath, true)
    : await safeResolve(workspaceDir, relPath);
  if (!(await fs.stat(dir)).isDirectory()) throw new Error("目标不是目录。");
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  for (const dirent of dirents) {
    if (entries.length >= MAX_ENTRIES) break;
    // Skip noise (dotfiles, internal dirs, build artifacts) — not research
    // artifacts. See isHiddenEntry for the full policy.
    if (isHiddenEntry(dirent.name)) continue;

    const childRel = relPath ? `${relPath.replace(/\/+$/, "")}/${dirent.name}` : dirent.name;

    // safeResolve canonicalizes and re-checks containment, so a symlink that
    // escapes the workspace (or points at a hidden entry) is skipped, not
    // listed. Also drops anything that won't stat (broken link, or the agent
    // deleting a file mid-listing).
    let size = 0;
    let mtime = 0;
    let entryIsDir = dirent.isDirectory();
    try {
      const realChild = project
        ? await resolveProjectPath(workspaceDir, childRel, entryIsDir)
        : await safeResolve(workspaceDir, childRel);
      const entryStat = await fs.stat(realChild);
      if (project && !entryStat.isDirectory() && !entryStat.isFile()) continue;
      size = entryStat.size;
      mtime = entryStat.mtimeMs;
      entryIsDir = entryStat.isDirectory();
    } catch {
      continue;
    }

    entries.push({
      name: dirent.name,
      path: childRel,
      type: entryIsDir ? "dir" : "file",
      size,
      mtime,
      ext: entryIsDir ? "" : extname(dirent.name).slice(1).toLowerCase(),
    });
  }
}

export async function GET(request: NextRequest) {
  try {
    if (isCrossOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin workspace access is not allowed." },
        { status: 403 }
      );
    }

    const params = request.nextUrl.searchParams;
    const relPath = params.get("path") ?? "";
    const recursive = params.get("recursive") === "1";
    const threadId = params.get("threadId");
    const entries: WorkspaceEntry[] = [];
    let workspaceDir: string | undefined;
    let projectId: string | undefined;
    let incomplete = false;
    if (params.get("scope") === "project") {
      const project = await projectSources(threadId);
      projectId = project.current.project_id;
      incomplete = project.incomplete;
      const directories = new Set<string>();
      for (const { binding, title } of project.roots) {
        if (entries.length >= MAX_ENTRIES) break;
        const start = entries.length;
        if (recursive) {
          await walkFiles(binding.workspace, relPath, 0, entries, true);
        } else {
          try {
            await listDirectory(binding.workspace, relPath, entries, true);
          } catch (error) {
            if (!relPath) throw error;
            continue;
          }
        }
        for (let i = entries.length - 1; i >= start; i--) {
          const entry = entries[i];
          if (entry.type === "dir") {
            if (directories.has(entry.path)) entries.splice(i, 1);
            directories.add(entry.path);
          } else {
            entry.sourceRun = binding.run_id;
            entry.readOnly = binding.workspace !== project.current.workspace;
            if (binding.workspace_mode === "thread") {
              entry.sourceLabel = `${title || "历史会话"} · ${binding.run_id.slice(-8)}`;
            } else if (project.roots.length > 1) {
              entry.sourceLabel = "项目共享";
            }
          }
        }
      }
    } else {
      workspaceDir = await getWorkspaceDir(threadId);
      if (recursive) {
        const dir = await safeResolve(workspaceDir, relPath);
        if (!(await fs.stat(dir)).isDirectory()) throw new Error("目标不是目录。");
        await walkFiles(workspaceDir, relPath, 0, entries);
      } else {
        await listDirectory(workspaceDir, relPath, entries);
      }
    }

    const truncated = entries.length >= MAX_ENTRIES;
    if (recursive) {
      return NextResponse.json({
        path: relPath,
        recursive,
        truncated,
        entries,
        projectId,
        incomplete,
      });
    }

    // Directories first, then files, each alphabetical (case-insensitive).
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });

    const parent =
      relPath && relPath !== "."
        ? relPath.replace(/\/+$/, "").split("/").slice(0, -1).join("/")
        : null;

    return NextResponse.json({
      path: relPath,
      parent,
      entries,
      dir: workspaceDir,
      projectId,
      incomplete,
      truncated,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "列出工作区内容失败。",
      },
      { status: 400 }
    );
  }
}
