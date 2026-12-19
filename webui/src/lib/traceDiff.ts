/**
 * Pure unified-diff / patch parser and intraline highlighter for Agent traces.
 *
 * Zero React/DOM dependencies so unit tests run directly with
 * `node --experimental-strip-types --test`.
 */

export type DiffChangeStatus = "A" | "M" | "D" | "R";
export type DiffStatBlockKind = "add" | "del" | "neutral";

export interface IntralineSegment {
  text: string;
  changed: boolean;
}

export interface ParsedDiffLine {
  kind: "add" | "del" | "context" | "hunk" | "meta";
  oldLine: number | null;
  newLine: number | null;
  text: string;
  segments?: IntralineSegment[];
}

export interface ParsedDiffFile {
  path: string;
  oldPath?: string;
  status: DiffChangeStatus;
  additions: number;
  deletions: number;
  lines: ParsedDiffLine[];
  raw: string;
}

export interface DiffStatSummary {
  filesChanged: number;
  additions: number;
  deletions: number;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;
const BARE_HUNK_RE = /^@@(?:\s+(.*))?$/;
const MAX_INTRALINE_BLOCK = 24;

const SKIP_HEADER_PREFIXES = [
  "diff --git ",
  "index ",
  "--- ",
  "+++ ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "dissimilarity index ",
  "rename from ",
  "rename to ",
  "copy from ",
  "copy to ",
  "*** Begin Patch",
  "*** End Patch",
  "*** Update File:",
  "*** Add File:",
  "*** Delete File:",
  "*** Move to:",
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePathPrefix(raw: string): string {
  const trimmed = raw.trim().replace(/^"+|"+$/g, "");
  if (trimmed === "/dev/null") return trimmed;
  return trimmed.replace(/^[ab]\//, "");
}

function normalizeStatusKind(
  kind: unknown,
  fallback: DiffChangeStatus = "M"
): { status: DiffChangeStatus; movePath?: string } {
  let raw = "";
  let movePath: string | undefined;
  if (typeof kind === "string") {
    raw = kind.trim().toLowerCase();
  } else if (isObject(kind)) {
    if (typeof kind.type === "string") raw = kind.type.trim().toLowerCase();
    else if (typeof kind.kind === "string") raw = kind.kind.trim().toLowerCase();
    if (typeof kind.move_path === "string" && kind.move_path.trim()) {
      movePath = kind.move_path.trim();
    } else if (typeof kind.movePath === "string" && kind.movePath.trim()) {
      movePath = kind.movePath.trim();
    }
  }
  if (movePath) return { status: "R", movePath };
  if (raw === "add" || raw === "added" || raw === "create" || raw === "created" || raw === "a") {
    return { status: "A" };
  }
  if (raw === "delete" || raw === "deleted" || raw === "remove" || raw === "removed" || raw === "d") {
    return { status: "D" };
  }
  if (raw === "rename" || raw === "renamed" || raw === "move" || raw === "moved" || raw === "r") {
    return { status: "R" };
  }
  if (raw === "update" || raw === "updated" || raw === "modify" || raw === "modified" || raw === "m") {
    return { status: "M" };
  }
  return { status: fallback };
}

/**
 * Highlight the changed middle span between two paired lines using longest
 * common prefix and suffix. Returns `null` when identical or too dissimilar
 * (<15% shared context) to avoid noisy highlighting on full rewrites.
 */
export function computeIntralineSegments(
  oldText: string,
  newText: string
): { oldSegments: IntralineSegment[]; newSegments: IntralineSegment[] } | null {
  if (oldText === newText) return null;
  const oldLen = oldText.length;
  const newLen = newText.length;
  const minLen = Math.min(oldLen, newLen);
  const maxLen = Math.max(oldLen, newLen);
  if (maxLen === 0) return null;

  let prefix = 0;
  while (prefix < minLen && oldText[prefix] === newText[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText[oldLen - 1 - suffix] === newText[newLen - 1 - suffix]
  ) {
    suffix += 1;
  }

  const shared = prefix + suffix;
  if (shared === 0 || shared / maxLen < 0.15) {
    return null;
  }

  const build = (src: string): IntralineSegment[] => {
    const segs: IntralineSegment[] = [];
    if (prefix > 0) segs.push({ text: src.slice(0, prefix), changed: false });
    const midEnd = src.length - suffix;
    if (midEnd > prefix) segs.push({ text: src.slice(prefix, midEnd), changed: true });
    if (suffix > 0) segs.push({ text: src.slice(midEnd), changed: false });
    return segs;
  };

  return { oldSegments: build(oldText), newSegments: build(newText) };
}

function applyIntralineHighlights(lines: ParsedDiffLine[]): void {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind !== "del") {
      i += 1;
      continue;
    }
    const delStart = i;
    while (i < lines.length && lines[i].kind === "del") i += 1;
    const delEnd = i;
    const addStart = i;
    while (i < lines.length && lines[i].kind === "add") i += 1;
    const addEnd = i;

    const delCount = delEnd - delStart;
    const addCount = addEnd - addStart;
    if (delCount > 0 && delCount === addCount && delCount <= MAX_INTRALINE_BLOCK) {
      for (let k = 0; k < delCount; k += 1) {
        const pair = computeIntralineSegments(
          lines[delStart + k].text,
          lines[addStart + k].text
        );
        if (pair) {
          lines[delStart + k].segments = pair.oldSegments;
          lines[addStart + k].segments = pair.newSegments;
        }
      }
    }
  }
}

function isBoilerplateHeader(line: string): boolean {
  return SKIP_HEADER_PREFIXES.some((prefix) => line.startsWith(prefix));
}

export function parseDiffText(
  diffText: string,
  path: string,
  kind?: unknown,
  explicitOldPath?: string
): ParsedDiffFile {
  const normalizedRaw = (diffText || "").replace(/\r\n/g, "\n");
  const normalizedLines = normalizedRaw.split("\n");
  if (normalizedLines.length > 0 && normalizedLines[normalizedLines.length - 1] === "") {
    normalizedLines.pop();
  }

  const normalizedKind = normalizeStatusKind(kind, "M");
  let status: DiffChangeStatus = normalizedKind.status;
  let oldPath = explicitOldPath?.trim() || undefined;
  let targetPath = normalizedKind.movePath || path || "(unknown)";

  const hasDiffMarkers = normalizedLines.some(
    (line) =>
      line.startsWith("@@") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("diff --git ") ||
      line.startsWith("*** Add File:") ||
      line.startsWith("*** Update File:") ||
      line.startsWith("*** Delete File:")
  );

  // Infer status from headers when kind wasn't explicit.
  let hasHeaderAdd = false;
  let hasHeaderDel = false;
  for (const line of normalizedLines) {
    if (line.startsWith("*** Add File:")) hasHeaderAdd = true;
    if (line.startsWith("*** Delete File:")) hasHeaderDel = true;
    if (line.startsWith("new file mode ")) hasHeaderAdd = true;
    if (line.startsWith("deleted file mode ")) hasHeaderDel = true;
    if (line.startsWith("--- ")) {
      const from = normalizePathPrefix(line.slice(4));
      if (from === "/dev/null") hasHeaderAdd = true;
      else if (!oldPath && from !== targetPath) oldPath = from;
    }
    if (line.startsWith("+++ ")) {
      const to = normalizePathPrefix(line.slice(4));
      if (to === "/dev/null") hasHeaderDel = true;
      else if (targetPath === "(unknown)") targetPath = to;
    }
    if (line.startsWith("rename from ")) {
      oldPath = line.slice("rename from ".length).trim();
      status = "R";
    }
    if (line.startsWith("rename to ")) {
      targetPath = line.slice("rename to ".length).trim() || targetPath;
      status = "R";
    }
    if (line.startsWith("*** Move to:")) {
      const moved = line.slice("*** Move to:".length).trim();
      if (moved) {
        oldPath = oldPath || targetPath;
        targetPath = moved;
        status = "R";
      }
    }
  }
  if (!kind) {
    if (hasHeaderAdd && !hasHeaderDel) status = "A";
    else if (hasHeaderDel && !hasHeaderAdd) status = "D";
  }

  // Raw new-file content without unified diff headers/prefixes.
  const looksLikeRawAdd =
    status === "A" &&
    !hasDiffMarkers &&
    normalizedLines.length > 0 &&
    !normalizedLines.every((line) => line.startsWith("+") || line === "");
  if (looksLikeRawAdd) {
    const lines: ParsedDiffLine[] = normalizedLines.map((text, idx) => ({
      kind: "add",
      oldLine: null,
      newLine: idx + 1,
      text,
    }));
    return {
      path: targetPath,
      oldPath,
      status: "A",
      additions: lines.length,
      deletions: 0,
      lines,
      raw: normalizedRaw,
    };
  }

  const parsedLines: ParsedDiffLine[] = [];
  let oldCursor: number | null = null;
  let newCursor: number | null = null;
  let additions = 0;
  let deletions = 0;
  let sawHunk = false;

  for (const line of normalizedLines) {
    if (isBoilerplateHeader(line)) continue;

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      oldCursor = Number.parseInt(hunkMatch[1], 10);
      newCursor = Number.parseInt(hunkMatch[3], 10);
      sawHunk = true;
      parsedLines.push({
        kind: "hunk",
        oldLine: null,
        newLine: null,
        text: line,
      });
      continue;
    }

    if (BARE_HUNK_RE.test(line)) {
      oldCursor = null;
      newCursor = null;
      sawHunk = true;
      parsedLines.push({
        kind: "hunk",
        oldLine: null,
        newLine: null,
        text: line,
      });
      continue;
    }

    if (line.startsWith("\\ No newline at end of file")) {
      parsedLines.push({
        kind: "meta",
        oldLine: null,
        newLine: null,
        text: line,
      });
      continue;
    }

    if (line.startsWith("+") && (sawHunk || status === "A" || hasDiffMarkers || !line.startsWith("+++"))) {
      parsedLines.push({
        kind: "add",
        oldLine: null,
        newLine: newCursor,
        text: line.slice(1),
      });
      if (newCursor !== null) newCursor += 1;
      additions += 1;
      continue;
    }

    if (line.startsWith("-") && (sawHunk || status === "D" || hasDiffMarkers || !line.startsWith("---"))) {
      parsedLines.push({
        kind: "del",
        oldLine: oldCursor,
        newLine: null,
        text: line.slice(1),
      });
      if (oldCursor !== null) oldCursor += 1;
      deletions += 1;
      continue;
    }

    if (line.startsWith(" ") && (sawHunk || hasDiffMarkers)) {
      parsedLines.push({
        kind: "context",
        oldLine: oldCursor,
        newLine: newCursor,
        text: line.slice(1),
      });
      if (oldCursor !== null) oldCursor += 1;
      if (newCursor !== null) newCursor += 1;
      continue;
    }

    // Bare line inside patch context or non-diff fallback.
    if (sawHunk) {
      parsedLines.push({
        kind: "context",
        oldLine: oldCursor,
        newLine: newCursor,
        text: line,
      });
      if (oldCursor !== null) oldCursor += 1;
      if (newCursor !== null) newCursor += 1;
    } else if (status === "D" && !hasDiffMarkers) {
      parsedLines.push({
        kind: "del",
        oldLine: (oldCursor ?? 1),
        newLine: null,
        text: line,
      });
      oldCursor = (oldCursor ?? 1) + 1;
      deletions += 1;
    } else {
      parsedLines.push({
        kind: "context",
        oldLine: null,
        newLine: null,
        text: line,
      });
    }
  }

  applyIntralineHighlights(parsedLines);

  return {
    path: targetPath,
    oldPath: oldPath && oldPath !== targetPath ? oldPath : undefined,
    status,
    additions,
    deletions,
    lines: parsedLines,
    raw: normalizedRaw,
  };
}

export function extractFileChanges(changes: unknown): ParsedDiffFile[] {
  if (!Array.isArray(changes)) return [];
  const files: ParsedDiffFile[] = [];
  for (const entry of changes) {
    if (!isObject(entry)) continue;
    const rawPath =
      typeof entry.path === "string" && entry.path.trim()
        ? entry.path.trim()
        : typeof entry.file_path === "string" && entry.file_path.trim()
          ? entry.file_path.trim()
          : "(unknown)";
    const explicitOldPath =
      typeof entry.oldPath === "string" && entry.oldPath.trim()
        ? entry.oldPath.trim()
        : typeof entry.old_path === "string" && entry.old_path.trim()
          ? entry.old_path.trim()
          : undefined;
    const kind = entry.kind ?? entry.type ?? entry.status;
    const diffText =
      typeof entry.diff === "string"
        ? entry.diff
        : typeof entry.patch === "string"
          ? entry.patch
          : typeof entry.content === "string"
            ? entry.content
            : "";
    files.push(parseDiffText(diffText, rawPath, kind, explicitOldPath));
  }
  return files;
}

function splitApplyPatch(patchText: string): ParsedDiffFile[] {
  const normalized = (patchText || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const files: ParsedDiffFile[] = [];

  // Codex `*** Update File:` / `*** Add File:` / `*** Delete File:` format.
  const hasCodexHeaders = lines.some((l) =>
    /^\*\*\* (?:Add|Update|Delete) File:/.test(l)
  );
  if (hasCodexHeaders) {
    let curPath = "";
    let curKind: DiffChangeStatus = "M";
    let curMove: string | undefined;
    let buf: string[] = [];
    const flush = () => {
      if (!curPath) return;
      files.push(
        parseDiffText(
          buf.join("\n"),
          curMove || curPath,
          curMove ? "R" : curKind,
          curMove ? curPath : undefined
        )
      );
      curPath = "";
      curKind = "M";
      curMove = undefined;
      buf = [];
    };
    for (const line of lines) {
      const m = /^\*\*\* (Add|Update|Delete) File:\s*(.+)$/.exec(line);
      if (m) {
        flush();
        curKind = m[1] === "Add" ? "A" : m[1] === "Delete" ? "D" : "M";
        curPath = m[2].trim();
        continue;
      }
      if (line.startsWith("*** Move to:")) {
        curMove = line.slice("*** Move to:".length).trim() || undefined;
        continue;
      }
      if (line.startsWith("*** Begin Patch") || line.startsWith("*** End Patch")) {
        continue;
      }
      if (curPath) buf.push(line);
    }
    flush();
    return files;
  }

  // Standard multi-file `diff --git a/... b/...` format.
  const hasGitHeaders = lines.some((l) => l.startsWith("diff --git "));
  if (hasGitHeaders) {
    let curPath = "";
    let curOldPath: string | undefined;
    let buf: string[] = [];
    const flush = () => {
      if (!curPath && buf.length === 0) return;
      files.push(parseDiffText(buf.join("\n"), curPath || "(unknown)", undefined, curOldPath));
      curPath = "";
      curOldPath = undefined;
      buf = [];
    };
    for (const line of lines) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (m) {
        flush();
        curOldPath = m[1] !== m[2] ? m[1] : undefined;
        curPath = m[2];
        buf.push(line);
        continue;
      }
      buf.push(line);
    }
    flush();
    return files;
  }

  if (normalized.trim()) {
    files.push(parseDiffText(normalized, "(patch)"));
  }
  return files;
}

function buildEditPairDiff(
  path: string,
  pairs: Array<{ oldText: string; newText: string }>
): ParsedDiffFile {
  const lines: ParsedDiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let oldCursor = 1;
  let newCursor = 1;

  for (let idx = 0; idx < pairs.length; idx += 1) {
    const pair = pairs[idx];
    const oldLines = pair.oldText.replace(/\r\n/g, "\n").split("\n");
    const newLines = pair.newText.replace(/\r\n/g, "\n").split("\n");
    if (pairs.length > 1 || idx === 0) {
      lines.push({
        kind: "hunk",
        oldLine: null,
        newLine: null,
        text: `@@ -${oldCursor},${oldLines.length} +${newCursor},${newLines.length} @@`,
      });
    }
    for (const text of oldLines) {
      lines.push({ kind: "del", oldLine: oldCursor, newLine: null, text });
      oldCursor += 1;
      deletions += 1;
    }
    for (const text of newLines) {
      lines.push({ kind: "add", oldLine: null, newLine: newCursor, text });
      newCursor += 1;
      additions += 1;
    }
  }

  applyIntralineHighlights(lines);
  const raw = lines
    .map((l) => (l.kind === "add" ? `+${l.text}` : l.kind === "del" ? `-${l.text}` : l.text))
    .join("\n");
  return {
    path,
    status: "M",
    additions,
    deletions,
    lines,
    raw,
  };
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    if (typeof obj[key] === "string") return obj[key] as string;
  }
  return undefined;
}

