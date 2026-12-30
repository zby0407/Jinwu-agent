import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BINDINGS_DIRECTORY,
  PROJECT_ID_RE,
  ProjectStoreError,
  createProject,
  deleteProject,
  deriveProjectId,
  listProjects,
  updateProject,
} from "../src/lib/server/projects-store.js";

test("deriveProjectId handles ASCII, mixed, and Chinese names safely", () => {
  assert.equal(deriveProjectId("marketing"), "marketing");
  assert.equal(deriveProjectId("  Solar Flare 2026! "), "Solar-Flare-2026");

  const zhId = deriveProjectId("太阳耀斑预报实验");
  assert.match(zhId, /^project-[0-9a-f]{8}$/);
  assert.equal(zhId, deriveProjectId("太阳耀斑预报实验"));
  assert.equal(PROJECT_ID_RE.test(zhId), true);

  const mixedId = deriveProjectId("AR13842 耀斑分析");
  assert.match(mixedId, /^AR13842-[0-9a-f]{8}$/);
  assert.equal(PROJECT_ID_RE.test(mixedId), true);

  const punctId = deriveProjectId("...");
  assert.match(punctId, /^project-[0-9a-f]{8}$/);
});

test("listProjects sorts default first, reads metadata, counts runs, and skips symlinks", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-proj-list-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  assert.deepEqual(await listProjects(base), []);

  await createProject(base, { name: "Beta Lab", id: "beta-lab", description: "Second" });
  await createProject(base, { name: "默认工作区", id: "default" });
  await fs.mkdir(join(base, "projects", "beta-lab", "runs", "run_one"), { recursive: true });
  await fs.mkdir(join(base, "projects", "beta-lab", "runs", "run_two"), { recursive: true });
  await fs.mkdir(join(base, "projects", "beta-lab", "runs", "scratch"), { recursive: true });

  // Legacy folder without project.json
  await fs.mkdir(join(base, "projects", "alpha-legacy"), { recursive: true });
  // Hidden folder must be ignored
  await fs.mkdir(join(base, "projects", ".internal"), { recursive: true });

  // Symlinked folder must be ignored
  const outsideDir = join(base, "outside-target");
  await fs.mkdir(outsideDir, { recursive: true });
  await fs.symlink(outsideDir, join(base, "projects", "linked-project"));

  const rows = await listProjects(base);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, "default");
  assert.equal(rows[0].isDefault, true);
  assert.equal(rows[0].name, "默认工作区");

  const ids = rows.map((r) => r.id);
  assert.deepEqual(ids, ["default", "alpha-legacy", "beta-lab"]);
  const beta = rows.find((r) => r.id === "beta-lab");
  assert.equal(beta?.runs, 2);
  assert.equal(beta?.description, "Second");
  const legacy = rows.find((r) => r.id === "alpha-legacy");
  assert.equal(legacy?.name, "alpha-legacy");
  assert.equal(legacy?.description, "");
});

test("createProject validates inputs, creates project.json, and rejects duplicates", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-proj-create-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  const cnProject = await createProject(base, {
    name: "太阳耀斑研究",
    description: "活动区连续监测与预报",
  });
  assert.match(cnProject.id, /^project-[0-9a-f]{8}$/);
  assert.equal(cnProject.name, "太阳耀斑研究");
  assert.equal(cnProject.description, "活动区连续监测与预报");
  assert.equal(cnProject.isDefault, false);

  const meta = JSON.parse(
    await fs.readFile(join(base, "projects", cnProject.id, "project.json"), "utf8")
  );
  assert.equal(meta.display_name, "太阳耀斑研究");
  assert.equal(meta.description, "活动区连续监测与预报");
  assert.equal(meta.project_id, cnProject.id);

  const runsStat = await fs.stat(join(base, "projects", cnProject.id, "runs"));
  assert.equal(runsStat.isDirectory(), true);

  // Duplicate display name -> 409
  await assert.rejects(
    createProject(base, { name: "太阳耀斑研究" }),
    (err) => err instanceof ProjectStoreError && err.status === 409
  );

  // Case-insensitive duplicate display name -> 409
  await createProject(base, { name: "Marketing" });
  await assert.rejects(
    createProject(base, { name: "marketing" }),
    (err) => err instanceof ProjectStoreError && err.status === 409
  );

  // Duplicate id -> 409
  await assert.rejects(
    createProject(base, { name: "Different Name", id: "Marketing" }),
    (err) => err instanceof ProjectStoreError && err.status === 409
  );

  // Invalid inputs -> 400
  await assert.rejects(
    createProject(base, { name: "   " }),
    (err) => err instanceof ProjectStoreError && err.status === 400
  );
  await assert.rejects(
    createProject(base, { name: "bad\nname" }),
    (err) => err instanceof ProjectStoreError && err.status === 400
  );
  await assert.rejects(
    createProject(base, { name: "ok", id: "../escape" }),
    (err) => err instanceof ProjectStoreError && err.status === 400
  );
});

