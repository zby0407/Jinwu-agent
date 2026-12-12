// Cross-process advisory lock for shared-run metadata files.
//
// Project-shared runs are rewritten by this Next server (bind joins, uploads)
// and by the Python backend (bind refreshes) concurrently. Both sides use
// the same protocol: an exclusive `<file>.lock` marker created with O_EXCL,
// taken over when the holder looks stale, and abandoned after a deadline so
// a stuck lock cannot fail the request. Atomic replacement by the writers
// keeps the target file valid even when a lock is abandoned.

import { promises as fs } from "node:fs";
import { basename, dirname, join } from "node:path";

const STALE_LOCK_MS = 10_000;
const LOCK_DEADLINE_MS = 15_000;
const LOCK_POLL_MS = 50;

function lockPathFor(path) {
  return join(dirname(path), `${basename(path)}.lock`);
}

async function tryAcquire(lockPath) {
  try {
    const handle = await fs.open(lockPath, "wx");
    try {
      await handle.write(`${process.pid} ${new Date().toISOString()}\n`);
    } finally {
      await handle.close();
    }
    return true;
  } catch (error) {
    if ((error && error.code) === "EEXIST") return false;
    throw error;
  }
}

/** Run `fn` while holding the metadata lock for `path`. */
export async function withFileLock(path, fn) {
  const lockPath = lockPathFor(path);
  const deadline = Date.now() + LOCK_DEADLINE_MS;
  let held = false;
  for (;;) {
    if (await tryAcquire(lockPath)) {
      held = true;
      break;
    }
    let stale = false;
    try {
      const stat = await fs.stat(lockPath);
      stale = Date.now() - stat.mtimeMs > STALE_LOCK_MS;
    } catch {
      stale = true;
    }
    if (stale) {
      await fs.rm(lockPath, { force: true });
      continue;
    }
    if (Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_MS));
  }
  try {
    return await fn();
  } finally {
    if (held) {
      await fs.rm(lockPath, { force: true }).catch(() => {});
    }
  }
}

/** Add `threadId` to a shared-run record's participant list if missing.
 * Returns a copy of the record with a sorted `thread_ids` array. */
export function joinThreadScope(record, threadId) {
  const raw = Array.isArray(record.thread_ids) ? record.thread_ids : [];
  const members = new Set(raw.filter((item) => typeof item === "string"));
  members.add(threadId);
  return { ...record, thread_ids: [...members].sort() };
}