export function extractToolCallDiffs(
  toolName: string,
  args: Record<string, unknown>,
  result?: unknown
): ParsedDiffFile[] {
  const n = (toolName || "").toLowerCase();

  if (n === "filechange" && isObject(result) && Array.isArray(result.changes)) {
    return extractFileChanges(result.changes);
  }

  if (n === "apply_patch" || n === "patch_file") {
    const patch = pickString(args, ["patch", "input", "diff", "command"]);
    if (patch && patch.trim()) return splitApplyPatch(patch);
    return [];
  }

  const filePath = pickString(args, ["path", "file_path", "Path", "filename"]) || "(unknown)";

  if (n === "edit_file" || n === "replace_file" || n === "str_replace_editor") {
    const pairs: Array<{ oldText: string; newText: string }> = [];
    if (Array.isArray(args.edits)) {
      for (const item of args.edits) {
        if (!isObject(item)) continue;
        const oldText = pickString(item, ["Target", "old_string", "old_text", "old"]);
        const newText = pickString(item, ["Replacement", "new_string", "new_text", "new"]);
        if (oldText !== undefined && newText !== undefined) {
          pairs.push({ oldText, newText });
        }
      }
    }
    if (pairs.length === 0) {
      const oldText = pickString(args, ["old_string", "old_text", "Target", "old_str"]);
      const newText = pickString(args, ["new_string", "new_text", "Replacement", "new_str"]);
      if (oldText !== undefined && newText !== undefined) {
        pairs.push({ oldText, newText });
      }
    }
    if (pairs.length > 0) return [buildEditPairDiff(filePath, pairs)];
    return [];
  }

  if (n === "write_file" || n === "create_file") {
    const content = pickString(args, ["content", "Content", "text"]);
    if (content !== undefined) {
      return [parseDiffText(content, filePath, "A")];
    }
    return [];
  }

  return [];
}

