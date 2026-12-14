import { promises as fs } from "node:fs";
import { join, resolve, sep } from "node:path";
import { backendLoopbackUrl } from "./backendLoopback";
import {
  getWorkspaceBinding,
  isHiddenEntry,
  requireWorkspaceBinding,
  safeResolve,
  type WorkspaceBinding,
} from "./workspace";

const FILE_ROOTS = new Set([
  "inputs",
  "work",
  "deliverables",
  "outputs",
  "artifacts",
  "reports",
  "results",
]);
const INTERNAL = new Set([
  "task.json",
  "context_snapshot.json",
  "input_manifest.json",
  "worker_result.json",
  "state.json",
  "request.json",
  "record.json",
  "entry_result.json",
  "receipts",
  "attempts",
  "stage_artifacts",
  "research_review",
  "logs",
  "runtime",
  "sessions.db",
  "failure.json",
  "registered_request.json",
  "native_execution_receipt.json",
  "research_quality",
  "checkpoints",
  "traces",
]);

function projectPathAllowed(path: string, directory: boolean) {
  if (!path) return directory;
  const parts = path.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part.includes("\\") ||
        isHiddenEntry(part) ||
        INTERNAL.has(part.toLowerCase()) ||
        /(?:\.log(?:\.\d+)?|(?:^|[_-])(?:state|checkpoint|events|trace|logs?)\.jsonl?)$/i.test(
          part
        ) ||
        /^codex-native-data-preflight-/i.test(part)
    )
  )
    return false;
  if (directory || parts.length > 1) return FILE_ROOTS.has(parts[0]);
  return /\.(?:md|markdown|txt|pdf|docx?|xlsx?|csv|tsv|png|jpe?g|gif|webp|svg|py|ipynb|tex|bib|zip|html|parquet|fits|npy|npz)$/i.test(
    path
  );
}

export async function resolveProjectPath(root: string, path: string, directory: boolean) {
  if (!projectPathAllowed(path, directory)) throw new Error("无法访问该项目文件。");
  const target = await safeResolve(root, path);
  if (target !== resolve(root, path)) throw new Error("项目文件不支持符号链接。");
  return target;
}

type Source = { binding: WorkspaceBinding; title: string };

export async function projectSources(threadId: string | null) {
  const current = await requireWorkspaceBinding(threadId);
  if (current.legacy || current.workspace !== join(current.project_root, "runs", current.run_id)) {
    throw new Error("此会话没有可核验的项目归属。");
  }
  const sources = new Map<string, Source>();
  sources.set(current.workspace, { binding: current, title: "" });
  const prefix = join(current.project_root, "runs") + sep;
  const pageSize = 100;
  const signal = AbortSignal.timeout(3000);
  let incomplete = false;
  let verified = false;
  try {
    for (let offset = 0; ; offset += pageSize) {
      const url = backendLoopbackUrl(`/api/codex/threads/list?limit=${pageSize}&offset=${offset}`);
      if (!url) throw new Error();
      const res = await fetch(url, { cache: "no-store", signal });
      if (!res.ok) throw new Error();
      const { threads } = await res.json();
      if (!Array.isArray(threads)) throw new Error();
      for (const row of threads) {
        if (
          row?.kind !== "chat" ||
          typeof row.id !== "string" ||
          typeof row.cwd !== "string" ||
          !row.cwd.startsWith(prefix)
        )
          continue;
        if (row.id === current.thread_id && row.cwd === current.workspace) {
          verified = true;
          sources.get(current.workspace)!.title = row.title;
        }
        if (sources.has(row.cwd)) continue;
        const binding = await getWorkspaceBinding(row.id, current.base_workspace).catch(() => null);
        if (
          !binding ||
          binding.legacy ||
          binding.project_id !== current.project_id ||
          binding.workspace !== row.cwd ||
          binding.project_root !== current.project_root
        )
          continue;
        if ((await fs.realpath(binding.workspace).catch(() => null)) !== binding.workspace)
          continue;
        sources.set(binding.workspace, { binding, title: row.title });
      }
      if (threads.length < pageSize) break;
    }
  } catch {
    incomplete = true;
  }
  const roots = (verified ? [...sources.values()] : [sources.get(current.workspace)!]).sort(
    (a, b) =>
      a.binding.workspace_mode.localeCompare(b.binding.workspace_mode) ||
      a.binding.run_id.localeCompare(b.binding.run_id)
  );
  return { current, roots, incomplete: incomplete || !verified };
}

export async function projectFileTarget(threadId: string | null, run: string, path: string) {
  const { roots } = await projectSources(threadId);
  const source = roots.find(({ binding }) => binding.run_id === run);
  if (!source) throw new Error("未找到此项目的文件来源。");
  return resolveProjectPath(source.binding.workspace, path, false);
}
