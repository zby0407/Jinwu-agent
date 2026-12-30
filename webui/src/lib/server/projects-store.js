import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { join, resolve, sep } from "node:path";

export const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;
export const DEFAULT_PROJECT_ID = "default";
export const BINDINGS_DIRECTORY = ".jw-workspace-bindings";
export const MAX_PROJECT_NAME_LENGTH = 60;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 240;
export const MAX_PROJECT_INSTRUCTIONS_LENGTH = 32000;
export const DEFAULT_CONTEXT_BUDGET_TOKENS = 8000;
export const MIN_CONTEXT_BUDGET_TOKENS = 500;
export const MAX_CONTEXT_BUDGET_TOKENS = 64000;
const VALID_PINNED_KINDS = new Set([
  "anchor_paper",
  "baseline_table",
  "data_dictionary",
  "project_file",
  "note",
]);
const VALID_PINNED_MODES = new Set(["pinned", "on_demand"]);

export class ProjectStoreError extends Error {
  /** HTTP status code associated with this store validation/state failure. */
  constructor(status, message) {
    super(message);
    this.name = "ProjectStoreError";
    this.status = status;
  }
}

export function hasControlChar(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code < 0x20 ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029
    ) {
      return true;
    }
  }
  return false;
}

function asciiSlug(value, maxLength) {
  return value
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, maxLength)
    .replace(/[-._]+$/g, "");
}

/**
 * Derive a filesystem-safe project directory ID from a human project name.
 * Printable ASCII names stay clean slugs for backwards compatibility;
 * Chinese or other Unicode names get a stable ASCII+hash ID.
 */
export function deriveProjectId(name) {
  const trimmed = name.trim();
  if (!trimmed) return "";
  if (!/[^\x20-\x7E]/.test(trimmed)) {
    const slug = asciiSlug(trimmed, 48);
    if (PROJECT_ID_RE.test(slug)) return slug;
  }
  const hash = createHash("sha256")
    .update(trimmed.normalize("NFC"), "utf8")
    .digest("hex")
    .slice(0, 8);
  const ascii = asciiSlug(trimmed, 38);
  return ascii ? `${ascii}-${hash}` : `project-${hash}`;
}

async function inspectPath(targetPath) {
  try {
    const st = await fs.lstat(targetPath);
    return { exists: true, isSymlink: st.isSymbolicLink(), stat: st };
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return { exists: false, isSymlink: false, stat: null };
    }
    throw error;
  }
}

async function canonicalBaseDir(base) {
  return fs.realpath(resolve(base));
}

async function readProjectRow(projectsDir, entryName) {
  if (!PROJECT_ID_RE.test(entryName)) return null;
  const projectRoot = join(projectsDir, entryName);
  const info = await inspectPath(projectRoot);
  if (!info.exists || info.isSymlink || !info.stat?.isDirectory()) return null;

  let createdAt = "";
  let updatedAt = "";
  let name = entryName;
  let description = "";
  let instructions = "";
  let pinnedGroundTruth = [];
  let contextBudgetTokens = DEFAULT_CONTEXT_BUDGET_TOKENS;
  const metadataPath = join(projectRoot, "project.json");
  const metadataInfo = await inspectPath(metadataPath);
  if (metadataInfo.exists && !metadataInfo.isSymlink && metadataInfo.stat?.isFile()) {
    try {
      const raw = JSON.parse(await fs.readFile(metadataPath, "utf8"));
      if (raw && typeof raw === "object") {
        if (typeof raw.created_at === "string") createdAt = raw.created_at;
        if (typeof raw.updated_at === "string" && raw.updated_at.trim()) {
          updatedAt = raw.updated_at.trim();
        }
        if (typeof raw.display_name === "string" && raw.display_name.trim()) {
          name = raw.display_name.trim();
        }
        if (typeof raw.description === "string") {
          description = raw.description.trim();
        }
        if (typeof raw.instructions === "string") {
          instructions = raw.instructions.slice(0, MAX_PROJECT_INSTRUCTIONS_LENGTH);
        }
        if (Array.isArray(raw.pinned_ground_truth)) {
          pinnedGroundTruth = raw.pinned_ground_truth.filter(
            (item) => item && typeof item === "object" && typeof item.title === "string" && item.title.trim()
          );
        }
        if (
          typeof raw.context_budget_tokens === "number" &&
          Number.isFinite(raw.context_budget_tokens)
        ) {
          contextBudgetTokens = Math.max(
            MIN_CONTEXT_BUDGET_TOKENS,
            Math.min(MAX_CONTEXT_BUDGET_TOKENS, Math.trunc(raw.context_budget_tokens))
          );
        }
      }
    } catch {
      // Projects without a readable project.json still show up.
    }
  }

  let runs = 0;
  try {
    const entries = await fs.readdir(join(projectRoot, "runs"), {
      withFileTypes: true,
    });
    runs = entries.filter((e) => e.isDirectory() && e.name.startsWith("run_")).length;
  } catch {
    // No runs directory yet.
  }

  const pinnedCount = pinnedGroundTruth.filter(
    (item) => item.mode !== "on_demand"
  ).length;

  return {
    id: entryName,
    name,
    description,
    createdAt,
    updatedAt: updatedAt || createdAt,
    runs,
    isDefault: entryName === DEFAULT_PROJECT_ID,
    hasInstructions: instructions.trim().length > 0,
    pinnedCount,
    contextBudgetTokens,
  };
}

