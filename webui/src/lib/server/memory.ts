// Server-only helpers for Jinwu's 3-layer on-disk memory system under
// `~/.jw/memories` (relocatable via `JW_MEMORIES_DIR` or `JW_DATA_DIR`).
//
// On-disk 3-layer layout:
//   Layer 1 (Bot):
//     profile/bots/<bot-id>/BOT_MEMORY.md
//     observations/bots/<bot-id>/O-<hash>.md
//   Layer 2 (Project):
//     profile/projects/<project-id>/PROJECT_PROFILE.md
//     profile/projects/<project-id>/project_meta.json   (optional metadata)
//     observations/projects/<project-id>/O-<hash>.md
//   Layer 3 (Global):
//     profile/{SOUL.md, USER_PROFILE.md, RESEARCH_TASTE.md}
//     observations/global/O-<hash>.md
//   Shared / Derived:
//     executions/<session-id>/<agent>-<hash>.md
//     .index.sqlite3                                    (derived FTS5 + memory_history DB, read-only here)
//
// Every file access passes through traversal and symlink-escape guards.

import { promises as fs } from "fs";
import { homedir } from "os";
import { join, dirname, relative, resolve, sep } from "path";
import { createHash, randomUUID } from "crypto";
import { getBaseWorkspaceDir, hasControlChar } from "@/lib/server/workspace";
import { jwDataDir } from "@/lib/server/jwPaths";
import { withFileLock } from "@/lib/server/file-lock.js";
import { listProjects } from "@/lib/server/projects-store.js";
import {
  normalizeMemoryType,
  normalizeScope,
  obsCompositeKey,
  type ObsEdge,
  type ObsGraphData,
  type ObsLayerStats,
  type ObsNode,
  type ObsProjectSummary,
  type ObsSource,
} from "@/lib/observationGraph";

// Re-export so memory API routes can share the workspace cross-origin guard.
export { isCrossOrigin } from "@/lib/server/workspace";

export const DEFAULT_BOT_ID = "jinwu";

/** Structured error for traversal / symlink-escape / hidden-segment rejections. */
export class MemoryPathError extends Error {
  code: "OUTSIDE_ROOT" | "INVALID_PATH" | "HIDDEN_PATH";
  status: number;

  constructor(
    code: "OUTSIDE_ROOT" | "INVALID_PATH" | "HIDDEN_PATH",
    message: string,
    status = code === "INVALID_PATH" ? 400 : 403
  ) {
    super(message);
    this.name = "MemoryPathError";
    this.code = code;
    this.status = status;
  }
}

/** Structured error when a requested memory file does not exist yet. */
export class MemoryNotFoundError extends Error {
  code: "NOT_FOUND";
  status: number;

  constructor(message = "未找到指定的记忆文件。") {
    super(message);
    this.name = "MemoryNotFoundError";
    this.code = "NOT_FOUND";
    this.status = 404;
  }
}

function expandHome(p: string): string {
  return p.startsWith("~") ? join(homedir(), p.slice(1)) : resolve(p);
}

function globalDataDir(): string {
  return jwDataDir();
}

/**
 * Lexical path of the memory directory, matching Python's `jw/paths.py`:
 *   JW_MEMORIES_DIR > JW_MEMORY_DIR (legacy) > DATA_DIR/memories.
 * Does not touch the filesystem (the dir may not exist yet).
 */
export function memoryDirPath(): string {
  const env =
    process.env.JW_MEMORIES_DIR ||
    process.env.JW_MEMORY_DIR ||
    process.env.agent_MEMORIES_DIR ||
    process.env.agent_MEMORY_DIR;
  if (env && env.trim()) return expandHome(env.trim());
  return join(globalDataDir(), "memories");
}

/**
 * Canonical project memory ID hash for a Jinwu managed project root:
 *   `P-` + first 16 hex chars of sha256("jinwu-project:" + canonicalProjectRoot).
 */
export function hashJinwuProjectRoot(canonicalProjectRoot: string): string {
  const digest = createHash("sha256")
    .update(`jinwu-project:${canonicalProjectRoot}`, "utf8")
    .digest("hex");
  return `P-${digest.slice(0, 16)}`;
}

/** Canonical memory dir if it exists on disk, else null (nothing written yet). */
async function canonicalDirIfExists(): Promise<string | null> {
  try {
    const real = await fs.realpath(memoryDirPath());
    const stat = await fs.stat(real);
    return stat.isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/** Canonical memory dir, creating it first. Used by writes. */
async function ensureCanonicalDir(): Promise<string> {
  const lexical = memoryDirPath();
  await fs.mkdir(lexical, { recursive: true });
  return fs.realpath(lexical);
}

// ---------------------------------------------------------------------------
// What's hidden / what's editable
// ---------------------------------------------------------------------------

const IGNORED_NAMES = new Set(["__pycache__", "node_modules", "__MACOSX"]);
const IGNORED_SUFFIXES = [".pyc", ".pyo"];

/** Hide dotfiles and build noise; everything else is a real memory file. */
function isHiddenEntry(name: string): boolean {
  if (name.startsWith(".")) return true;
  if (IGNORED_NAMES.has(name)) return true;
  return IGNORED_SUFFIXES.some((s) => name.endsWith(s));
}

/** Text extensions we render and allow editing. */
const TEXT_EXTS = new Set([
  "md",
  "markdown",
  "txt",
  "text",
  "json",
  "yaml",
  "yml",
  "csv",
  "tsv",
  "log",
  "tex",
  "bib",
  "rst",
]);

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function isTextFile(name: string): boolean {
  return TEXT_EXTS.has(extOf(name));
}

// Read/write size caps — memory files are small; refuse pathological sizes.
const MAX_READ_BYTES = 2 * 1024 * 1024;
export const MAX_WRITE_BYTES = 1 * 1024 * 1024;
const MAX_DEPTH = 8;
const MAX_ENTRIES = 2000;
const MAX_PROFILE_ENTRIES = 5000;

// ---------------------------------------------------------------------------
// Path resolution (traversal + symlink-escape guards)
// ---------------------------------------------------------------------------

/** Lexical resolve of a caller path inside `root`: no control chars, no leading
 *  slash override, no hidden segments, no `..` escape. Returns absolute path. */
function resolveInside(root: string, relPath: string): string {
  if (hasControlChar(relPath)) {
    throw new MemoryPathError("INVALID_PATH", "路径无效。");
  }
  const cleaned = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!cleaned) {
    throw new MemoryPathError("INVALID_PATH", "必须提供文件路径。");
  }
  const target = resolve(root, cleaned);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new MemoryPathError("OUTSIDE_ROOT", "路径位于记忆目录之外。");
  }
  if (
    cleaned
      .split("/")
      .some((seg) => seg !== "" && seg !== "." && isHiddenEntry(seg))
  ) {
    throw new MemoryPathError("HIDDEN_PATH", "无法访问该路径。");
  }
  return target;
}

/** Resolve an EXISTING memory file, defeating symlink escapes (for reads/deletes). */
export async function safeResolveExisting(
  root: string,
  relPath: string
): Promise<string> {
  const target = resolveInside(root, relPath);
  let real: string;
  try {
    real = await fs.realpath(target);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new MemoryNotFoundError("未找到指定的记忆文件。");
    }
    throw new MemoryPathError("INVALID_PATH", "无法访问该路径。");
  }
  if (real !== root && !real.startsWith(root + sep)) {
    throw new MemoryPathError("OUTSIDE_ROOT", "路径位于记忆目录之外。");
  }
  const rel = relative(root, real);
  if (rel && rel.split(sep).some((s) => s !== "" && isHiddenEntry(s))) {
    throw new MemoryPathError("HIDDEN_PATH", "无法访问该路径。");
  }
  return real;
}

/** Resolve a target for WRITING (the file may not exist yet): the lexical path
 *  must be inside root, the target itself cannot be a symlink, and its nearest
 *  existing ancestor must canonicalize inside root without traversing hidden
 *  segments. Security checks occur outside the ENOENT climb loop so containment
 *  errors can never be swallowed. */
export async function safeResolveForWrite(
  root: string,
  relPath: string
): Promise<string> {
  const target = resolveInside(root, relPath);

  // Refuse writing onto an existing symlink (even a dangling one).
  try {
    const st = await fs.lstat(target);
    if (st.isSymbolicLink()) {
      throw new MemoryPathError("OUTSIDE_ROOT", "禁止通过符号链接写入记忆文件。");
    }
  } catch (e) {
    if (e instanceof MemoryPathError) throw e;
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw new MemoryPathError("INVALID_PATH", "无法访问目标写入路径。");
    }
  }

  // Climb to the nearest existing ancestor strictly on ENOENT/ENOTDIR.
  let probe = dirname(target);
  let realProbe: string | null = null;
  for (;;) {
    try {
      realProbe = await fs.realpath(probe);
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw new MemoryPathError("INVALID_PATH", "无法解析记忆写入目录。");
      }
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  if (
    !realProbe ||
    (realProbe !== root && !realProbe.startsWith(root + sep))
  ) {
    throw new MemoryPathError("OUTSIDE_ROOT", "路径位于记忆目录之外。");
  }

  const relAncestor = relative(root, realProbe);
  if (
    relAncestor &&
    relAncestor.split(sep).some((seg) => seg !== "" && isHiddenEntry(seg))
  ) {
    throw new MemoryPathError("HIDDEN_PATH", "无法访问该路径。");
  }

  return target;
}

