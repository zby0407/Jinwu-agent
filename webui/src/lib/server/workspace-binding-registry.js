import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { join, relative, sep } from "node:path";

const SCHEMA_VERSION = 4;
const SUPPORTED_SCHEMA_VERSIONS = new Set([3, 4]);
const BINDINGS_DIRECTORY = ".jw-workspace-bindings";
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
const digest = (value) => createHash("sha256").update(value, "utf8").digest("hex");

function slug(value, length, fallback) {
  return value.trim().replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "").slice(0, length) || fallback;
}

export function projectSlug(projectId) {
  return slug(projectId, 48, "default");
}

export function taskRunId(threadId) {
  return `run_${slug(threadId, 18, "thread")}_${digest(threadId).slice(0, 8)}`;
}

/** One shared run directory per project — every session of the project lands here. */
export function projectRunId(projectId) {
  return `run_${slug(projectId, 18, "default")}_${digest(projectId).slice(0, 8)}`;
}

export function bindingPath(threadId, base) {
  return join(base, BINDINGS_DIRECTORY, `${digest(threadId)}.json`);
}

async function hasLink(base, target) {
  let current = base;
  for (const part of relative(base, target).split(sep).filter(Boolean)) {
    current = join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
  return false;
}

export async function bindingFor(base, threadId, projectId, createdAt, options = {}) {
  const { legacy = false, shared = false } = options;
  if (![threadId, projectId, createdAt].every((value) => typeof value === "string" && value)) {
    return null;
  }
  if (legacy ? projectId !== "legacy" : !PROJECT_ID.test(projectId)) return null;
  const root = legacy ? base : join(base, "projects", projectId);
  const sharedRoot = legacy ? base : join(root, "shared");
  const run = legacy ? "legacy" : shared ? projectRunId(projectId) : taskRunId(threadId);
  const workspace = legacy ? base : join(root, "runs", run);
  if (await hasLink(base, workspace) || await hasLink(base, sharedRoot)) return null;
  return {
    schema_version: SCHEMA_VERSION,
    thread_id: threadId,
    project_id: projectId,
    run_id: run,
    base_workspace: base,
    project_root: root,
    project_shared: sharedRoot,
    workspace,
    workspace_path: relative(base, workspace).split(sep).join("/") || ".",
    legacy,
    workspace_mode: legacy ? "legacy" : shared ? "project" : "thread",
    created_at: createdAt,
  };
}

async function readRecord(path) {
  try {
    return { exists: true, row: JSON.parse(await fs.readFile(path, "utf8")) };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false, row: null };
    if (error instanceof SyntaxError) return { exists: true, row: null };
    throw error;
  }
}

async function fromRecord(base, threadId, row, relativeRecord) {
  if (row?.thread_id !== threadId) return null;
  const legacy = row.legacy === true;
  let mode = row.workspace_mode;
  if (typeof mode !== "string" || !mode) mode = legacy ? "legacy" : "thread";
  if (legacy ? mode !== "legacy" : !["thread", "project"].includes(mode)) return null;
  const result = await bindingFor(base, threadId, row.project_id, row.created_at, {
    legacy,
    shared: mode === "project",
  });
  if (!result || row.run_id !== result.run_id) return null;
  if (relativeRecord) {
    if (!SUPPORTED_SCHEMA_VERSIONS.has(row.schema_version)) return null;
    if (row.schema_version === 3 && mode !== "thread") return null;
    return row.workspace_path === result.workspace_path ? result : null;
  }
  return ["base_workspace", "project_root", "project_shared", "workspace"].every((key) => row[key] === result[key])
    ? result : null;
}

export async function getPortableBinding(threadId, base, legacyDirectory) {
  const path = bindingPath(threadId, base);
  if (await hasLink(base, path)) throw new Error("工作区绑定目录不能通过链接重定向。");
  const current = await readRecord(path);
  if (current.exists) return fromRecord(base, threadId, current.row, true);

  const oldPath = join(legacyDirectory, `${digest(`${base}\0${threadId}`)}.json`);
  const legacy = await fromRecord(base, threadId, (await readRecord(oldPath)).row, false);
  if (legacy) return legacy;

  const projects = join(base, "projects");
  if (await hasLink(base, projects)) return null;
  let directories;
  try {
    directories = await fs.readdir(projects, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let recovered = null;
  for (const entry of directories) {
    if (!entry.isDirectory() || !PROJECT_ID.test(entry.name)) continue;
    const taskPath = join(projects, entry.name, "runs", taskRunId(threadId), "task.json");
    if (await hasLink(base, taskPath)) continue;
    const { row } = await readRecord(taskPath);
    if (row?.thread_id !== threadId || row.project_id !== entry.name || row.run_id !== taskRunId(threadId)) continue;
    const binding = await bindingFor(base, threadId, row.project_id, row.created_at);
    if (!binding) continue;
    if (recovered) throw new Error("同一会话在多个项目中有任务目录，无法确定归属。");
    recovered = binding;
  }
  return recovered;
}

export async function publishWorkspaceBinding(binding) {
  const base = binding.base_workspace;
  const target = bindingPath(binding.thread_id, base);
  if (await hasLink(base, target)) throw new Error("工作区绑定目录不能通过链接重定向。");
  const current = await readRecord(target);
  if (current.exists) {
    const published = await fromRecord(base, binding.thread_id, current.row, true);
    if (!published) throw new Error("工作区绑定记录无效。");
    return published;
  }
  await fs.mkdir(join(base, BINDINGS_DIRECTORY), { recursive: true });
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify({
      schema_version: SCHEMA_VERSION,
      thread_id: binding.thread_id,
      project_id: binding.project_id,
      run_id: binding.run_id,
      workspace_path: binding.workspace_path,
      workspace_mode: binding.workspace_mode,
      legacy: binding.legacy,
      created_at: binding.created_at,
    }, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    try {
      await fs.link(temp, target);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  } finally {
    await fs.unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
  if (await hasLink(base, target)) throw new Error("工作区绑定目录不能通过链接重定向。");
  const published = await fromRecord(base, binding.thread_id, (await readRecord(target)).row, true);
  if (!published) throw new Error("工作区绑定记录无效。");
  return published;
}