function validateProjectName(name) {
  if (typeof name !== "string") {
    throw new ProjectStoreError(400, "需要有效的项目名称。");
  }
  const trimmed = name.trim();
  if (!trimmed || hasControlChar(trimmed)) {
    throw new ProjectStoreError(400, "需要有效的项目名称。");
  }
  if (trimmed.length > MAX_PROJECT_NAME_LENGTH) {
    throw new ProjectStoreError(400, `项目名称不能超过 ${MAX_PROJECT_NAME_LENGTH} 个字符。`);
  }
  return trimmed;
}

function validateProjectDescription(description) {
  if (description === undefined || description === null) return "";
  if (typeof description !== "string" || hasControlChar(description)) {
    throw new ProjectStoreError(400, "项目简介格式无效。");
  }
  const trimmed = description.trim();
  if (trimmed.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
    throw new ProjectStoreError(
      400,
      `项目简介不能超过 ${MAX_PROJECT_DESCRIPTION_LENGTH} 个字符。`
    );
  }
  return trimmed;
}

function validateProjectId(projectId) {
  if (
    typeof projectId !== "string" ||
    !projectId ||
    hasControlChar(projectId) ||
    !PROJECT_ID_RE.test(projectId)
  ) {
    throw new ProjectStoreError(400, "项目目录 ID 无效。");
  }
  return projectId;
}

export async function listProjects(base) {
  const realBase = await canonicalBaseDir(base);
  const projectsDir = join(realBase, "projects");
  const dirInfo = await inspectPath(projectsDir);
  if (!dirInfo.exists) return [];
  if (dirInfo.isSymlink || !dirInfo.stat?.isDirectory()) {
    throw new ProjectStoreError(400, "项目根目录无效。");
  }
  const realProjectsDir = await fs.realpath(projectsDir);
  if (realProjectsDir !== projectsDir && !realProjectsDir.startsWith(realBase + sep)) {
    throw new ProjectStoreError(400, "项目根目录超出当前工作区。");
  }

  const entries = await fs.readdir(realProjectsDir, { withFileTypes: true });
  const rows = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const row = await readProjectRow(realProjectsDir, entry.name);
    if (row) rows.push(row);
  }
  rows.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id);
  });
  return rows;
}