// ---------------------------------------------------------------------------
// Robust YAML Frontmatter Parser & Serializer (zero external deps)
// ---------------------------------------------------------------------------

export function extractFrontmatter(content: string): {
  yaml: string;
  body: string;
  hasFrontmatter: boolean;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { yaml: "", body: content, hasFrontmatter: false };
  }
  return {
    yaml: match[1],
    body: content.slice(match[0].length),
    hasFrontmatter: true,
  };
}

function lineIndent(line: string): number {
  let i = 0;
  while (i < line.length && line[i] === " ") i += 1;
  return i;
}

function isBlankOrComment(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length === 0 || trimmed.startsWith("#");
}

/** Strip trailing inline `# comment` outside quotes. */
function stripInlineComment(value: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (inSingle) {
      if (ch === "'") {
        if (value[i + 1] === "'") {
          i += 1;
        } else {
          inSingle = false;
        }
      }
    } else if (inDouble) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
    } else {
      if (ch === "'") inSingle = true;
      else if (ch === '"') inDouble = true;
      else if (ch === "#" && (i === 0 || /\s/.test(value[i - 1]))) {
        return value.slice(0, i).trimEnd();
      }
    }
  }
  return value.trimEnd();
}

function findUnquotedColon(str: string): number {
  let inSingle = false;
  let inDouble = false;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (inSingle) {
      if (ch === "'") {
        if (str[i + 1] === "'") i += 1;
        else inSingle = false;
      }
    } else if (inDouble) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inDouble = false;
    } else {
      if (ch === "'") inSingle = true;
      else if (ch === '"') inDouble = true;
      else if (ch === "{") braceDepth += 1;
      else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
      else if (ch === "[") bracketDepth += 1;
      else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (
        ch === ":" &&
        braceDepth === 0 &&
        bracketDepth === 0 &&
        (i + 1 === str.length || str[i + 1] === " " || str[i + 1] === "\t")
      ) {
        return i;
      }
    }
  }
  return -1;
}

function unescapeDoubleQuoted(inner: string): string {
  let out = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== "\\" || i + 1 >= inner.length) {
      out += ch;
      continue;
    }
    const next = inner[i + 1];
    switch (next) {
      case "n":
        out += "\n";
        i += 1;
        break;
      case "r":
        out += "\r";
        i += 1;
        break;
      case "t":
        out += "\t";
        i += 1;
        break;
      case '"':
        out += '"';
        i += 1;
        break;
      case "\\":
        out += "\\";
        i += 1;
        break;
      case "/":
        out += "/";
        i += 1;
        break;
      case "0":
        out += "\0";
        i += 1;
        break;
      case "u": {
        const hex = inner.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 5;
        } else {
          out += "\\u";
          i += 1;
        }
        break;
      }
      default:
        out += next;
        i += 1;
        break;
    }
  }
  return out;
}

/** Find closing quote index in a single-quoted YAML line segment starting at `start`. */
function findSingleQuoteClose(s: string, start: number): number {
  for (let i = start; i < s.length; i += 1) {
    if (s[i] === "'") {
      if (s[i + 1] === "'") {
        i += 1;
      } else {
        return i;
      }
    }
  }
  return -1;
}

/** Find closing quote index in a double-quoted YAML line segment starting at `start`. */
function findDoubleQuoteClose(s: string, start: number): number {
  for (let i = start; i < s.length; i += 1) {
    if (s[i] === "\\") {
      i += 1;
    } else if (s[i] === '"') {
      return i;
    }
  }
  return -1;
}

function foldFlowLines(rawLines: string[], doubleQuoted: boolean): string {
  if (rawLines.length === 1) return rawLines[0];
  let result = "";
  let blankStreak = 0;
  let suppressNextSpace = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    let part = rawLines[i];
    if (i > 0) part = part.replace(/^[ \t]+/, "");
    if (i < rawLines.length - 1) part = part.replace(/[ \t]+$/, "");

    if (i > 0 && part === "") {
      blankStreak += 1;
      continue;
    }

    if (i === 0) {
      if (doubleQuoted && part.endsWith("\\") && !part.endsWith("\\\\")) {
        result += part.slice(0, -1);
        suppressNextSpace = true;
      } else {
        result += part;
      }
      continue;
    }

    if (blankStreak > 0) {
      result += "\n".repeat(blankStreak);
      blankStreak = 0;
    } else if (!suppressNextSpace) {
      result += " ";
    }
    suppressNextSpace = false;

    if (
      doubleQuoted &&
      i < rawLines.length - 1 &&
      part.endsWith("\\") &&
      !part.endsWith("\\\\")
    ) {
      result += part.slice(0, -1);
      suppressNextSpace = true;
    } else {
      result += part;
    }
  }
  return result;
}

function parsePlainScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === "" || s === "null" || s === "Null" || s === "NULL" || s === "~") {
    return null;
  }
  if (s === "true" || s === "True" || s === "TRUE") return true;
  if (s === "false" || s === "False" || s === "FALSE") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

function splitTopLevelCommas(inner: string): string[] {
  const items: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inSingle) {
      cur += ch;
      if (ch === "'") {
        if (inner[i + 1] === "'") {
          cur += inner[i + 1];
          i += 1;
        } else {
          inSingle = false;
        }
      }
    } else if (inDouble) {
      cur += ch;
      if (ch === "\\" && i + 1 < inner.length) {
        cur += inner[i + 1];
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
    } else {
      if (ch === "'") {
        inSingle = true;
        cur += ch;
      } else if (ch === '"') {
        inDouble = true;
        cur += ch;
      } else if (ch === "[" || ch === "{") {
        depth += 1;
        cur += ch;
      } else if (ch === "]" || ch === "}") {
        depth = Math.max(0, depth - 1);
        cur += ch;
      } else if (ch === "," && depth === 0) {
        items.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function parseFlowValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevelCommas(inner).map((item) => parseInlineSingleValue(item));
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return {};
    const obj: Record<string, unknown> = {};
    for (const pair of splitTopLevelCommas(inner)) {
      const idx = findUnquotedColon(pair);
      if (idx === -1) continue;
      const k = unquoteKey(pair.slice(0, idx).trim());
      const v = parseInlineSingleValue(pair.slice(idx + 1).trim());
      obj[k] = v;
    }
    return obj;
  }
  return parseInlineSingleValue(trimmed);
}

function parseInlineSingleValue(raw: string): unknown {
  const trimmed = stripInlineComment(raw).trim();
  if (trimmed.startsWith("'")) {
    const close = findSingleQuoteClose(trimmed, 1);
    if (close !== -1) {
      return trimmed.slice(1, close).replaceAll("''", "'");
    }
  }
  if (trimmed.startsWith('"')) {
    const close = findDoubleQuoteClose(trimmed, 1);
    if (close !== -1) {
      return unescapeDoubleQuoted(trimmed.slice(1, close));
    }
  }
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    return parseFlowValue(trimmed);
  }
  return parsePlainScalar(trimmed);
}

function unquoteKey(rawKey: string): string {
  if (rawKey.startsWith("'") && rawKey.endsWith("'") && rawKey.length >= 2) {
    return rawKey.slice(1, -1).replaceAll("''", "'");
  }
  if (rawKey.startsWith('"') && rawKey.endsWith('"') && rawKey.length >= 2) {
    return unescapeDoubleQuoted(rawKey.slice(1, -1));
  }
  return rawKey;
}

/**
 * Parse YAML frontmatter text into a plain JS object.
 * Supports multiline quoted/plain scalars, literal (`|`) and folded (`>`) block
 * scalars, nested mappings, sequences of mappings/scalars, and flow collections.
 */
