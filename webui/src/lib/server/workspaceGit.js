import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 2500;
const MAX_BUFFER = 1024 * 1024;

async function git(workspaceDir, args) {
  return execFileAsync("git", ["-C", workspaceDir, ...args], {
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: MAX_BUFFER,
    encoding: "utf8",
  });
}

export function parseGitStatusPorcelain(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
  let branch = "";
  if (lines[0]?.startsWith("## ")) {
    branch = lines[0]
      .slice(3)
      .replace(/^No commits yet on\s+/i, "")
      .split("...")[0]
      .split(" [")[0]
      .trim();
  }
  const changedFiles = lines
    .slice(1)
    .filter((line) => !line.startsWith("!!")).length;
  return { branch, changedFiles, clean: changedFiles === 0 };
}

export function parseGitLog(text) {
  return String(text || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash = "", relativeTime = "", ...subject] = line.split("\t");
      return { hash, relativeTime, subject: subject.join("\t") };
    })
    .filter((commit) => commit.hash);
}

/** Read a compact, non-mutating git status for one validated task workspace. */
export async function readWorkspaceGitStatus(workspaceDir) {
  try {
    const inside = await git(workspaceDir, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.stdout.trim() !== "true") {
      return { enabled: false, reason: "not-a-git-worktree" };
    }
    const status = await git(workspaceDir, [
      "status",
      "--porcelain=v1",
      "--branch",
    ]);
    const parsed = parseGitStatusPorcelain(status.stdout);
    let commits = [];
    try {
      const log = await git(workspaceDir, [
        "log",
        "-5",
        "--pretty=format:%h%x09%cr%x09%s",
      ]);
      commits = parseGitLog(log.stdout);
    } catch {
      commits = [];
    }
    return {
      enabled: true,
      ...parsed,
      commits,
      lastCommit: commits[0] || null,
    };
  } catch (error) {
    return {
      enabled: false,
      reason:
        error && error.code === "ENOENT" ? "git-not-found" : "git-unavailable",
    };
  }
}