export async function createProject(base, input = {}) {
  const name = validateProjectName(input.name);
  const description = validateProjectDescription(input.description);

  let projectId;
  if (input.id !== undefined && input.id !== null && String(input.id).trim() !== "") {
    if (typeof input.id !== "string") {
      throw new ProjectStoreError(400, "项目目录 ID 无效。");
    }
    const candidate = input.id.trim();
    if (hasControlChar(candidate) || !PROJECT_ID_RE.test(candidate)) {
      throw new ProjectStoreError(400, "项目名称只能包含字母、数字、点、下划线和中划线。");
    }
    projectId = candidate;
  } else {
    projectId = deriveProjectId(name);
    if (!PROJECT_ID_RE.test(projectId)) {
      throw new ProjectStoreError(400, "项目名称只能包含字母、数字、点、下划线和中划线。");
    }
  }

  const realBase = await canonicalBaseDir(base);
  const projectsDir = join(realBase, "projects");
  const projectsDirInfo = await inspectPath(projectsDir);
  if (projectsDirInfo.exists && (projectsDirInfo.isSymlink || !projectsDirInfo.stat?.isDirectory())) {
    throw new ProjectStoreError(400, "项目根目录无效。");
  }

  const existing = await listProjects(realBase);
  const lowerName = name.toLowerCase();
  if (existing.some((row) => row.name.toLowerCase() === lowerName)) {
    throw new ProjectStoreError(409, `项目“${name}”已存在。`);
  }

  await fs.mkdir(projectsDir, { recursive: true });
  const realProjectsDir = await fs.realpath(projectsDir);
  if (!realProjectsDir.startsWith(realBase + sep)) {
    throw new ProjectStoreError(400, "项目根目录超出当前工作区。");
  }

  const projectRoot = join(realProjectsDir, projectId);
  try {
    await fs.mkdir(projectRoot, { recursive: false });
  } catch (error) {
    if (error && error.code === "EEXIST") {
      throw new ProjectStoreError(409, `项目 ${projectId} 已存在。`);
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
        display_name: name,
        description,
        created_at: createdAt,
        updated_at: createdAt,
        instructions: "",
        pinned_ground_truth: [],
        context_budget_tokens: DEFAULT_CONTEXT_BUDGET_TOKENS,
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

  return {
    id: projectId,
    name,
    description,
    createdAt,
    updatedAt: createdAt,
    runs: 0,
    isDefault: projectId === DEFAULT_PROJECT_ID,
    hasInstructions: false,
    pinnedCount: 0,
    contextBudgetTokens: DEFAULT_CONTEXT_BUDGET_TOKENS,
  };
}

async function resolveExistingProjectRoot(base, projectId) {
  const validId = validateProjectId(projectId);
  const realBase = await canonicalBaseDir(base);
  const projectsDir = join(realBase, "projects");
  const projectsInfo = await inspectPath(projectsDir);
  if (!projectsInfo.exists) {
    throw new ProjectStoreError(404, "项目不存在。");
  }
  if (projectsInfo.isSymlink || !projectsInfo.stat?.isDirectory()) {
    throw new ProjectStoreError(400, "项目根目录无效。");
  }
  const realProjectsDir = await fs.realpath(projectsDir);
  if (!realProjectsDir.startsWith(realBase + sep)) {
    throw new ProjectStoreError(400, "项目根目录超出当前工作区。");
  }

  const projectRoot = join(realProjectsDir, validId);
  const projectInfo = await inspectPath(projectRoot);
  if (!projectInfo.exists) {
    throw new ProjectStoreError(404, "项目不存在。");
  }
  if (projectInfo.isSymlink || !projectInfo.stat?.isDirectory()) {
    throw new ProjectStoreError(400, "项目目录无效。");
  }
  const realProjectRoot = await fs.realpath(projectRoot);
  if (
    realProjectRoot !== join(realProjectsDir, validId) ||
    !realProjectRoot.startsWith(realBase + sep)
  ) {
    throw new ProjectStoreError(400, "项目目录位于工作区之外。");
  }
  return { realBase, realProjectsDir, projectRoot: realProjectRoot, projectId: validId };
}

function validateInstructions(instructions) {
  if (instructions === undefined || instructions === null) return "";
  if (typeof instructions !== "string") {
    throw new ProjectStoreError(400, "课题章程格式无效。");
  }
  if (instructions.length > MAX_PROJECT_INSTRUCTIONS_LENGTH) {
    throw new ProjectStoreError(
      400,
      `课题章程不能超过 ${MAX_PROJECT_INSTRUCTIONS_LENGTH} 个字符。`
    );
  }
  return instructions;
}

function validateBudgetTokens(raw) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new ProjectStoreError(400, "context_budget_tokens 必须为整数。");
  }
  const value = Math.trunc(raw);
  if (value < MIN_CONTEXT_BUDGET_TOKENS || value > MAX_CONTEXT_BUDGET_TOKENS) {
    throw new ProjectStoreError(
      400,
      `上下文预算必须在 ${MIN_CONTEXT_BUDGET_TOKENS}–${MAX_CONTEXT_BUDGET_TOKENS} tokens 之间。`
    );
  }
  return value;
}