export function parseYamlFrontmatter(yaml: string): Record<string, unknown> {
  if (!yaml || !yaml.trim()) return {};
  const lines = yaml.replace(/\r\n/g, "\n").split("\n");
  const pos = { i: 0 };

  function skipEmpty() {
    while (pos.i < lines.length && isBlankOrComment(lines[pos.i])) {
      pos.i += 1;
    }
  }

  function parseBlockScalar(header: string, parentIndent: number): string {
    const m = header.match(/^([|>])([1-9])?([-+])?(?:\s+#.*)?$/);
    const style = m?.[1] ?? "|";
    const explicitIndent = m?.[2] ? Number(m[2]) : null;
    const chomp = m?.[3] ?? "";

    const blockLines: string[] = [];
    let contentIndent: number | null =
      explicitIndent !== null ? parentIndent + explicitIndent : null;

    while (pos.i < lines.length) {
      const line = lines[pos.i];
      if (line.trim().length === 0) {
        blockLines.push("");
        pos.i += 1;
        continue;
      }
      const ind = lineIndent(line);
      if (contentIndent === null) {
        if (ind <= parentIndent) break;
        contentIndent = ind;
      }
      if (ind < contentIndent) break;
      blockLines.push(line.slice(contentIndent));
      pos.i += 1;
    }

    // Separate trailing blank lines for chomping.
    let trailingBlanks = 0;
    while (
      blockLines.length > 0 &&
      blockLines[blockLines.length - 1] === ""
    ) {
      blockLines.pop();
      trailingBlanks += 1;
    }

    let text: string;
    if (style === "|") {
      text = blockLines.join("\n");
    } else {
      // Folded block (`>`): join consecutive non-empty, non-indented lines with spaces.
      const outParts: string[] = [];
      let prevType: "none" | "normal" | "indented" | "blank" = "none";
      let pendingBlanks = 0;
      for (const l of blockLines) {
        if (l === "") {
          pendingBlanks += 1;
          continue;
        }
        const isMoreIndented = /^[ \t]/.test(l);
        if (prevType === "none") {
          if (pendingBlanks > 0) outParts.push("\n".repeat(pendingBlanks));
          outParts.push(l);
        } else if (pendingBlanks > 0) {
          // In YAML folded style, blank lines separate paragraphs.
          const nlCount =
            prevType === "indented" || isMoreIndented
              ? pendingBlanks + 1
              : pendingBlanks;
          outParts.push("\n".repeat(nlCount), l);
        } else if (prevType === "indented" || isMoreIndented) {
          outParts.push("\n", l);
        } else {
          outParts.push(" ", l);
        }
        pendingBlanks = 0;
        prevType = isMoreIndented ? "indented" : "normal";
      }
      text = outParts.join("");
    }

    if (blockLines.length === 0) {
      return chomp === "+" ? "\n".repeat(trailingBlanks) : "";
    }
    if (chomp === "-") return text;
    if (chomp === "+") return text + "\n" + "\n".repeat(trailingBlanks);
    return text + "\n";
  }

  function parseScalarValue(firstLineRest: string, parentIndent: number): unknown {
    const trimmed = firstLineRest.trim();

    // Block scalar (`|`, `|-`, `|+`, `>`, `>-`, `>+`).
    if (/^[|>][1-9]?[-+]?(?:\s+#.*)?$/.test(trimmed)) {
      return parseBlockScalar(trimmed, parentIndent);
    }

    // Single-quoted scalar (single-line or multiline).
    if (trimmed.startsWith("'")) {
      const close = findSingleQuoteClose(trimmed, 1);
      if (close !== -1) {
        return trimmed.slice(1, close).replaceAll("''", "'");
      }
      const chunks = [trimmed.slice(1)];
      while (pos.i < lines.length) {
        const nextLine = lines[pos.i];
        pos.i += 1;
        const c = findSingleQuoteClose(nextLine, 0);
        if (c !== -1) {
          chunks.push(nextLine.slice(0, c));
          break;
        }
        chunks.push(nextLine);
      }
      return foldFlowLines(chunks, false).replaceAll("''", "'");
    }

    // Double-quoted scalar (single-line or multiline).
    if (trimmed.startsWith('"')) {
      const close = findDoubleQuoteClose(trimmed, 1);
      if (close !== -1) {
        return unescapeDoubleQuoted(trimmed.slice(1, close));
      }
      const chunks = [trimmed.slice(1)];
      while (pos.i < lines.length) {
        const nextLine = lines[pos.i];
        pos.i += 1;
        const c = findDoubleQuoteClose(nextLine, 0);
        if (c !== -1) {
          chunks.push(nextLine.slice(0, c));
          break;
        }
        chunks.push(nextLine);
      }
      return unescapeDoubleQuoted(foldFlowLines(chunks, true));
    }

    // Flow array or object.
    if (
      (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
      (trimmed.startsWith("{") && trimmed.endsWith("}"))
    ) {
      return parseFlowValue(trimmed);
    }

    // Plain scalar — may wrap onto subsequent more-indented continuation lines.
    const cleanFirst = stripInlineComment(trimmed);
    const chunks = [cleanFirst];
    while (pos.i < lines.length) {
      const peek = lines[pos.i];
      if (peek.trim().length === 0) {
        // Look ahead to see if a more-indented continuation follows the blank line.
        let look = pos.i + 1;
        while (look < lines.length && lines[look].trim().length === 0) look += 1;
        if (
          look < lines.length &&
          !lines[look].trim().startsWith("#") &&
          lineIndent(lines[look]) > parentIndent
        ) {
          chunks.push("");
          pos.i += 1;
          continue;
        }
        break;
      }
      if (peek.trim().startsWith("#")) break;
      const ind = lineIndent(peek);
      if (ind <= parentIndent) break;
      chunks.push(stripInlineComment(peek.trim()));
      pos.i += 1;
    }

    if (chunks.length === 1) {
      return parsePlainScalar(chunks[0]);
    }
    return foldFlowLines(chunks, false);
  }

  function parseSequence(seqIndent: number): unknown[] {
    const arr: unknown[] = [];
    while (pos.i < lines.length) {
      skipEmpty();
      if (pos.i >= lines.length) break;
      const line = lines[pos.i];
      const ind = lineIndent(line);
      if (ind < seqIndent) break;
      if (ind > seqIndent) break;
      const rest = line.slice(ind);
      if (!(rest === "-" || rest.startsWith("- "))) break;

      pos.i += 1;
      const afterDash = rest === "-" ? "" : rest.slice(2);
      const itemBaseIndent = ind + 2;

      if (!afterDash.trim() || afterDash.trim().startsWith("#")) {
        skipEmpty();
        if (pos.i < lines.length && lineIndent(lines[pos.i]) > ind) {
          const nextInd = lineIndent(lines[pos.i]);
          const nextTrim = lines[pos.i].slice(nextInd);
          if (nextTrim === "-" || nextTrim.startsWith("- ")) {
            arr.push(parseSequence(nextInd));
          } else {
            arr.push(parseMapping(nextInd));
          }
        } else {
          arr.push(null);
        }
        continue;
      }

      const colonIdx = findUnquotedColon(afterDash);
      if (colonIdx !== -1) {
        // Mapping item starting on the same line as `- key: val`.
        const obj: Record<string, unknown> = {};
        const key = unquoteKey(afterDash.slice(0, colonIdx).trim());
        const valPart = afterDash.slice(colonIdx + 1);
        obj[key] = parseKeyValue(valPart, itemBaseIndent);
        // Parse any remaining keys of this mapping item at >= itemBaseIndent.
        const extra = parseMapping(itemBaseIndent);
        Object.assign(obj, extra);
        arr.push(obj);
      } else {
        arr.push(parseScalarValue(afterDash, ind));
      }
    }
    return arr;
  }

  function parseKeyValue(valPart: string, keyIndent: number): unknown {
    const trimmed = valPart.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      skipEmpty();
      if (pos.i >= lines.length) return null;
      const nextLine = lines[pos.i];
      const nextInd = lineIndent(nextLine);
      const nextRest = nextLine.slice(nextInd);
      // Sequences in YAML (like `related_observations:\n- id: ...`) may be
      // flush with the parent key (`nextInd === keyIndent`).
      if (
        (nextRest === "-" || nextRest.startsWith("- ")) &&
        nextInd >= keyIndent
      ) {
        return parseSequence(nextInd);
      }
      if (nextInd > keyIndent) {
        return parseMapping(nextInd);
      }
      return null;
    }
    return parseScalarValue(valPart, keyIndent);
  }

  function parseMapping(minIndent: number): Record<string, unknown> {
    const obj: Record<string, unknown> = {};
    while (pos.i < lines.length) {
      skipEmpty();
      if (pos.i >= lines.length) break;
      const line = lines[pos.i];
      const ind = lineIndent(line);
      if (ind < minIndent) break;
      const rest = line.slice(ind);
      if (rest === "-" || rest.startsWith("- ")) break;
      const colonIdx = findUnquotedColon(rest);
      if (colonIdx === -1) {
        pos.i += 1;
        continue;
      }
      pos.i += 1;
      const key = unquoteKey(rest.slice(0, colonIdx).trim());
      const valPart = rest.slice(colonIdx + 1);
      obj[key] = parseKeyValue(valPart, ind);
    }
    return obj;
  }

  skipEmpty();
  if (pos.i >= lines.length) return {};
  return parseMapping(lineIndent(lines[pos.i]));
}

function yamlQuoteString(val: string): string {
  if (val.includes("\n")) {
    return JSON.stringify(val);
  }
  const needsQuote =
    val === "" ||
    /^\s|\s$/.test(val) ||
    /^(?:true|false|null|~|yes|no|on|off)$/i.test(val) ||
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(val) ||
    /^\d{4}-\d{2}-\d{2}/.test(val) ||
    /[:#[\]{}&*!|>'"%@`,?]/.test(val) ||
    /^[-?]/.test(val);
  if (!needsQuote) return val;
  if (!val.includes("'") && !hasControlChar(val)) {
    return `'${val}'`;
  }
  return JSON.stringify(val);
}

function serializeYamlValue(value: unknown, indent: number): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "string") return yamlQuoteString(value);

  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const lines: string[] = [];
    for (const item of value) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const entries = Object.entries(item as Record<string, unknown>).filter(
          ([, v]) => v !== undefined
        );
        if (entries.length === 0) {
          lines.push(`${pad}- {}`);
        } else {
          entries.forEach(([k, v], idx) => {
            const prefix = idx === 0 ? `${pad}- ` : `${pad}  `;
            if (v && typeof v === "object") {
              const nested = serializeYamlValue(v, indent + 4);
              if (nested === "[]" || nested === "{}") {
                lines.push(`${prefix}${k}: ${nested}`);
              } else {
                lines.push(`${prefix}${k}:\n${nested}`);
              }
            } else {
              lines.push(`${prefix}${k}: ${serializeYamlValue(v, indent + 4)}`);
            }
          });
        }
      } else {
        lines.push(`${pad}- ${serializeYamlValue(item, indent + 2)}`);
      }
    }
    return lines.join("\n");
  }

  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => v !== undefined
  );
  if (entries.length === 0) return "{}";
  const lines: string[] = [];
  for (const [k, v] of entries) {
    if (v && typeof v === "object") {
      const nested = serializeYamlValue(v, indent + 2);
      if (nested === "[]" || nested === "{}") {
        lines.push(`${pad}${k}: ${nested}`);
      } else {
        lines.push(`${pad}${k}:\n${nested}`);
      }
    } else {
      lines.push(`${pad}${k}: ${serializeYamlValue(v, indent + 2)}`);
    }
  }
  return lines.join("\n");
}