export function summarizeDiffFiles(files: ParsedDiffFile[]): DiffStatSummary {
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += file.additions;
    deletions += file.deletions;
  }
  return { filesChanged: files.length, additions, deletions };
}

export function diffstatBlocks(
  additions: number,
  deletions: number,
  totalBlocks = 5
): DiffStatBlockKind[] {
  const safeAdd = Math.max(0, Math.floor(additions));
  const safeDel = Math.max(0, Math.floor(deletions));
  const total = safeAdd + safeDel;
  if (total === 0 || totalBlocks <= 0) {
    return Array.from({ length: Math.max(0, totalBlocks) }, () => "neutral");
  }
  let addBlocks = Math.round((safeAdd / total) * totalBlocks);
  let delBlocks = Math.round((safeDel / total) * totalBlocks);
  if (safeAdd > 0 && addBlocks === 0) addBlocks = 1;
  if (safeDel > 0 && delBlocks === 0) delBlocks = 1;
  while (addBlocks + delBlocks > totalBlocks) {
    if (addBlocks >= delBlocks && addBlocks > 1) addBlocks -= 1;
    else if (delBlocks > 1) delBlocks -= 1;
    else break;
  }
  const blocks: DiffStatBlockKind[] = [];
  for (let i = 0; i < addBlocks; i += 1) blocks.push("add");
  for (let i = 0; i < delBlocks; i += 1) blocks.push("del");
  while (blocks.length < totalBlocks) blocks.push("neutral");
  return blocks;
}

export function splitDisplayPath(path: string): { dir: string; name: string } {
  const cleaned = (path || "").replace(/\\/g, "/");
  const idx = cleaned.lastIndexOf("/");
  if (idx === -1) return { dir: "", name: cleaned };
  return { dir: cleaned.slice(0, idx + 1), name: cleaned.slice(idx + 1) };
}