function validatePinnedGroundTruth(raw) {
  if (!Array.isArray(raw)) {
    throw new ProjectStoreError(400, "pinned_ground_truth 必须为数组。");
  }
  if (raw.length > 64) {
    throw new ProjectStoreError(400, "置顶基准条目不能超过 64 项。");
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ProjectStoreError(400, "置顶基准条目格式无效。");
    }
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 160) : "";
    if (!title) {
      throw new ProjectStoreError(400, "置顶基准条目标题不能为空。");
    }
    const kind = typeof item.kind === "string" ? item.kind.trim().toLowerCase() : "note";
    if (!VALID_PINNED_KINDS.has(kind)) {
      throw new ProjectStoreError(400, `不支持的置顶资料类型：${kind}。`);
    }
    const mode = typeof item.mode === "string" ? item.mode.trim().toLowerCase() : "pinned";
    if (!VALID_PINNED_MODES.has(mode)) {
      throw new ProjectStoreError(400, `mode 必须为 pinned 或 on_demand。`);
    }
    const id =
      typeof item.id === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(item.id.trim())
        ? item.id.trim()
        : `pgt_${randomUUID().slice(0, 10)}_${idx + 1}`;
    return {
      id,
      kind,
      mode,
      ref_code: typeof item.ref_code === "string" ? item.ref_code.trim().slice(0, 24) : "",
      title,
      summary: typeof item.summary === "string" ? item.summary.trim().slice(0, 800) : "",
      content: typeof item.content === "string" ? item.content.slice(0, 16000).trim() : "",
      source_path: typeof item.source_path === "string" ? item.source_path.trim().slice(0, 512) : "",
      source_id: typeof item.source_id === "string" ? item.source_id.trim().slice(0, 512) : "",
      on_demand_meta:
        item.on_demand_meta && typeof item.on_demand_meta === "object" && !Array.isArray(item.on_demand_meta)
          ? item.on_demand_meta
          : {},
      pinned_at:
        typeof item.pinned_at === "string" && item.pinned_at.trim()
          ? item.pinned_at.trim()
          : new Date().toISOString(),
    };
  });
}

const PROJECT_LOCK_DEADLINE_MS = 5000;
const PROJECT_LOCK_STALE_MS = 30000;