/** Serialize a frontmatter mapping back to YAML text (without `---` fences). */
export function serializeYamlFrontmatter(data: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      if (v.length === 0) {
        lines.push(`${k}: []`);
      } else {
        lines.push(`${k}:\n${serializeYamlValue(v, 0)}`);
      }
    } else if (v && typeof v === "object") {
      const nested = serializeYamlValue(v, 2);
      if (nested === "{}") {
        lines.push(`${k}: {}`);
      } else {
        lines.push(`${k}:\n${nested}`);
      }
    } else {
      lines.push(`${k}: ${serializeYamlValue(v, 0)}`);
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Empty PROJECT_PROFILE.md template detection & Project/Bot discovery
// ---------------------------------------------------------------------------

const EMPTY_PROJECT_TEMPLATE_LINES = [
  "# Project profile",
  "Notes about this workspace: conventions, commands, tests, and traps.",
  "## Workspace conventions",
  "## Commands that work",
  "## Evaluation and testing",
  "## Known traps",
];

const STOCK_PROJECT_INTROS = new Set([
  "Notes about this workspace: conventions, commands, tests, and traps.",
  "Notes about this project: conventions, commands, tests, and traps.",
]);

/** True when a PROJECT_PROFILE.md file has no substantive user/agent content
 *  beyond headings and Jinwu's stock boilerplate intro line. */
export function isEmptyProjectProfileTemplate(content: string): boolean {
  const { body } = extractFrontmatter(content);
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  if (lines.join("\n") === EMPTY_PROJECT_TEMPLATE_LINES.join("\n")) return true;
  const substantive = lines.filter(
    (l) => !l.startsWith("#") && !STOCK_PROJECT_INTROS.has(l)
  );
  return substantive.length === 0;
}

export interface MemoryProjectInfo {
  /** Canonical project memory ID (e.g. `P-1234567890abcdef`). */
  project_id: string;
  /** Jinwu project slug (`default`, `flare-forecast`, ...) when mapped. */
  slug?: string;
  /** Human-readable display name (falls back to slug or `project_id`). */
  display_name: string;
  description?: string;
  project_root?: string;
  /** Relative path to `PROJECT_PROFILE.md` inside memory root. */
  profile_path: string;
  /** True if resolved from the live Jinwu `projects-store.js`. */
  is_jinwu_project: boolean;
  is_default?: boolean;
  profile_exists: boolean;
  is_empty_template: boolean;
  size?: number;
  mtime?: number;
  observation_count: number;
}

export interface MemoryBotInfo {
  bot_id: string;
  display_name: string;
  profile_path: string;
  profile_exists: boolean;
  size?: number;
  mtime?: number;
  observation_count: number;
}

async function tryGetWorkspaceBase(override?: string): Promise<string | null> {
  if (override && override.trim()) {
    try {
      return await fs.realpath(resolve(override.trim()));
    } catch {
      return null;
    }
  }
  try {
    return await getBaseWorkspaceDir();
  } catch {
    return null;
  }
}

async function countMdFiles(dir: string): Promise<number> {
  try {
    const ents = await fs.readdir(dir, { withFileTypes: true });
    return ents.filter((e) => e.isFile() && !isHiddenEntry(e.name) && e.name.endsWith(".md")).length;
  } catch {
    return 0;
  }
}

/**
 * Discover and correlate all known projects across:
 *   1. Active Jinwu projects (`projects-store.js`), mapped via `hashJinwuProjectRoot`
 *   2. On-disk `profile/projects/<id>/project_meta.json` and `PROJECT_PROFILE.md`
 *   3. On-disk `observations/projects/<id>/`
 */
export async function resolveMemoryProjects(
  root: string | null,
  opts?: { workspaceBase?: string }
): Promise<MemoryProjectInfo[]> {
  const map = new Map<string, MemoryProjectInfo>();

  // 1. Live Jinwu projects from projects-store.js
  const base = await tryGetWorkspaceBase(opts?.workspaceBase);
  if (base) {
    try {
      const rows = await listProjects(base);
      for (const row of rows) {
        const rawProjectRoot = join(base, "projects", row.id);
        let canonicalRoot = rawProjectRoot;
        try {
          canonicalRoot = await fs.realpath(rawProjectRoot);
        } catch {
          // Keep lexical path if realpath fails
        }
        const projectId = hashJinwuProjectRoot(canonicalRoot);
        map.set(projectId, {
          project_id: projectId,
          slug: row.id,
          display_name: row.name || row.id,
          description: row.description || undefined,
          project_root: canonicalRoot,
          profile_path: `profile/projects/${projectId}/PROJECT_PROFILE.md`,
          is_jinwu_project: true,
          is_default: row.isDefault,
          profile_exists: false,
          is_empty_template: false,
          observation_count: 0,
        });
      }
    } catch {
      // Workspace may not have a projects directory yet.
    }
  }

  // 2. On-disk profile/projects/*
  if (root) {
    const profileProjectsDir = join(root, "profile", "projects");
    try {
      const dirs = await fs.readdir(profileProjectsDir, { withFileTypes: true });
      for (const ent of dirs) {
        if (!ent.isDirectory() || isHiddenEntry(ent.name)) continue;
        const pid = ent.name;
        const dirAbs = join(profileProjectsDir, pid);
        let meta: {
          project_id?: string;
          slug?: string;
          display_name?: string;
          project_root?: string;
        } | null = null;
        try {
          const rawMeta = await fs.readFile(join(dirAbs, "project_meta.json"), "utf-8");
          const parsed = JSON.parse(rawMeta);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            meta = parsed;
          }
        } catch {
          // Optional project_meta.json
        }

        const profileAbs = join(dirAbs, "PROJECT_PROFILE.md");
        let profileExists = false;
        let isEmpty = false;
        let size: number | undefined;
        let mtime: number | undefined;
        try {
          const st = await fs.stat(profileAbs);
          if (st.isFile()) {
            profileExists = true;
            size = st.size;
            mtime = st.mtimeMs;
            if (st.size <= 4096) {
              const content = await fs.readFile(profileAbs, "utf-8").catch(() => "");
              isEmpty = isEmptyProjectProfileTemplate(content);
            } else {
              isEmpty = false;
            }
          }
        } catch {
          // No PROJECT_PROFILE.md in this folder
        }

        const existing = map.get(pid);
        if (existing) {
          existing.profile_exists = profileExists;
          existing.is_empty_template = isEmpty;
          existing.size = size;
          existing.mtime = mtime;
          if (!existing.slug && typeof meta?.slug === "string" && meta.slug.trim()) {
            existing.slug = meta.slug.trim();
          }
        } else {
          const displayName =
            (typeof meta?.display_name === "string" && meta.display_name.trim()) ||
            (typeof meta?.slug === "string" && meta.slug.trim()) ||
            pid;
          map.set(pid, {
            project_id: pid,
            slug: typeof meta?.slug === "string" && meta.slug.trim() ? meta.slug.trim() : undefined,
            display_name: displayName,
            project_root:
              typeof meta?.project_root === "string" && meta.project_root.trim()
                ? meta.project_root.trim()
                : undefined,
            profile_path: `profile/projects/${pid}/PROJECT_PROFILE.md`,
            is_jinwu_project: false,
            profile_exists: profileExists,
            is_empty_template: isEmpty,
            size,
            mtime,
            observation_count: 0,
          });
        }
      }
    } catch {
      // No profile/projects dir yet.
    }

    // 3. On-disk observations/projects/*
    const obsProjectsDir = join(root, "observations", "projects");
    try {
      const dirs = await fs.readdir(obsProjectsDir, { withFileTypes: true });
      for (const ent of dirs) {
        if (!ent.isDirectory() || isHiddenEntry(ent.name)) continue;
        const pid = ent.name;
        const count = await countMdFiles(join(obsProjectsDir, pid));
        const existing = map.get(pid);
        if (existing) {
          existing.observation_count = count;
        } else if (count > 0) {
          map.set(pid, {
            project_id: pid,
            display_name: pid,
            profile_path: `profile/projects/${pid}/PROJECT_PROFILE.md`,
            is_jinwu_project: false,
            profile_exists: false,
            is_empty_template: false,
            observation_count: count,
          });
        }
      }
    } catch {
      // No observations/projects dir yet.
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.is_jinwu_project !== b.is_jinwu_project) return a.is_jinwu_project ? -1 : 1;
    if (Boolean(a.is_default) !== Boolean(b.is_default)) return a.is_default ? -1 : 1;
    if (a.is_empty_template !== b.is_empty_template) return a.is_empty_template ? 1 : -1;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

/** Discover Bot Layer 1 memory entries (always includes default `jinwu` bot). */
export async function resolveMemoryBots(root: string | null): Promise<MemoryBotInfo[]> {
  const map = new Map<string, MemoryBotInfo>();
  map.set(DEFAULT_BOT_ID, {
    bot_id: DEFAULT_BOT_ID,
    display_name: "金乌 Bot",
    profile_path: `profile/bots/${DEFAULT_BOT_ID}/BOT_MEMORY.md`,
    profile_exists: false,
    observation_count: 0,
  });

  if (root) {
    const profileBotsDir = join(root, "profile", "bots");
    try {
      const dirs = await fs.readdir(profileBotsDir, { withFileTypes: true });
      for (const ent of dirs) {
        if (!ent.isDirectory() || isHiddenEntry(ent.name)) continue;
        const botId = ent.name;
        const profileAbs = join(profileBotsDir, botId, "BOT_MEMORY.md");
        let exists = false;
        let size: number | undefined;
        let mtime: number | undefined;
        try {
          const st = await fs.stat(profileAbs);
          if (st.isFile()) {
            exists = true;
            size = st.size;
            mtime = st.mtimeMs;
          }
        } catch {
          // Not created yet
        }
        const cur = map.get(botId);
        if (cur) {
          cur.profile_exists = exists;
          cur.size = size;
          cur.mtime = mtime;
        } else {
          map.set(botId, {
            bot_id: botId,
            display_name: botId === DEFAULT_BOT_ID ? "金乌 Bot" : `Bot · ${botId}`,
            profile_path: `profile/bots/${botId}/BOT_MEMORY.md`,
            profile_exists: exists,
            size,
            mtime,
            observation_count: 0,
          });
        }
      }
    } catch {
      // No profile/bots dir yet
    }

    const obsBotsDir = join(root, "observations", "bots");
    try {
      const dirs = await fs.readdir(obsBotsDir, { withFileTypes: true });
      for (const ent of dirs) {
        if (!ent.isDirectory() || isHiddenEntry(ent.name)) continue;
        const botId = ent.name;
        const count = await countMdFiles(join(obsBotsDir, botId));
        const cur = map.get(botId);
        if (cur) {
          cur.observation_count = count;
        } else if (count > 0) {
          map.set(botId, {
            bot_id: botId,
            display_name: botId === DEFAULT_BOT_ID ? "金乌 Bot" : `Bot · ${botId}`,
            profile_path: `profile/bots/${botId}/BOT_MEMORY.md`,
            profile_exists: false,
            observation_count: count,
          });
        }
      }
    } catch {
      // No observations/bots dir yet
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.bot_id === DEFAULT_BOT_ID) return -1;
    if (b.bot_id === DEFAULT_BOT_ID) return 1;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

// ---------------------------------------------------------------------------
// Public API — Listing, Read, Write, Delete
// ---------------------------------------------------------------------------

export interface MemoryEntry {
  /** Path relative to the memory root, POSIX-separated. */
  path: string;
  size: number;
  /** Last-modified epoch ms. */
  mtime: number;
  /** True if we can render/edit it as text. */
  editable: boolean;
}

export interface MemoryListing {
  /** Absolute memory dir (for display); always set even if it doesn't exist. */
  dir: string;
  exists: boolean;
  entries: MemoryEntry[];
  truncated: boolean;
  projects: MemoryProjectInfo[];
  bots: MemoryBotInfo[];
}

/**
 * Recursively list memory files.
 * Always walks `profile/**` FIRST (with its own dedicated ceiling) so profile
 * files can NEVER be truncated by large `executions/` or `observations/` trees.
 */
export async function listMemory(opts?: {
  workspaceBase?: string;
}): Promise<MemoryListing> {
  const dir = memoryDirPath();
  const maybeRoot = await canonicalDirIfExists();
  const [projects, bots] = await Promise.all([
    resolveMemoryProjects(maybeRoot, opts),
    resolveMemoryBots(maybeRoot),
  ]);
  if (!maybeRoot) {
    return { dir, exists: false, entries: [], truncated: false, projects, bots };
  }
  const root: string = maybeRoot;

  const profileOut: MemoryEntry[] = [];
  const otherOut: MemoryEntry[] = [];
  let truncated = false;

  async function walkInto(
    absDir: string,
    depth: number,
    target: MemoryEntry[],
    limit: number,
    skipTopName?: string
  ): Promise<void> {
    if (depth > MAX_DEPTH || target.length >= limit) {
      if (target.length >= limit) truncated = true;
      return;
    }
    let dirents;
    try {
      dirents = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of dirents) {
      if (isHiddenEntry(ent.name)) continue;
      if (depth === 0 && skipTopName && ent.name === skipTopName) continue;
      if (target.length >= limit) {
        truncated = true;
        return;
      }
      const abs = join(absDir, ent.name);
      if (ent.isDirectory()) {
        await walkInto(abs, depth + 1, target, limit);
      } else if (ent.isFile()) {
        let size = 0;
        let mtime = 0;
        try {
          const st = await fs.stat(abs);
          size = st.size;
          mtime = st.mtimeMs;
        } catch {
          continue;
        }
        target.push({
          path: relative(root, abs).split(sep).join("/"),
          size,
          mtime,
          editable: isTextFile(ent.name) && size <= MAX_READ_BYTES,
        });
      }
    }
  }

  // Phase 1: Always collect `profile/**` first (root files & bots before projects).
  const profileDir = join(root, "profile");
  try {
    const profileStat = await fs.stat(profileDir);
    if (profileStat.isDirectory()) {
      const topProfileEnts = await fs.readdir(profileDir, { withFileTypes: true });
      // Order: top-level files (SOUL/USER_PROFILE/RESEARCH_TASTE), then bots/, then everything else (projects/)
      const rank = (ent: import("fs").Dirent) => {
        if (ent.isFile()) return 0;
        if (ent.name === "bots") return 1;
        if (ent.name === "projects") return 2;
        return 3;
      };
      topProfileEnts.sort(
        (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)
      );
      for (const ent of topProfileEnts) {
        if (isHiddenEntry(ent.name)) continue;
        if (profileOut.length >= MAX_PROFILE_ENTRIES) {
          truncated = true;
          break;
        }
        const abs = join(profileDir, ent.name);
        if (ent.isFile()) {
          try {
            const st = await fs.stat(abs);
            profileOut.push({
              path: relative(root, abs).split(sep).join("/"),
              size: st.size,
              mtime: st.mtimeMs,
              editable: isTextFile(ent.name) && st.size <= MAX_READ_BYTES,
            });
          } catch {
            continue;
          }
        } else if (ent.isDirectory()) {
          await walkInto(abs, 2, profileOut, MAX_PROFILE_ENTRIES);
        }
      }
    }
  } catch {
    // No profile dir yet.
  }

  // Phase 2: Collect remaining directories (`autoskills`, `executions`, `observations`, ...)
  await walkInto(root, 0, otherOut, MAX_ENTRIES, "profile");

  return {
    dir,
    exists: true,
    entries: [...profileOut, ...otherOut],
    truncated,
    projects,
    bots,
  };
}

export interface MemoryFile {
  path: string;
  content: string;
  size: number;
  mtime: number;
}

export interface ExecEntry {
  id: string;
  created_at: string;
  agent: string;
  session_id: string;
  project_id: string;
  project_name?: string;
  summary: string;
  obs_ids: string[];
  path: string;
}

export interface ExecListData {
  entries: ExecEntry[];
  truncated: boolean;
}

/** Read one memory text file. */
export async function readMemory(relPath: string): Promise<MemoryFile> {
  const root = await canonicalDirIfExists();
  if (!root) throw new MemoryNotFoundError("未找到记忆目录。");
  if (!isTextFile(relPath)) {
    throw new MemoryPathError("INVALID_PATH", "无法编辑此文件类型。");
  }
  const abs = await safeResolveExisting(root, relPath);
  const st = await fs.stat(abs);
  if (!st.isFile()) throw new MemoryPathError("INVALID_PATH", "目标不是文件。");
  if (st.size > MAX_READ_BYTES) {
    throw new MemoryPathError("INVALID_PATH", "文件过大，无法打开。");
  }
  const content = await fs.readFile(abs, "utf-8");
  return {
    path: relPath.replaceAll("\\", "/").replace(/^\/+/, ""),
    content,
    size: st.size,
    mtime: st.mtimeMs,
  };
}

async function writeFileAtomicLocked(target: string, content: string): Promise<void> {
  await fs.mkdir(dirname(target), { recursive: true });
  await withFileLock(target, async () => {
    const tmp = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, content, { encoding: "utf-8", mode: 0o600 });
      await fs.rename(tmp, target);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  });
}

/** Create or overwrite a memory text file (atomic temp + rename under file lock). */
export async function writeMemory(
  relPath: string,
  content: string,
  opts?: { workspaceBase?: string }
): Promise<MemoryFile> {
  if (typeof content !== "string") throw new Error("内容必须是字符串。");
  if (Buffer.byteLength(content, "utf-8") > MAX_WRITE_BYTES) {
    throw new Error("文件过大，无法保存。");
  }
  if (!isTextFile(relPath)) {
    throw new MemoryPathError("INVALID_PATH", "只能保存文本或 Markdown 记忆文件。");
  }
  const root = await ensureCanonicalDir();
  const target = await safeResolveForWrite(root, relPath);
  await writeFileAtomicLocked(target, content);

  const normalizedRel = relPath.replaceAll("\\", "/").replace(/^\/+/, "");
  // If writing a known Jinwu project's PROJECT_PROFILE.md, lazily create
  // project_meta.json alongside it so non-workspace readers keep the display name.
  const projMatch = normalizedRel.match(
    /^profile\/projects\/([^/]+)\/PROJECT_PROFILE\.md$/
  );
  if (projMatch) {
    const pid = projMatch[1];
    const metaPath = join(dirname(target), "project_meta.json");
    try {
      await fs.access(metaPath);
    } catch {
      const projects = await resolveMemoryProjects(root, opts).catch(() => []);
      const info = projects.find((p) => p.project_id === pid && p.is_jinwu_project);
      if (info) {
        const metaPayload =
          JSON.stringify(
            {
              project_id: info.project_id,
              slug: info.slug ?? "",
              display_name: info.display_name,
              project_root: info.project_root ?? "",
            },
            null,
            2
          ) + "\n";
        await writeFileAtomicLocked(metaPath, metaPayload).catch(() => {});
      }
    }
  }

  const st = await fs.stat(target);
  return {
    path: normalizedRel,
    content,
    size: st.size,
    mtime: st.mtimeMs,
  };
}

/** Permanently delete a memory file. */
export async function deleteMemory(relPath: string): Promise<void> {
  const root = await canonicalDirIfExists();
  if (!root) throw new MemoryNotFoundError("未找到记忆目录。");
  const abs = await safeResolveExisting(root, relPath);
  const st = await fs.stat(abs);
  if (!st.isFile()) throw new MemoryPathError("INVALID_PATH", "只能删除文件。");
  await fs.rm(abs, { force: true });
}

// ---------------------------------------------------------------------------
// Observations — 3-Layer Graph & Lifecycle Mutations
// ---------------------------------------------------------------------------

function asString(v: unknown, fallback = ""): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return fallback;
}

function asOptionalString(v: unknown): string | undefined {
  const s = asString(v);
  return s ? s : undefined;
}

function asNumber(v: unknown, fallback: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asBoolean(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const low = v.trim().toLowerCase();
    if (low === "true") return true;
    if (low === "false") return false;
  }
  return fallback;
}

function inferScopeFromPath(relPath: string): {
  scope: "bot" | "project" | "global";
  projectId: string;
  botId: string;
} {
  const parts = relPath.split("/");
  // observations/bots/<botId>/O-xxx.md
  if (parts[0] === "observations" && parts[1] === "bots" && parts.length >= 4) {
    return { scope: "bot", projectId: "", botId: parts[2] };
  }
  // observations/projects/<projectId>/O-xxx.md
  if (
    parts[0] === "observations" &&
    parts[1] === "projects" &&
    parts.length >= 4
  ) {
    return { scope: "project", projectId: parts[2], botId: "" };
  }
  return { scope: "global", projectId: "", botId: "" };
}

interface ParsedRelatedItem {
  id: string;
  relation: string;
  reason?: string;
  linked_at?: string;
}

function extractRelatedList(fm: Record<string, unknown>): ParsedRelatedItem[] {
  const raw = fm.related_observations;
  if (!Array.isArray(raw)) return [];
  const out: ParsedRelatedItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = asString(rec.id);
    const relation = asString(rec.relation);
    if (!id || !relation) continue;
    out.push({
      id,
      relation,
      reason: asOptionalString(rec.reason),
      linked_at: asOptionalString(rec.linked_at),
    });
  }
  return out;
}

function parseObservationFile(
  relPath: string,
  fileName: string,
  content: string,
  projectNameMap: Map<string, string>
): { node: ObsNode; related: ParsedRelatedItem[] } {
  const { yaml } = extractFrontmatter(content);
  const fm = parseYamlFrontmatter(yaml);
  const inferred = inferScopeFromPath(relPath);

  const id = asString(fm.id) || fileName.replace(/\.md$/, "");
  const scope = normalizeScope(asString(fm.scope) || inferred.scope);
  const project_id =
    scope === "project" ? asString(fm.project_id) || inferred.projectId : asString(fm.project_id);
  const bot_id =
    scope === "bot"
      ? asString(fm.bot_id) || inferred.botId || DEFAULT_BOT_ID
      : asString(fm.bot_id);
  const scope_id =
    scope === "bot" ? bot_id : scope === "project" ? project_id : "";
  const key = obsCompositeKey(scope, scope_id, id);

  const rawStatus = asString(fm.status).toLowerCase();
  const invalid_at = asOptionalString(fm.invalid_at);
  const status =
    rawStatus === "invalidated" || Boolean(invalid_at) ? "invalidated" : "active";

  const rawSummary = asString(fm.summary).replace(/\s*\n\s*/g, " ").trim();
  const memory_type = normalizeMemoryType(asString(fm.memory_type) || "semantic");
  const kind = asString(fm.kind) || "observation";
  const pinned = asBoolean(fm.pinned, false);
  const confidence = asNumber(fm.confidence, 0.7);
  const confirmation_count = Math.max(0, Math.round(asNumber(fm.confirmation_count, 0)));
  const decay_k =
    fm.decay_k !== undefined && fm.decay_k !== null
      ? asNumber(fm.decay_k, Number.NaN)
      : undefined;
  const injected_count = Math.max(0, Math.round(asNumber(fm.injected_count, 0)));
  const hit_count = Math.max(0, Math.round(asNumber(fm.hit_count, 0)));
  const source_bot_id = asOptionalString(fm.source_bot_id);

  let source: ObsSource | undefined;
  if (fm.source && typeof fm.source === "object" && !Array.isArray(fm.source)) {
    const s = fm.source as Record<string, unknown>;
    const parsed: ObsSource = {
      type: asOptionalString(s.type),
      agent: asOptionalString(s.agent),
      session_id: asOptionalString(s.session_id),
    };
    if (parsed.type || parsed.agent || parsed.session_id) source = parsed;
  }

  const node: ObsNode = {
    key,
    id,
    path: relPath,
    summary: rawSummary || id,
    memory_type,
    scope,
    scope_id,
    project_id,
    project_name: project_id ? projectNameMap.get(project_id) : undefined,
    bot_id,
    kind,
    status,
    pinned,
    confidence,
    confirmation_count,
    ...(decay_k !== undefined && Number.isFinite(decay_k) ? { decay_k } : {}),
    created_at: asString(fm.created_at),
    updated_at: asOptionalString(fm.updated_at),
    valid_at: asOptionalString(fm.valid_at),
    invalid_at,
    expired_at: asOptionalString(fm.expired_at),
    superseded_by: asOptionalString(fm.superseded_by),
    injected_count,
    hit_count,
    ...(source_bot_id ? { source_bot_id } : {}),
    ...(source ? { source } : {}),
    degree: 0,
  };

  return { node, related: extractRelatedList(fm) };
}

export interface ListObservationsOptions {
  projectSlug?: string;
  includeInvalidated?: boolean;
  scope?: string;
  projectId?: string;
  botId?: string;
  workspaceBase?: string;
}

export async function listObservations(
  opts: ListObservationsOptions = {}
): Promise<ObsGraphData> {
  const emptyStats: ObsLayerStats = {
    total: 0,
    active: 0,
    invalidated: 0,
    pinned: 0,
    by_scope: {
      bot: { active: 0, invalidated: 0 },
      project: { active: 0, invalidated: 0 },
      global: { active: 0, invalidated: 0 },
    },
    by_type: { semantic: 0, procedural: 0, episodic: 0 },
    hindsight_rules: { active: 0, invalidated: 0 },
  };

  const maybeRoot = await canonicalDirIfExists();
  if (!maybeRoot) {
    return { nodes: [], edges: [], projects: [], bots: [DEFAULT_BOT_ID], stats: emptyStats };
  }
  const root = maybeRoot;
  const projectsInfo = await resolveMemoryProjects(root, {
    workspaceBase: opts.workspaceBase,
  });
  const projectNameMap = new Map(
    projectsInfo.map((p) => [p.project_id, p.display_name])
  );
  const projectInfoMap = new Map(projectsInfo.map((p) => [p.project_id, p]));

  const obsDir = join(root, "observations");
  try {
    await fs.access(obsDir);
  } catch {
    return {
      nodes: [],
      edges: [],
      projects: [],
      bots: [DEFAULT_BOT_ID],
      stats: emptyStats,
    };
  }

  const allNodes = new Map<string, ObsNode>();
  const rawLinks: Array<{ sourceNode: ObsNode; rel: ParsedRelatedItem }> = [];

  async function walk(dir: string): Promise<void> {
    let dirents: import("fs").Dirent[];
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of dirents) {
      if (isHiddenEntry(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(abs);
      } else if (ent.isFile() && ent.name.endsWith(".md")) {
        const content = await fs.readFile(abs, "utf-8").catch(() => null);
        if (!content) continue;
        const relPath = relative(root, abs).split(sep).join("/");
        const { node, related } = parseObservationFile(
          relPath,
          ent.name,
          content,
          projectNameMap
        );
        allNodes.set(node.key, node);
        for (const rel of related) {
          rawLinks.push({ sourceNode: node, rel });
        }
      }
    }
  }

  await walk(obsDir);

  // Compute full 3-layer stats across all observations before display filters.
  const stats: ObsLayerStats = {
    total: 0,
    active: 0,
    invalidated: 0,
    pinned: 0,
    by_scope: {
      bot: { active: 0, invalidated: 0 },
      project: { active: 0, invalidated: 0 },
      global: { active: 0, invalidated: 0 },
    },
    by_type: { semantic: 0, procedural: 0, episodic: 0 },
    hindsight_rules: { active: 0, invalidated: 0 },
  };
  const projectCounts = new Map<string, number>();
  const botSet = new Set<string>([DEFAULT_BOT_ID]);

  for (const n of allNodes.values()) {
    stats.total += 1;
    const isInvalid = n.status === "invalidated";
    const sc = normalizeScope(n.scope);
    if (isInvalid) {
      stats.invalidated += 1;
      stats.by_scope[sc].invalidated += 1;
    } else {
      stats.active += 1;
      stats.by_scope[sc].active += 1;
      const mt = normalizeMemoryType(n.memory_type);
      stats.by_type[mt] += 1;
    }
    if (n.pinned && !isInvalid) stats.pinned += 1;
    if (n.kind === "hindsight_rule") {
      if (isInvalid) stats.hindsight_rules.invalidated += 1;
      else stats.hindsight_rules.active += 1;
    }
    if (sc === "project" && n.project_id) {
      projectCounts.set(n.project_id, (projectCounts.get(n.project_id) ?? 0) + 1);
    }
    if (sc === "bot" && n.bot_id) {
      botSet.add(n.bot_id);
    }
  }

  // Filter nodes per query options.
  const includeInvalidated = Boolean(opts.includeInvalidated);
  const scopeFilter = opts.scope && opts.scope !== "all" ? normalizeScope(opts.scope) : null;
  const projectFilter = opts.projectId?.trim() || null;
  // Project Home links use the workspace slug; memory is keyed by canonical root.
  const scopedProject = opts.projectSlug === undefined ? undefined : projectsInfo.find(
    project => project.is_jinwu_project && project.slug === opts.projectSlug
  );
  const botFilter = opts.botId?.trim() || null;

  const visibleNodes = new Map<string, ObsNode>();
  for (const n of allNodes.values()) {
    if (!includeInvalidated && n.status === "invalidated") continue;
    if (scopeFilter && n.scope !== scopeFilter) continue;
    if (projectFilter && n.project_id !== projectFilter) continue;
    if (opts.projectSlug !== undefined && (
      !scopedProject || n.scope !== "project" || n.project_id !== scopedProject.project_id
    )) continue;
    if (botFilter && n.bot_id !== botFilter) continue;
    visibleNodes.set(n.key, n);
  }

  // Resolve edges safely: same (scope, scope_id) first, then global (never across
  // unrelated projects!).
  const edges: ObsEdge[] = [];
  const edgeDedup = new Set<string>();
  for (const { sourceNode, rel } of rawLinks) {
    if (!visibleNodes.has(sourceNode.key)) continue;
    const sameScopeKey = obsCompositeKey(
      sourceNode.scope,
      sourceNode.scope_id,
      rel.id
    );
    const globalKey = obsCompositeKey("global", "", rel.id);
    let targetKey: string | null = null;
    if (visibleNodes.has(sameScopeKey)) {
      targetKey = sameScopeKey;
    } else if (sourceNode.scope !== "global" && visibleNodes.has(globalKey)) {
      targetKey = globalKey;
    }
    if (!targetKey || targetKey === sourceNode.key) continue;

    const dedupKey = `${sourceNode.key}::${targetKey}::${rel.relation}`;
    if (edgeDedup.has(dedupKey)) continue;
    edgeDedup.add(dedupKey);

    edges.push({
      source: sourceNode.key,
      target: targetKey,
      source_id: sourceNode.id,
      target_id: rel.id,
      relation: rel.relation,
      ...(rel.reason ? { reason: rel.reason } : {}),
      ...(rel.linked_at ? { linked_at: rel.linked_at } : {}),
    });
    visibleNodes.get(sourceNode.key)!.degree += 1;
    visibleNodes.get(targetKey)!.degree += 1;
  }

  // Build project summary list for graph dropdowns.
  const projectSummaries: ObsProjectSummary[] = [];
  for (const [pid, count] of projectCounts.entries()) {
    const info = projectInfoMap.get(pid);
    projectSummaries.push({
      project_id: pid,
      slug: info?.slug,
      display_name: info?.display_name || pid,
      is_jinwu_project: Boolean(info?.is_jinwu_project),
      observation_count: count,
    });
  }
  projectSummaries.sort((a, b) => {
    if (a.is_jinwu_project !== b.is_jinwu_project) return a.is_jinwu_project ? -1 : 1;
    return b.observation_count - a.observation_count || a.display_name.localeCompare(b.display_name, "zh-CN");
  });

  return {
    nodes: Array.from(visibleNodes.values()),
    edges,
    projects: projectSummaries,
    bots: Array.from(botSet),
    stats,
  };
}

export type ObservationAction = "pin" | "unpin" | "invalidate" | "restore";

export interface MutateObservationInput {
  path: string;
  action?: ObservationAction;
  pinned?: boolean;
  status?: "active" | "invalidated";
  reason?: string;
  workspaceBase?: string;
}

/**
 * Mutate an observation's lifecycle frontmatter (`pinned`, `status`,
 * `invalid_at`, `updated_at`) with atomic locked writes while preserving all
 * other frontmatter fields and the markdown body verbatim.
 */
export async function mutateObservation(
  input: MutateObservationInput
): Promise<ObsNode> {
  const relPath = input.path.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!relPath.startsWith("observations/") || !relPath.endsWith(".md")) {
    throw new MemoryPathError("INVALID_PATH", "仅支持修改 observations/ 下的观察记录文件。");
  }
  const root = await canonicalDirIfExists();
  if (!root) throw new MemoryNotFoundError("未找到记忆目录。");

  const existingAbs = await safeResolveExisting(root, relPath);
  const writeTarget = await safeResolveForWrite(root, relPath);
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  let updatedContent = "";
  await withFileLock(writeTarget, async () => {
    const raw = await fs.readFile(existingAbs, "utf-8");
    const { yaml, body, hasFrontmatter } = extractFrontmatter(raw);
    const fm = hasFrontmatter ? parseYamlFrontmatter(yaml) : {};

    let nextPinned: boolean | undefined = input.pinned;
    let nextStatus: "active" | "invalidated" | undefined = input.status;

    if (input.action === "pin") nextPinned = true;
    else if (input.action === "unpin") nextPinned = false;
    else if (input.action === "invalidate") nextStatus = "invalidated";
    else if (input.action === "restore") nextStatus = "active";

    if (nextPinned === undefined && nextStatus === undefined) {
      throw new Error("必须指定有效的观察记录操作（pin/unpin/invalidate/restore）。");
    }

    if (nextPinned !== undefined) {
      fm.pinned = nextPinned;
    }
    if (nextStatus === "invalidated") {
      fm.status = "invalidated";
      fm.invalid_at = nowIso;
    } else if (nextStatus === "active") {
      fm.status = "active";
      delete fm.invalid_at;
      delete fm.expired_at;
      delete fm.superseded_by;
    }
    fm.updated_at = nowIso;

    const newYaml = serializeYamlFrontmatter(fm);
    const sepBody = body.startsWith("\n") ? body : `\n${body}`;
    updatedContent = `---\n${newYaml}\n---${sepBody}`;

    const tmp = `${writeTarget}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, updatedContent, { encoding: "utf-8", mode: 0o600 });
      await fs.rename(tmp, writeTarget);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  });

  const projectsInfo = await resolveMemoryProjects(root, {
    workspaceBase: input.workspaceBase,
  });
  const projectNameMap = new Map(
    projectsInfo.map((p) => [p.project_id, p.display_name])
  );
  const fileName = relPath.split("/").pop() || relPath;
  const { node } = parseObservationFile(
    relPath,
    fileName,
    updatedContent,
    projectNameMap
  );
  return node;
}

// ---------------------------------------------------------------------------
// Executions
// ---------------------------------------------------------------------------

export async function listExecutions(opts?: {
  workspaceBase?: string;
}): Promise<ExecListData> {
  const maybeRoot = await canonicalDirIfExists();
  if (!maybeRoot) return { entries: [], truncated: false };
  const root = maybeRoot;
  const execDir = join(root, "executions");
  try {
    await fs.access(execDir);
  } catch {
    return { entries: [], truncated: false };
  }

  const projectsInfo = await resolveMemoryProjects(root, opts);
  const projectNameMap = new Map(
    projectsInfo.map((p) => [p.project_id, p.display_name])
  );

  const entries: ExecEntry[] = [];
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (entries.length >= MAX_ENTRIES) {
      truncated = true;
      return;
    }
    let dirents: import("fs").Dirent[];
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of dirents) {
      if (isHiddenEntry(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(abs);
      } else if (ent.isFile() && ent.name.endsWith(".md")) {
        const content = await fs.readFile(abs, "utf-8").catch(() => null);
        if (!content) continue;
        const { yaml, body } = extractFrontmatter(content);
        const fm = parseYamlFrontmatter(yaml);
        const id = asString(fm.id) || ent.name.replace(/\.md$/, "");
        const created_at = asString(fm.created_at);
        const project_id = asString(fm.project_id);
        const sourceObj =
          fm.source && typeof fm.source === "object" && !Array.isArray(fm.source)
            ? (fm.source as Record<string, unknown>)
            : null;
        const agent = asString(sourceObj?.agent ?? fm.agent);
        const session_id = asString(sourceObj?.session_id ?? fm.session_id);
        const trimmedBody = body.trim();
        const summaryMatch = trimmedBody.match(
          /^##\s+Summary\s*\r?\n([\s\S]*?)(?=\n##\s|\s*$)/m
        );
        const summary = summaryMatch
          ? summaryMatch[1].trim()
          : trimmedBody.slice(0, 500);
        const obs_ids = [
          ...new Set(trimmedBody.match(/\bO-[0-9a-f]{16}\b/g) ?? []),
        ];
        entries.push({
          id,
          created_at,
          agent,
          session_id,
          project_id,
          project_name: project_id ? projectNameMap.get(project_id) : undefined,
          summary,
          obs_ids,
          path: relative(root, abs).split(sep).join("/"),
        });
      }
    }
  }

  await walk(execDir);
  entries.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { entries, truncated };
}

// ---------------------------------------------------------------------------
// Audit History (.index.sqlite3, strictly read-only) & 3-Layer Stats
// ---------------------------------------------------------------------------

interface SqliteStatementLike {
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabaseLike {
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

type DatabaseSyncCtor = new (
  location: string,
  options?: { readOnly?: boolean; timeout?: number }
) => SqliteDatabaseLike;

let cachedDatabaseSync: DatabaseSyncCtor | null | undefined;

async function loadDatabaseSync(): Promise<DatabaseSyncCtor | null> {
  if (cachedDatabaseSync !== undefined) return cachedDatabaseSync;
  try {
    const specifier = "node:" + "sqlite";
    const mod = (await import(/* webpackIgnore: true */ specifier)) as {
      DatabaseSync?: DatabaseSyncCtor;
    };
    cachedDatabaseSync =
      typeof mod.DatabaseSync === "function" ? mod.DatabaseSync : null;
  } catch {
    cachedDatabaseSync = null;
  }
  return cachedDatabaseSync;
}

function normalizeTimestamp(val: unknown): string {
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return "";
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) {
        const ms = n < 1e12 ? n * 1000 : n;
        return new Date(ms).toISOString();
      }
    }
    return trimmed;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    const ms = val < 1e12 ? val * 1000 : val;
    return new Date(ms).toISOString();
  }
  return "";
}

export interface MemoryHistoryEvent {
  id: string;
  memory_id: string;
  scope: string;
  scope_id: string;
  project_name?: string;
  event: string;
  old_content: string;
  new_content: string;
  reason: string;
  actor: string;
  created_at: string;
}

export interface MemoryLayerStats {
  bot: { active: number; invalidated: number; profiles: number };
  project: {
    active: number;
    invalidated: number;
    profiles: number;
    empty_templates: number;
  };
  global: { active: number; invalidated: number; profiles: number };
  totals: {
    active: number;
    invalidated: number;
    pinned: number;
    hindsight_active: number;
    hindsight_invalidated: number;
    deductions: number;
    inductions: number;
  };
  by_type: {
    semantic: number;
    procedural: number;
    episodic: number;
  };
}

export interface MemoryHistoryData {
  events: MemoryHistoryEvent[];
  stats: MemoryLayerStats;
  db_available: boolean;
  db_exists: boolean;
  projects: MemoryProjectInfo[];
}

export interface MemoryHistoryOptions {
  scope?: string;
  event?: string;
  memoryId?: string;
  limit?: number;
  workspaceBase?: string;
}

const CORE_GLOBAL_PROFILES = [
  "profile/USER_PROFILE.md",
  "profile/RESEARCH_TASTE.md",
  "profile/SOUL.md",
];

/**
 * Read memory audit history from `~/.jw/memories/.index.sqlite3` (strictly
 * read-only, graceful fallback when DB or SQLite module is absent) and compute
 * full 3-layer observability statistics.
 */
export async function listMemoryHistory(
  opts: MemoryHistoryOptions = {}
): Promise<MemoryHistoryData> {
  const maybeRoot = await canonicalDirIfExists();
  const [projects, bots, obsData] = await Promise.all([
    resolveMemoryProjects(maybeRoot, { workspaceBase: opts.workspaceBase }),
    resolveMemoryBots(maybeRoot),
    listObservations({
      includeInvalidated: true,
      workspaceBase: opts.workspaceBase,
    }),
  ]);
  const projectNameMap = new Map(
    projects.map((p) => [p.project_id, p.display_name])
  );

  // Count existing global profiles.
  let globalProfiles = 0;
  if (maybeRoot) {
    for (const rel of CORE_GLOBAL_PROFILES) {
      try {
        const st = await fs.stat(join(maybeRoot, rel));
        if (st.isFile()) globalProfiles += 1;
      } catch {
        // Absent
      }
    }
  }

  let deductions = 0;
  let inductions = 0;
  for (const n of obsData.nodes) {
    if (n.status === "invalidated") continue;
    if (n.kind === "deduction") deductions += 1;
    else if (n.kind === "induction") inductions += 1;
  }

  const obsStats = obsData.stats ?? {
    total: 0,
    active: 0,
    invalidated: 0,
    pinned: 0,
    by_scope: {
      bot: { active: 0, invalidated: 0 },
      project: { active: 0, invalidated: 0 },
      global: { active: 0, invalidated: 0 },
    },
    by_type: { semantic: 0, procedural: 0, episodic: 0 },
    hindsight_rules: { active: 0, invalidated: 0 },
  };

  const stats: MemoryLayerStats = {
    bot: {
      active: obsStats.by_scope.bot.active,
      invalidated: obsStats.by_scope.bot.invalidated,
      profiles: bots.filter((b) => b.profile_exists).length,
    },
    project: {
      active: obsStats.by_scope.project.active,
      invalidated: obsStats.by_scope.project.invalidated,
      profiles: projects.filter((p) => p.profile_exists && !p.is_empty_template)
        .length,
      empty_templates: projects.filter(
        (p) => p.profile_exists && p.is_empty_template
      ).length,
    },
    global: {
      active: obsStats.by_scope.global.active,
      invalidated: obsStats.by_scope.global.invalidated,
      profiles: globalProfiles,
    },
    totals: {
      active: obsStats.active,
      invalidated: obsStats.invalidated,
      pinned: obsStats.pinned,
      hindsight_active: obsStats.hindsight_rules.active,
      hindsight_invalidated: obsStats.hindsight_rules.invalidated,
      deductions,
      inductions,
    },
    by_type: obsStats.by_type,
  };

  const DatabaseSync = await loadDatabaseSync();
  const dbPath = maybeRoot ? join(maybeRoot, ".index.sqlite3") : "";
  let dbExists = false;
  if (dbPath) {
    try {
      const st = await fs.stat(dbPath);
      dbExists = st.isFile();
    } catch {
      dbExists = false;
    }
  }

  if (!DatabaseSync || !dbExists) {
    return {
      events: [],
      stats,
      db_available: Boolean(DatabaseSync),
      db_exists: dbExists,
      projects,
    };
  }

  const limit = Math.max(1, Math.min(500, Math.round(opts.limit ?? 200)));
  const events: MemoryHistoryEvent[] = [];
  let db: SqliteDatabaseLike | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1500 });
    const cols = db
      .prepare("PRAGMA table_info(memory_history)")
      .all()
      .map((r) => String(r.name ?? ""));
    if (cols.length > 0) {
      const colSet = new Set(cols);
      const selectCols = [
        "id",
        "memory_id",
        "scope",
        "scope_id",
        "event",
        "old_content",
        "new_content",
        "reason",
        "actor",
        "created_at",
      ].filter((c) => colSet.has(c));

      if (selectCols.length > 0) {
        const where: string[] = [];
        const params: unknown[] = [];
        if (opts.scope && opts.scope !== "all" && colSet.has("scope")) {
          where.push("scope = ?");
          params.push(normalizeScope(opts.scope));
        }
        if (opts.event && opts.event !== "all" && colSet.has("event")) {
          where.push("UPPER(event) = UPPER(?)");
          params.push(opts.event.trim());
        }
        if (opts.memoryId && opts.memoryId.trim() && colSet.has("memory_id")) {
          where.push("memory_id = ?");
          params.push(opts.memoryId.trim());
        }
        const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
        const orderSql = colSet.has("created_at")
          ? "ORDER BY created_at DESC"
          : colSet.has("id")
          ? "ORDER BY id DESC"
          : "";
        const sql = `SELECT ${selectCols.join(", ")} FROM memory_history ${whereSql} ${orderSql} LIMIT ?`;
        params.push(limit);

        const rows = db.prepare(sql).all(...params);
        for (const row of rows) {
          const scope = asString(row.scope || "global");
          const scopeId = asString(row.scope_id);
          events.push({
            id: asString(row.id) || randomUUID(),
            memory_id: asString(row.memory_id),
            scope,
            scope_id: scopeId,
            project_name:
              scope === "project" && scopeId
                ? projectNameMap.get(scopeId)
                : undefined,
            event: asString(row.event).toUpperCase(),
            old_content: asString(row.old_content),
            new_content: asString(row.new_content),
            reason: asString(row.reason),
            actor: asString(row.actor),
            created_at: normalizeTimestamp(row.created_at),
          });
        }
      }
    }
  } catch {
    // Corrupted/locked/uninitialized DB: degrade gracefully with empty events.
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }

  return {
    events,
    stats,
    db_available: true,
    db_exists: true,
    projects,
  };
}
