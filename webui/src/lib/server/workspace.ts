// Server-only helpers for talking to the active JW deployment's
// on-disk workspace. Shared by the workspace upload/list/read API routes.
//
// The "workspace" is the working directory of the currently running langgraph
// dev (where the agent reads/writes real files via its file tools). It is NOT
// the agent's in-memory `files` state — that lives in thread state and is
// managed through the SDK.

import { promises as fs } from "fs";
import { basename, dirname, join, relative, resolve, sep } from "path";
import { randomUUID } from "crypto";
import type { NextRequest } from "next/server";
import { isCrossOriginRequest } from "@/lib/server/origin-guard.js";
import { readRegisteredProjectInput } from "@/lib/server/project-inputs.js";
import { joinThreadScope, withFileLock } from "@/lib/server/file-lock.js";
import { jwConfigDir, workspaceSidecarPath } from "@/lib/server/jwPaths";
import {
  bindingFor,
  getPortableBinding,
  projectSlug,
  publishWorkspaceBinding,
  type WorkspaceBinding,
} from "@/lib/server/workspace-binding-registry.js";

export const WORKSPACE_SIDECAR = workspaceSidecarPath();

interface WorkspaceSidecar {
  workspace?: unknown;
  pid?: unknown;
}

export type { WorkspaceBinding } from "@/lib/server/workspace-binding-registry.js";

const LEGACY_WORKSPACE_BINDINGS_DIR =
  process.env.JW_WORKSPACE_BINDINGS_DIR ||
  process.env.agent_WORKSPACE_BINDINGS_DIR ||
  join(jwConfigDir(), "workspace_bindings");