test("updateProject updates metadata, preserves extra fields, and checks conflicts", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-proj-update-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  const first = await createProject(base, { name: "Project One", id: "proj-1" });
  await createProject(base, { name: "Project Two", id: "proj-2" });

  // Inject an extra field into project.json to verify preservation
  const metaPath = join(base, "projects", first.id, "project.json");
  const raw = JSON.parse(await fs.readFile(metaPath, "utf8"));
  raw.custom_flag = "keep-me";
  await fs.writeFile(metaPath, JSON.stringify(raw, null, 2));

  const updated = await updateProject(base, first.id, {
    name: "Renamed Project",
    description: "Updated scope",
  });
  assert.equal(updated.name, "Renamed Project");
  assert.equal(updated.description, "Updated scope");

  const afterMeta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  assert.equal(afterMeta.custom_flag, "keep-me");
  assert.equal(afterMeta.created_at, first.createdAt);

  // Updating own description without renaming does not conflict with itself
  const updatedDesc = await updateProject(base, first.id, {
    name: "Renamed Project",
    description: "Second revision",
  });
  assert.equal(updatedDesc.description, "Second revision");

  // Renaming to another project's display name -> 409
  await assert.rejects(
    updateProject(base, first.id, { name: "project two" }),
    (err) => err instanceof ProjectStoreError && err.status === 409
  );

  // Missing project -> 404
  await assert.rejects(
    updateProject(base, "nonexistent", { name: "X" }),
    (err) => err instanceof ProjectStoreError && err.status === 404
  );
});

test("deleteProject protects default, rejects symlinks, and cleans project bindings", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-proj-del-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  await createProject(base, { name: "Default", id: "default" });
  const target = await createProject(base, { name: "Temp Research", id: "temp-res" });
  const keep = await createProject(base, { name: "Keep Research", id: "keep-res" });

  // Default cannot be deleted
  await assert.rejects(
    deleteProject(base, "default"),
    (err) => err instanceof ProjectStoreError && err.status === 400
  );

  // Missing -> 404
  await assert.rejects(
    deleteProject(base, "missing-proj"),
    (err) => err instanceof ProjectStoreError && err.status === 404
  );

  // Symlinked project directory must be rejected and target left untouched
  const outside = join(base, "outside-secret");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(join(outside, "keep.txt"), "safe");
  await fs.symlink(outside, join(base, "projects", "sym-proj"));
  await assert.rejects(
    deleteProject(base, "sym-proj"),
    (err) => err instanceof ProjectStoreError && err.status === 400
  );
  assert.equal(await fs.readFile(join(outside, "keep.txt"), "utf8"), "safe");

  // Populate workspace bindings for both projects
  const bindingsDir = join(base, BINDINGS_DIRECTORY);
  await fs.mkdir(bindingsDir, { recursive: true });
  await fs.writeFile(
    join(bindingsDir, "b1.json"),
    JSON.stringify({ thread_id: "thread-del-1", project_id: target.id })
  );
  await fs.writeFile(
    join(bindingsDir, "b2.json"),
    JSON.stringify({ thread_id: "thread-del-2", project_id: target.id })
  );
  await fs.writeFile(
    join(bindingsDir, "b3.json"),
    JSON.stringify({ thread_id: "thread-keep-1", project_id: keep.id })
  );

  const result = await deleteProject(base, target.id);
  assert.equal(result.deleted, true);
  assert.equal(result.id, target.id);
  assert.equal(result.removedBindings, 2);
  assert.deepEqual(result.threadIds.sort(), ["thread-del-1", "thread-del-2"]);

  // Target folder removed; keep folder & keep binding intact
  await assert.rejects(fs.stat(join(base, "projects", target.id)));
  await fs.stat(join(base, "projects", keep.id));
  const remainingBindings = await fs.readdir(bindingsDir);
  assert.deepEqual(remainingBindings, ["b3.json"]);
});

