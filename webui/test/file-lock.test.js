import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { joinThreadScope, withFileLock } from "../src/lib/server/file-lock.js";

test("serializes concurrent read-modify-writes of one metadata file", async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), "jw-file-lock-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const target = join(dir, "input_manifest.json");

  // Two sessions append rows to the same shared-run manifest. Without the
  // lock, their awaits interleave and each read-modify-write drops the
  // other's rows.
  const appendRows = async (worker) => {
    for (let index = 0; index < 15; index += 1) {
      await withFileLock(target, async () => {
        let rows = [];
        try {
          rows = JSON.parse(await fs.readFile(target, "utf-8")).rows ?? [];
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        const temp = `${target}.${worker}.${index}.tmp`;
        await fs.writeFile(temp, JSON.stringify({ rows: [...rows, `${worker}-${index}`] }));
        await fs.rename(temp, target);
      });
    }
  };
  await Promise.all([appendRows("alpha"), appendRows("beta")]);

  const rows = JSON.parse(await fs.readFile(target, "utf-8")).rows;
  assert.equal(rows.length, 30);
  assert.equal(new Set(rows).size, 30);
  await assert.rejects(fs.access(join(dir, "input_manifest.json.lock")));
});

test("takes over a stale lock instead of waiting out the deadline", async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), "jw-file-lock-stale-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const target = join(dir, "task.json");
  const lockPath = join(dir, "task.json.lock");
  await fs.writeFile(target, "{}");
  await fs.writeFile(lockPath, "crashed holder");
  const stale = new Date(Date.now() - 60_000);
  await fs.utimes(lockPath, stale, stale);

  await withFileLock(target, async () => {
    await fs.writeFile(target, JSON.stringify({ joined: true }));
  });

  assert.deepEqual(JSON.parse(await fs.readFile(target, "utf-8")), { joined: true });
  await assert.rejects(fs.access(lockPath));
});

test("joinThreadScope keeps the participant list sorted and the record untouched", () => {
  const record = { thread_id: "thread-a", thread_ids: ["thread-a", "thread-c"] };
  const joined = joinThreadScope(record, "thread-b");

  assert.deepEqual(joined.thread_ids, ["thread-a", "thread-b", "thread-c"]);
  assert.deepEqual(joinThreadScope(joined, "thread-b").thread_ids, [
    "thread-a",
    "thread-b",
    "thread-c",
  ]);
  assert.deepEqual(joinThreadScope({ thread_id: "thread-a" }, "thread-b").thread_ids, [
    "thread-b",
  ]);
  assert.deepEqual(record.thread_ids, ["thread-a", "thread-c"], "input is never mutated");
  assert.equal(joinThreadScope(record, "thread-a").thread_id, "thread-a");
});