async function withProjectFileLock(targetPath, fn) {
  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + PROJECT_LOCK_DEADLINE_MS;
  let held = false;
  while (true) {
    try {
      const handle = await fs.open(lockPath, "wx");
      try {
        await handle.writeFile(`${process.pid}\n`, "utf8");
      } finally {
        await handle.close();
      }
      held = true;
      break;
    } catch (error) {
      if (!error || error.code !== "EEXIST") {
        break;
      }
      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > PROJECT_LOCK_STALE_MS) {
          await fs.rm(lockPath, { force: true }).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    return await fn();
  } finally {
    if (held) {
      await fs.rm(lockPath, { force: true }).catch(() => {});
    }
  }
}

export async function updateProject(base, projectId, patch = {}) {
  const { realBase, realProjectsDir, projectRoot, projectId: validId } =
    await resolveExistingProjectRoot(base, projectId);

  const hasName = patch.name !== undefined;
  const hasDescription = patch.description !== undefined;
  const hasInstructions = patch.instructions !== undefined;
  const hasPinned =
    patch.pinned_ground_truth !== undefined ||
    patch.pinnedGroundTruth !== undefined;
  const hasBudget =
    patch.context_budget_tokens !== undefined ||
    patch.contextBudgetTokens !== undefined;
  const nextName = hasName ? validateProjectName(patch.name) : undefined;
  const nextDescription = hasDescription
    ? validateProjectDescription(patch.description)
    : undefined;
  const nextInstructions = hasInstructions
    ? validateInstructions(patch.instructions)
    : undefined;
  const nextPinned = hasPinned
    ? validatePinnedGroundTruth(
        patch.pinned_ground_truth ?? patch.pinnedGroundTruth
      )
    : undefined;
  const nextBudget = hasBudget
    ? validateBudgetTokens(
        patch.context_budget_tokens ?? patch.contextBudgetTokens
      )
    : undefined;

  if (nextName !== undefined) {
    const existing = await listProjects(realBase);
    const lowerName = nextName.toLowerCase();
    if (
      existing.some(
        (row) => row.id !== validId && row.name.toLowerCase() === lowerName
      )
    ) {
      throw new ProjectStoreError(409, `项目“${nextName}”已存在。`);
    }
  }

  const metadataPath = join(projectRoot, "project.json");
  await withProjectFileLock(metadataPath, async () => {
    const metadataInfo = await inspectPath(metadataPath);
    if (metadataInfo.exists && (metadataInfo.isSymlink || !metadataInfo.stat?.isFile())) {
      throw new ProjectStoreError(400, "项目配置文件无效。");
    }

    let metadata = null;
    if (metadataInfo.exists) {
      try {
        const parsed = JSON.parse(await fs.readFile(metadataPath, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          metadata = parsed;
        }
      } catch {
        metadata = null;
      }
    }

    if (!metadata) {
      metadata = {
        schema_version: 2,
        project_id: validId,
        created_at: new Date().toISOString(),
        continuity_policy: {
          shared_root: "shared",
          task_runs_are_isolated: false,
          prior_runs_are_not_implicitly_loaded: true,
        },
      };
    }

    metadata.project_id = validId;
    if (nextName !== undefined) {
      metadata.display_name = nextName;
    }
    if (nextDescription !== undefined) {
      metadata.description = nextDescription;
    }
    if (nextInstructions !== undefined) {
      metadata.instructions = nextInstructions;
    }
    if (nextPinned !== undefined) {
      metadata.pinned_ground_truth = nextPinned;
    }
    if (nextBudget !== undefined) {
      metadata.context_budget_tokens = nextBudget;
    }
    metadata.updated_at = new Date().toISOString();

    const tmpPath = `${metadataPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(metadata, null, 2) + "\n", "utf8");
      await fs.rename(tmpPath, metadataPath);
    } catch (error) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw error;
    }
  });

  const row = await readProjectRow(realProjectsDir, validId);
  if (!row) {
    throw new ProjectStoreError(404, "项目不存在。");
  }
  return row;
}

export async function deleteProject(base, projectId) {
  const validId = validateProjectId(projectId);
  if (validId === DEFAULT_PROJECT_ID) {
    throw new ProjectStoreError(400, "默认项目不可删除。");
  }

  const { realBase, projectRoot } = await resolveExistingProjectRoot(base, validId);
  await fs.rm(projectRoot, { recursive: true, force: true });

  const bindingsDir = join(realBase, BINDINGS_DIRECTORY);
  const bindingsInfo = await inspectPath(bindingsDir);
  let removedBindings = 0;
  const threadIds = [];

  if (bindingsInfo.exists && !bindingsInfo.isSymlink && bindingsInfo.stat?.isDirectory()) {
    const realBindingsDir = await fs.realpath(bindingsDir);
    if (realBindingsDir.startsWith(realBase + sep)) {
      const entries = await fs.readdir(realBindingsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.name.endsWith(".json")) continue;
        const entryPath = join(realBindingsDir, entry.name);
        const entryInfo = await inspectPath(entryPath);
        if (!entryInfo.exists || entryInfo.isSymlink || !entryInfo.stat?.isFile()) {
          continue;
        }
        try {
          const row = JSON.parse(await fs.readFile(entryPath, "utf8"));
          if (row && typeof row === "object" && row.project_id === validId) {
            await fs.unlink(entryPath).catch((error) => {
              if (!error || error.code !== "ENOENT") throw error;
            });
            removedBindings += 1;
            if (typeof row.thread_id === "string" && row.thread_id) {
              threadIds.push(row.thread_id);
            }
          }
        } catch {
          // Ignore corrupt/unreadable binding entries.
        }
      }
    }
  }

  return {
    deleted: true,
    id: validId,
    removedBindings,
    threadIds,
  };
}