test("project cognitive workbench fields persist cleanly and degrade smoothly on legacy projects", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "jw-proj-cog-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  // Legacy project.json without new fields degrades smoothly
  const legacyDir = join(base, "projects", "legacy-solar");
  await fs.mkdir(legacyDir, { recursive: true });
  await fs.writeFile(
    join(legacyDir, "project.json"),
    JSON.stringify({
      schema_version: 2,
      project_id: "legacy-solar",
      display_name: "历史耀斑课题",
      description: "旧版本结构",
      created_at: "2025-12-01T00:00:00Z",
    })
  );

  const initialRows = await listProjects(base);
  assert.equal(initialRows.length, 1);
  assert.equal(initialRows[0].hasInstructions, false);
  assert.equal(initialRows[0].pinnedCount, 0);
  assert.equal(initialRows[0].contextBudgetTokens, 8000);

  // Update instructions, pinned_ground_truth, and context_budget_tokens
  const updated = await updateProject(base, "legacy-solar", {
    instructions: "## pinned\n严格按活动区切分。",
    context_budget_tokens: 12000,
    pinned_ground_truth: [
      {
        id: "r1",
        kind: "anchor_paper",
        mode: "pinned",
        ref_code: "R1",
        title: "Bobra & Couvidat (2015)",
        summary: "SHARP baseline",
      },
      {
        id: "r2",
        kind: "note",
        mode: "on_demand",
        title: "On-demand appendix",
      },
    ],
  });
  assert.equal(updated.hasInstructions, true);
  assert.equal(updated.pinnedCount, 1);
  assert.equal(updated.contextBudgetTokens, 12000);

  // Renaming later must preserve instructions & pinned_ground_truth
  const renamed = await updateProject(base, "legacy-solar", {
    name: "耀斑预报工作台",
  });
  assert.equal(renamed.name, "耀斑预报工作台");
  assert.equal(renamed.hasInstructions, true);
  assert.equal(renamed.pinnedCount, 1);
  assert.equal(renamed.contextBudgetTokens, 12000);

  const raw = JSON.parse(await fs.readFile(join(legacyDir, "project.json"), "utf8"));
  assert.equal(raw.instructions, "## pinned\n严格按活动区切分。");
  assert.equal(raw.pinned_ground_truth.length, 2);
  assert.equal(raw.context_budget_tokens, 12000);
});

test("concurrent updateProject calls serialize via project.json.lock without losing fields", async (t) => {
  const base = await fs.mkdtemp(join(tmpdir(), "jw-projects-lock-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));

  await createProject(base, { name: "并发锁测试课题" });
  const projects = await listProjects(base);
  const projectId = projects[0].id;

  await Promise.all([
    updateProject(base, projectId, { instructions: "## pinned\n第一条约束" }),
    updateProject(base, projectId, { description: "高并发元数据更新验证" }),
    updateProject(base, projectId, { context_budget_tokens: 16000 }),
  ]);

  const raw = JSON.parse(
    await fs.readFile(join(base, "projects", projectId, "project.json"), "utf8")
  );
  assert.equal(raw.instructions, "## pinned\n第一条约束");
  assert.equal(raw.description, "高并发元数据更新验证");
  assert.equal(raw.context_budget_tokens, 16000);

  // Lock file must be released after completion.
  await assert.rejects(
    () => fs.stat(join(base, "projects", projectId, "project.json.lock")),
    { code: "ENOENT" }
  );
});