async function writeJsonIfMissing(path: string, value: unknown): Promise<void> {
  try {
    await fs.writeFile(path, JSON.stringify(value, null, 2) + "\n", {
      encoding: "utf-8",
      flag: "wx",
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(value, null, 2) + "\n", "utf-8");
  await fs.rename(temp, path);
}

/** Fold one session into a shared run's metadata so scoped readers accept it.
 * The Python bind does the same on its side; both take the metadata lock. */
async function joinSharedRunThreads(workspace: string, threadId: string): Promise<void> {
  await Promise.all(
    ["task.json", "input_manifest.json", "context_snapshot.json"].map(async (name) => {
      const path = join(workspace, name);
      await withFileLock(path, async () => {
        let record: Record<string, unknown> | null = null;
        try {
          record = JSON.parse(await fs.readFile(path, "utf-8"));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
        }
        if (!record || typeof record !== "object") return;
        const before = Array.isArray(record.thread_ids) ? record.thread_ids : null;
        const joined = joinThreadScope(record, threadId);
        if (JSON.stringify(joined.thread_ids) === JSON.stringify(before)) return;
        await writeJsonAtomic(path, joined);
      });
    })
  );
}

/** True if the name contains any C0/C1 control char, DEL, or a line/paragraph
 *  separator. A newline in a filename would otherwise be spliced into the
 *  prompt sent to the agent (instruction injection); control chars have no
 *  place in a filename. */
export function hasControlChar(name: string): boolean {
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (
      code < 0x20 || // C0 controls (incl. NUL, tab, newline)
      code === 0x7f || // DEL
      (code >= 0x80 && code <= 0x9f) || // C1 controls
      code === 0x2028 || // line separator
      code === 0x2029 // paragraph separator
    ) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// What the workspace browser hides
//
// Single source of truth for "noise" the file tree, direct file access, and the
// download-all zip all agree on. Edit these lists to change what's shown.
// Matched case-sensitively against each path segment.
// ---------------------------------------------------------------------------

/** Exact entry names treated as internal/noise — never research artifacts. */
export const IGNORED_NAMES = new Set([
  "large_tool_results", // JW: large tool outputs spilled to disk, keyed by call id
  "conversation_history", // JW: internal conversation transcripts
  "__pycache__", // Python bytecode cache
  "node_modules", // JS deps
  "__MACOSX", // macOS archive cruft
]);

/** Filename suffixes hidden the same way (build artifacts). */
export const IGNORED_SUFFIXES = [".pyc", ".pyo"];

/**
 * True if a single entry name should be hidden from the workspace browser:
 * dotfiles (incl. `.langgraph_api`, `.DS_Store`), known-internal directories,
 * and build artifacts. Used for both listings and direct-access blocking.
 */
export function isHiddenEntry(name: string): boolean {
  if (name.startsWith(".")) return true;
  if (IGNORED_NAMES.has(name)) return true;
  return IGNORED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** `zip -x` exclude args derived from the same ignore lists, so the download
 *  archive contains exactly what the tree shows. */
export function zipExcludeArgs(): string[] {
  const patterns = [".*", "*/.*"]; // dotfiles at root and nested
  for (const name of IGNORED_NAMES) {
    patterns.push(`${name}/*`, `*/${name}/*`, name, `*/${name}`);
  }
  for (const suffix of IGNORED_SUFFIXES) {
    patterns.push(`*${suffix}`);
  }
  return patterns.flatMap((pattern) => ["-x", pattern]);
}

/** True if a process with `pid` is currently running (signal 0 = existence probe). */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but we may not signal it — still alive.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function workspaceFromBackendInfo(): Promise<string | undefined> {
  const port =
    process.env.JW_LANGGRAPH_DEV_PORT ||
    process.env.agent_LANGGRAPH_DEV_PORT ||
    "6174";
  if (!/^\d{1,5}$/.test(port.trim())) return undefined;
  try {
    const response = await fetch(`http://127.0.0.1:${port.trim()}/info`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return undefined;
    const payload = (await response.json()) as { workspaceDir?: unknown };
    if (
      typeof payload.workspaceDir === "string" &&
      payload.workspaceDir.trim()
    ) {
      return payload.workspaceDir.trim();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Resolve the workspace of the *currently running* JW deployment.
 *
 * The live backend's `/info` payload is authoritative when available. Otherwise
 * the sidecar records `{ workspace, pid }` of the langgraph dev that owns this
 * workspace. We only trust it when that pid is still alive — a stale sidecar
 * from a crashed/previous session must not silently redirect file access to a
 * directory the live deployment no longer uses. Falls back to the launcher env.
 */
export async function getBaseWorkspaceDir(): Promise<string> {
  let workspace: string | undefined = await workspaceFromBackendInfo();
  if (!workspace) {
    try {
      const sidecar = JSON.parse(
        await fs.readFile(WORKSPACE_SIDECAR, "utf-8")
      ) as WorkspaceSidecar;
      const ws = sidecar.workspace;
      const pid = sidecar.pid;
      if (typeof ws === "string" && ws.trim()) {
        const hasPid = typeof pid === "number" && pid > 0;
        // With a recorded backend pid, only trust the sidecar while that process
        // is alive; older sidecars without one fall back to trusting it as before.
        if (!hasPid || isProcessAlive(pid as number)) workspace = ws;
      }
    } catch {
      // Older/manual setups may not have a sidecar. Fall back to the launcher env.
    }

    workspace ||= process.env.JW_WORKSPACE_DIR || process.env.agent_WORKSPACE_DIR;
  }
  if (!workspace) {
    throw new Error(
      "未找到正在使用的金乌工作区。请先使用 `jw deploy` 启动后端。"
    );
  }

  const resolved = resolve(workspace);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error("正在使用的金乌工作区不是目录。" );
  }
  // Canonicalize so every containment check compares against the *real* root —
  // the workspace (or a parent) may itself live under a symlink (e.g. macOS
  // /tmp -> /private/tmp), which would otherwise break startsWith() checks.
  return fs.realpath(resolved);
}

/** Resolve the thread's portable binding, including isolated tasks moved from an older workspace. */
export async function getWorkspaceBinding(
  threadId: string,
  baseWorkspace: string
): Promise<WorkspaceBinding | null> {
  if (!threadId.trim() || hasControlChar(threadId)) return null;
  return getPortableBinding(threadId, baseWorkspace, LEGACY_WORKSPACE_BINDINGS_DIR);
}

/** Bind uploads and model runs to the same task directory. */
export async function ensureThreadWorkspace(
  threadId: string,
  projectId = "default"
): Promise<WorkspaceBinding> {
  if (!threadId.trim() || hasControlChar(threadId)) {
    throw new Error("需要有效的任务会话。" );
  }
  const base = await getBaseWorkspaceDir();
  const candidate = await getWorkspaceBinding(threadId, base) ??
    await bindingFor(base, threadId, projectSlug(projectId), new Date().toISOString(), { shared: true });
  if (!candidate) throw new Error("任务工作区路径无效。");

  const binding = await publishWorkspaceBinding(candidate);
  if (binding.legacy) return binding;
  const { workspace, project_root, project_id, run_id, workspace_mode, created_at } = binding;
  await Promise.all(
    ["inputs", "work", "deliverables"].map(name => fs.mkdir(join(workspace, name), { recursive: true }))
  );
  await Promise.all([
    writeJsonIfMissing(join(project_root, "project.json"), {
      schema_version: 2,
      project_id,
      created_at,
      instructions: "",
      pinned_ground_truth: [],
      context_budget_tokens: 8000,
      continuity_policy: {
        shared_root: "shared",
        // Project workspaces are shared by every conversation of the project;
        // the flag below only describes legacy per-thread run bindings.
        task_runs_are_isolated: workspace_mode === "thread",
        prior_runs_are_not_implicitly_loaded: true,
      },
    }),
    writeJsonIfMissing(join(workspace, "task.json"), {
      schema_version: 2,
      thread_id: threadId,
      project_id,
      run_id,
      workspace_mode,
      research_question: "",
      status: "active",
      created_at,
    }),
    writeJsonIfMissing(join(workspace, "input_manifest.json"), {
      schema_version: 2,
      thread_id: threadId,
      inputs: [],
    }),
    writeJsonIfMissing(join(workspace, "context_snapshot.json"), {
      schema_version: 2,
      thread_id: threadId,
      project_id,
      project_shared_virtual_path: "/project/",
      imported_context: [],
      prior_runs_implicitly_loaded: false,
    }),
  ]);
  if (workspace_mode === "project") {
    await joinSharedRunThreads(workspace, threadId);
  }
  return binding;
}

/** Resolve the workspace for one task thread; global fallback is forbidden. */
export async function getWorkspaceDir(
  threadId?: string | null
): Promise<string> {
  return (await requireWorkspaceBinding(threadId)).workspace;
}

export async function requireWorkspaceBinding(
  threadId?: string | null
): Promise<WorkspaceBinding> {
  if (!threadId?.trim()) {
    throw new Error("尚未选择任务。请先开始或打开一个研究会话。" );
  }
  const activeBase = await getBaseWorkspaceDir();
  const binding = await getWorkspaceBinding(threadId, activeBase);
  if (!binding) {
    throw new Error(
      "此任务尚未绑定工作区。请先发送第一条消息或上传输入文件。"
    );
  }
  const boundBase = await fs.realpath(resolve(binding.base_workspace));
  if (boundBase !== activeBase) {
    throw new Error(
      "此任务属于另一个正在使用的项目工作区。"
    );
  }
  const workspace = await fs.realpath(resolve(binding.workspace));
  if (workspace !== activeBase && !workspace.startsWith(activeBase + sep)) {
    throw new Error(
      "任务绑定的工作区位于当前项目之外。"
    );
  }
  const stat = await fs.stat(workspace);
  if (!stat.isDirectory()) {
    throw new Error("任务工作区不是目录。" );
  }
  return { ...binding, workspace };
}

/** Project inputs have a separate read-only namespace, never a write fallback. */
export async function readProjectInput(
  threadId: string | null,
  path: string
) {
  if (!threadId?.trim() || hasControlChar(threadId)) {
    throw new Error("尚未选择任务。请先开始或打开一个研究会话。");
  }
  const baseWorkspace = await getBaseWorkspaceDir();
  const binding = await getWorkspaceBinding(threadId, baseWorkspace);
  if (!binding) throw new Error("此任务尚未绑定工作区。");
  return readRegisteredProjectInput({ threadId, baseWorkspace, binding, path });
}

/**
 * Remove every generated artifact from one task workspace before regenerating
 * a response. Uploaded inputs and the binding metadata are retained so the
 * replacement run can use the same source material; everything else is
 * deleted and the standard output directories are recreated empty.
 *
 * A project-shared workspace is skipped: its files belong to every
 * conversation of the project, so wiping them from one session's regenerate
 * would destroy another session's in-progress work.
 */
export async function resetGeneratedWorkspace(
  threadId: string
): Promise<void> {
  const baseWorkspace = await getBaseWorkspaceDir();
  const binding = await getWorkspaceBinding(threadId, baseWorkspace);
  if (!binding) throw new Error("此任务尚未绑定工作区。");
  if (binding.workspace_mode === "project") return;
  const workspace = await getWorkspaceDir(threadId);
  const protectedEntries = new Set([
    "inputs",
    "task.json",
    "input_manifest.json",
    "context_snapshot.json",
    ".git",
    ".gitignore",
    ".worktrees", // A retry must not discard active experiments.
  ]);
  const entries = await fs.readdir(workspace, { withFileTypes: true });

  for (const entry of entries) {
    if (protectedEntries.has(entry.name)) continue;
    const target = resolve(workspace, entry.name);
    if (target === workspace || !target.startsWith(workspace + sep)) {
      throw new Error("无法重置任务工作区之外的路径。" );
    }
    // Keep immutable originals referenced by experiment records and snapshots.
    if (entry.name === "scientific_data" && entry.isDirectory()) {
      if (await fs.realpath(target) !== target) throw new Error("科学数据目录无效。");
      for (const name of await fs.readdir(target)) {
        if (name.toLowerCase() !== "objects") {
          await fs.rm(join(target, name), { recursive: true, force: true });
        }
      }
      continue;
    }
    // rm removes a symlink itself rather than following it. The workspace path
    // above is already canonical and containment-checked by getWorkspaceDir.
    await fs.rm(target, { recursive: true, force: true });
  }

  await Promise.all(
    ["work", "deliverables"].map((name) =>
      fs.mkdir(join(workspace, name), { recursive: true })
    )
  );
}

/**
 * Resolve a caller-supplied relative path against `workspaceDir` and guarantee
 * the result stays inside it (no `..` escape, no absolute-path override, no
 * control chars). Returns the absolute, normalized path.
 *
 * `relPath` is treated as relative even if it starts with `/` — a leading slash
 * is stripped so an absolute path can never replace the workspace root.
 */
export function resolveInside(workspaceDir: string, relPath: string): string {
  if (hasControlChar(relPath)) {
    throw new Error("路径无效。" );
  }
  // Normalize separators and strip any leading slashes so the path is always
  // interpreted relative to the workspace root.
  const cleaned = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  // Hidden entries (dotfiles like `.langgraph_api`, internal dirs like
  // `large_tool_results`, build noise) are blocked from direct access too — not
  // just unlisted — so a crafted `?path=.langgraph_api` or `?path=large_tool_results`
  // can't read them. `..` is also caught here (and by the boundary check below).
  if (cleaned.split("/").some((seg) => seg !== "" && isHiddenEntry(seg))) {
    throw new Error("无法访问该路径。" );
  }
  const target = resolve(workspaceDir, cleaned);
  // Must be the workspace dir itself or strictly within it.
  if (target !== workspaceDir && !target.startsWith(workspaceDir + sep)) {
    throw new Error("路径位于工作区之外。" );
  }
  return target;
}

/**
 * Like `resolveInside`, but ALSO defeats symlink escapes: it canonicalizes the
 * target with `fs.realpath` and re-checks containment + the hidden-entry policy
 * against the real path. A symlink such as `out -> /etc` (so `out/passwd` is
 * lexically "inside") or `link -> .langgraph_api` is rejected here, even though
 * the lexical check in `resolveInside` would pass.
 *
 * `workspaceDir` MUST already be canonical (it is — `getWorkspaceDir` realpaths
 * it). Throws if the target doesn't exist or escapes. Use this for any access
 * that will then follow the path on disk (stat/read/list).
 */
export async function safeResolve(
  workspaceDir: string,
  relPath: string
): Promise<string> {
  const target = resolveInside(workspaceDir, relPath);
  let realTarget: string;
  try {
    realTarget = await fs.realpath(target);
  } catch {
    // Missing file or a broken/looping symlink — treat as inaccessible.
    throw new Error("无法访问该路径。" );
  }
  if (
    realTarget !== workspaceDir &&
    !realTarget.startsWith(workspaceDir + sep)
  ) {
    throw new Error("无法访问该路径。" );
  }
  // A symlink could point at a hidden/internal entry that lives inside the
  // workspace (e.g. `foo -> .langgraph_api`); re-check the canonical segments.
  const realRel = relative(workspaceDir, realTarget);
  if (
    realRel &&
    realRel.split(sep).some((seg) => seg !== "" && isHiddenEntry(seg))
  ) {
    throw new Error("无法访问该路径。" );
  }
  return realTarget;
}

/**
 * Reject cross-origin requests to the workspace APIs. Browsers omit `Origin`
 * on same-origin GETs and direct navigations, while reverse proxies can make
 * `request.nextUrl.origin` differ from the origin visible to the browser.
 */
export function isCrossOrigin(request: NextRequest): boolean {
  return isCrossOriginRequest({
    secFetchSite: request.headers.get("sec-fetch-site"),
    origin: request.headers.get("origin"),
    host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    protocol: request.nextUrl.protocol,
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
}

// ---------------------------------------------------------------------------
// In-place editing (save / delete) of workspace text files
//
// Mirrors the write/delete guards in lib/server/memory.ts. Editing is
// overwrite-only on text/code files: safeResolve requires the target to exist,
// so this path never creates new files (uploads handle creation) and never
// touches a binary. Same-origin enforcement lives in the route.
// ---------------------------------------------------------------------------

/** Text/code extensions editable in place. Superset of the previewable text
 *  types so anything the viewer renders as text can also be saved. Binary
 *  (images/pdf/etc.) is intentionally excluded. */
const EDITABLE_EXTS = new Set([
  "txt",
  "text",
  "md",
  "markdown",
  "log",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ini",
  "cfg",
  "conf",
  "env",
  "py",
  "js",
  "jsx",
  "ts",
  "tsx",
  "sh",
  "bash",
  "zsh",
  "r",
  "jl",
  "cpp",
  "cc",
  "c",
  "h",
  "hpp",
  "java",
  "go",
  "rs",
  "rb",
  "php",
  "swift",
  "kt",
  "cs",
  "sql",
  "tex",
  "bib",
  "rst",
  "css",
  "scss",
  "html",
]);

export const MAX_WORKSPACE_WRITE_BYTES = 5 * 1024 * 1024;

/**
 * Re-verify, immediately before a mutating fs op, that the target's parent
 * directory still canonically resolves inside the workspace. `safeResolve`
 * canonicalizes once up front, but a parent component could be swapped for a
 * symlink in the window before the write/rename/rm (TOCTOU). This narrows that
 * window; it cannot fully close it without openat-style fds (not in Node's fs),
 * so a determined local race remains theoretically possible — acceptable for a
 * single-user local dev tool.
 */
async function assertParentInside(
  workspaceDir: string,
  target: string
): Promise<void> {
  let realParent: string;
  try {
    realParent = await fs.realpath(dirname(target));
  } catch {
    throw new Error("无法访问该路径。" );
  }
  if (
    realParent !== workspaceDir &&
    !realParent.startsWith(workspaceDir + sep)
  ) {
    throw new Error("无法访问该路径。" );
  }
}

function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

/** True if a file may be edited (and thus saved) as text in the workspace. */
export function isEditableTextFile(name: string): boolean {
  return EDITABLE_EXTS.has(extOf(name));
}

function assertMutableWorkspaceFile(workspace: string, target: string): void {
  const segments = relative(workspace, target).toLowerCase().split(sep);
  if (segments[0] === "scientific_data" && segments[1] === "objects") {
    throw new Error("科学数据原件只读，请将修改保存在工作目录。");
  }
}

/**
 * Overwrite an existing workspace text file (atomic temp + rename). Preserves
 * the original file's permission bits so the agent's files keep their mode.
 * Rejects binaries, oversized content, and anything that isn't already a file.
 */
export async function writeWorkspaceFile(
  workspaceDir: string,
  relPath: string,
  content: string
): Promise<{ path: string; size: number; mtime: number }> {
  if (typeof content !== "string") throw new Error("内容必须是字符串。" );
  if (Buffer.byteLength(content, "utf-8") > MAX_WORKSPACE_WRITE_BYTES) {
    throw new Error("文件过大，无法保存。" );
  }
  const name = relPath.replaceAll("\\", "/").split("/").pop() || relPath;
  if (!isEditableTextFile(name)) {
    throw new Error("只能编辑文本或代码文件。" );
  }
  // Never edit *through* a final-component symlink: a planted `note.py ->
  // secret.bin` would otherwise let an editable-looking name overwrite a
  // non-editable/binary target inside the workspace. lstat the lexical path so
  // we inspect the link itself, not what it points at.
  const lexical = resolveInside(workspaceDir, relPath);
  let linkStat;
  try {
    linkStat = await fs.lstat(lexical);
  } catch {
    throw new Error("只能编辑文件。" );
  }
  if (linkStat.isSymbolicLink()) {
    throw new Error("不允许编辑符号链接。" );
  }
  // safeResolve canonicalizes + requires existence, so editing is overwrite-only
  // and a symlink can't redirect the write outside the workspace.
  const target = await safeResolve(workspaceDir, relPath);
  assertMutableWorkspaceFile(workspaceDir, target);
  // Validate the RESOLVED target's extension too (defends against a parent
  // symlink redirecting the basename), not just the requested name.
  if (!isEditableTextFile(basename(target))) {
    throw new Error("只能编辑文本或代码文件。" );
  }
  const st = await fs.stat(target);
  if (!st.isFile()) throw new Error("只能编辑文件。" );

  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    await assertParentInside(workspaceDir, target);
    await fs.writeFile(tmp, content, {
      encoding: "utf-8",
      mode: st.mode & 0o777, // keep the original file's permissions
    });
    await assertParentInside(workspaceDir, target);
    await fs.rename(tmp, target);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }

  const after = await fs.stat(target);
  return {
    path: relPath.replaceAll("\\", "/").replace(/^\/+/, ""),
    size: after.size,
    mtime: after.mtimeMs,
  };
}

/** Permanently delete a workspace file (never a directory). */
export async function deleteWorkspaceFile(
  workspaceDir: string,
  relPath: string
): Promise<void> {
  // safeResolve enforces containment (and rejects a final symlink whose target
  // escapes the workspace). We then act on the LEXICAL path so deleting a
  // symlink unlinks the link itself, not its target — lstat/rm don't follow the
  // final-component symlink.
  assertMutableWorkspaceFile(workspaceDir, await safeResolve(workspaceDir, relPath));
  const lexical = resolveInside(workspaceDir, relPath);
  const st = await fs.lstat(lexical);
  if (st.isDirectory()) throw new Error("只能删除文件。" );
  // Re-verify the parent is still inside the workspace just before unlinking, to
  // narrow the TOCTOU window after safeResolve (see assertParentInside).
  await assertParentInside(workspaceDir, lexical);
  await fs.rm(lexical, { force: true });
}
