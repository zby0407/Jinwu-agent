// Comprehensive unit tests for Jinwu's 3-layer WebUI memory server & graph lib.
// Runs directly under `node --experimental-strip-types --test test/memory.test.js`
// with zero external npm dependencies and full tmpdir isolation via JW_MEMORIES_DIR.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const SRC_ROOT = new URL("../src/", import.meta.url);

// Resolve `@/...` path aliases and extensionless `.ts`/`.js` imports for Node's
// native `--experimental-strip-types` runner.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = new URL(specifier.slice(2), SRC_ROOT);
      const candidates = [
        target.href,
        `${target.href}.ts`,
        `${target.href}.js`,
        `${target.href}/index.ts`,
      ];
      for (const candidate of candidates) {
        if (existsSync(new URL(candidate))) {
          return nextResolve(candidate, context);
        }
      }
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".") || !context.parentURL) throw error;
      const url = new URL(specifier, context.parentURL);
      const candidates = url.pathname.endsWith(".js")
        ? [`${url.href.slice(0, -3)}.ts`]
        : [`${url.href}.ts`, `${url.href}/index.ts`];
      for (const candidate of candidates) {
        if (existsSync(new URL(candidate))) {
          return nextResolve(candidate, context);
        }
      }
      throw error;
    }
  },
});

const memoryMod = await import(
  new URL("../src/lib/server/memory.ts", import.meta.url).href
);
const graphMod = await import(
  new URL("../src/lib/observationGraph.ts", import.meta.url).href
);
const botMemoryMod = await import(
  new URL("../src/lib/botMemory.ts", import.meta.url).href
);

const {
  MemoryNotFoundError,
  MemoryPathError,
  deleteMemory,
  extractFrontmatter,
  hashJinwuProjectRoot,
  isEmptyProjectProfileTemplate,
  listExecutions,
  listMemory,
  listMemoryHistory,
  listObservations,
  mutateObservation,
  parseYamlFrontmatter,
  readMemory,
  safeResolveForWrite,
  serializeYamlFrontmatter,
  writeMemory,
} = memoryMod;

const {
  initPositions,
  nodeColor,
  obsCompositeKey,
  tickSimulation,
} = graphMod;

async function withTempMemoryDir(fn) {
  const base = await mkdtemp(join(tmpdir(), "jw-memory-test-"));
  const memDir = join(base, "memories");
  const prevMemoriesDir = process.env.JW_MEMORIES_DIR;
  const prevDataDir = process.env.JW_DATA_DIR;
  process.env.JW_MEMORIES_DIR = memDir;
  process.env.JW_DATA_DIR = base;
  try {
    await fn({ base, memDir });
  } finally {
    if (prevMemoriesDir === undefined) delete process.env.JW_MEMORIES_DIR;
    else process.env.JW_MEMORIES_DIR = prevMemoriesDir;
    if (prevDataDir === undefined) delete process.env.JW_DATA_DIR;
    else process.env.JW_DATA_DIR = prevDataDir;
    await rm(base, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// 1. P0 Security: Symlink-escape rejection (BUG-07)
// ---------------------------------------------------------------------------

test("safeResolveForWrite and writeMemory reject symlinked parent escapes (BUG-07)", async () => {
  await withTempMemoryDir(async ({ base, memDir }) => {
    const outsideDir = join(base, "outside-secret");
    await mkdir(outsideDir, { recursive: true });
    await mkdir(memDir, { recursive: true });

    // Symlink inside memories/ pointing outside memories/
    const escapeLink = join(memDir, "escape_dir");
    await symlink(outsideDir, escapeLink);

    const realMem = await realpath(memDir);

    // Direct child under symlinked directory
    await assert.rejects(
      () => safeResolveForWrite(realMem, "escape_dir/pwned.md"),
      (err) => err instanceof MemoryPathError && err.code === "OUTSIDE_ROOT"
    );

    // Nested non-existent subdirectory under symlinked ancestor (the exact BUG-07 climb path!)
    await assert.rejects(
      () => writeMemory("escape_dir/nested/deep/pwned.md", "# hacked"),
      (err) => err instanceof MemoryPathError && err.code === "OUTSIDE_ROOT"
    );
    assert.equal(existsSync(join(outsideDir, "nested", "deep", "pwned.md")), false);

    // Direct symlink target file pointing outside root
    const outsideFile = join(outsideDir, "target.md");
    await writeFile(outsideFile, "original", "utf-8");
    await symlink(outsideFile, join(memDir, "direct_link.md"));
    await assert.rejects(
      () => writeMemory("direct_link.md", "overwritten"),
      (err) => err instanceof MemoryPathError && err.code === "OUTSIDE_ROOT"
    );
    assert.equal(await readFile(outsideFile, "utf-8"), "original");

    // Symlink pointing to a hidden directory inside memories/
    const hiddenDir = join(memDir, ".secret");
    await mkdir(hiddenDir, { recursive: true });
    await symlink(hiddenDir, join(memDir, "hidden_link"));
    await assert.rejects(
      () => writeMemory("hidden_link/leak.md", "nope"),
      (err) => err instanceof MemoryPathError && err.code === "HIDDEN_PATH"
    );

    // Path traversal & dotfile rejection
    await assert.rejects(
      () => writeMemory("../outside-secret/escape.md", "nope"),
      (err) => err instanceof MemoryPathError && err.code === "OUTSIDE_ROOT"
    );
    await assert.rejects(
      () => writeMemory(".index.sqlite3", "nope"),
      (err) => err instanceof MemoryPathError
    );

    // Legitimate nested write succeeds cleanly
    const saved = await writeMemory(
      "profile/bots/jinwu/BOT_MEMORY.md",
      "# Bot memory\n\n- Remember user preference\n"
    );
    assert.equal(saved.path, "profile/bots/jinwu/BOT_MEMORY.md");
    const loaded = await readMemory("profile/bots/jinwu/BOT_MEMORY.md");
    assert.match(loaded.content, /Remember user preference/);

    // Missing file raises MemoryNotFoundError (404)
    await assert.rejects(
      () => readMemory("profile/does-not-exist.md"),
      (err) => err instanceof MemoryNotFoundError && err.status === 404
    );

    await deleteMemory("profile/bots/jinwu/BOT_MEMORY.md");
    await assert.rejects(
      () => readMemory("profile/bots/jinwu/BOT_MEMORY.md"),
      (err) => err instanceof MemoryNotFoundError
    );
  });
});

// ---------------------------------------------------------------------------
// 2. P1 Listing: profile/** never dropped even when >2000 other files exist
// ---------------------------------------------------------------------------

test("listMemory always includes profile/** even with >2000 files in executions/ and observations/", async () => {
  await withTempMemoryDir(async ({ memDir }) => {
    await mkdir(join(memDir, "profile", "bots", "jinwu"), { recursive: true });
    await mkdir(join(memDir, "profile", "projects", "P-1111222233334444"), {
      recursive: true,
    });
    await mkdir(join(memDir, "executions", "sess-bulk"), { recursive: true });

    await writeFile(join(memDir, "profile", "SOUL.md"), "# Soul\n", "utf-8");
    await writeFile(
      join(memDir, "profile", "USER_PROFILE.md"),
      "# User\n\n- Prefers concise answers\n",
      "utf-8"
    );
    await writeFile(
      join(memDir, "profile", "RESEARCH_TASTE.md"),
      "# Taste\n\n- Strict anti-leakage\n",
      "utf-8"
    );
    await writeFile(
      join(memDir, "profile", "bots", "jinwu", "BOT_MEMORY.md"),
      "# Bot\n\n- Keep swarm branches isolated\n",
      "utf-8"
    );
    await writeFile(
      join(
        memDir,
        "profile",
        "projects",
        "P-1111222233334444",
        "PROJECT_PROFILE.md"
      ),
      "# Project\n\n- Run pytest with -q\n",
      "utf-8"
    );

    // Create 2,050 execution files that alphabetically precede `profile/`!
    const batch = [];
    for (let i = 0; i < 2050; i += 1) {
      const name = `exec-${String(i).padStart(4, "0")}.md`;
      batch.push(
        writeFile(join(memDir, "executions", "sess-bulk", name), "x", "utf-8")
      );
      if (batch.length === 100) {
        await Promise.all(batch.splice(0, batch.length));
      }
    }
    if (batch.length > 0) await Promise.all(batch);

    const listing = await listMemory();
    assert.equal(listing.exists, true);
    assert.equal(listing.truncated, true);

    const paths = new Set(listing.entries.map((e) => e.path));
    assert.equal(paths.has("profile/SOUL.md"), true);
    assert.equal(paths.has("profile/USER_PROFILE.md"), true);
    assert.equal(paths.has("profile/RESEARCH_TASTE.md"), true);
    assert.equal(paths.has("profile/bots/jinwu/BOT_MEMORY.md"), true);
    assert.equal(
      paths.has("profile/projects/P-1111222233334444/PROJECT_PROFILE.md"),
      true
    );
  });
});

// ---------------------------------------------------------------------------
// 3. P1 Multiline YAML Frontmatter Parser & Serializer
// ---------------------------------------------------------------------------

test("parseYamlFrontmatter handles multiline quoted, plain, literal, folded scalars and nested collections", () => {
  const sample = `---
id: O-0123456789abcdef
created_at: '2026-12-30T10:00:00Z'
summary: 'Single-quoted multiline summary wrapped by yaml.safe_dump
  with ''escaped'' quotes and CJK 中文内容'
double_note: "Line one with \\"quotes\\"
  and line two with \\n explicit newline"
plain_multiline: First part of an unquoted summary
  that wraps onto line two
  and line three
folded_block: >-
  Folded paragraph line one
  and line two.

  Second paragraph here.
literal_block: |-
  line A
  line B
memory_type: episodic
scope: project
project_id: P-aabbccddeeff0011
kind: hindsight_rule
confidence: 0.87
confirmation_count: 5
decay_k: 0.0005
pinned: true
injected_count: 14
hit_count: 6
empty_list: []
null_val: null
source:
  type: turn
  agent: solar-experiment
  session_id: sess-42
related_observations:
- id: O-aaaaaaaaaaaaaaaa
  relation: complements
  reason: 'Multiline reason describing
    why these two observations complement each other'
  linked_at: '2026-12-30T11:00:00Z'
- id: O-bbbbbbbbbbbbbbbb
  relation: supersedes
---

## Observation

Body content stays untouched.
`;

  const { yaml, body, hasFrontmatter } = extractFrontmatter(sample);
  assert.equal(hasFrontmatter, true);
  assert.match(body, /Body content stays untouched\./);

  const parsed = parseYamlFrontmatter(yaml);
  assert.equal(parsed.id, "O-0123456789abcdef");
  assert.equal(
    parsed.summary,
    "Single-quoted multiline summary wrapped by yaml.safe_dump with 'escaped' quotes and CJK 中文内容"
  );
  assert.equal(
    parsed.double_note,
    'Line one with "quotes" and line two with \n explicit newline'
  );
  assert.equal(
    parsed.plain_multiline,
    "First part of an unquoted summary that wraps onto line two and line three"
  );
  assert.equal(
    parsed.folded_block,
    "Folded paragraph line one and line two.\nSecond paragraph here."
  );
  assert.equal(parsed.literal_block, "line A\nline B");
  assert.equal(parsed.memory_type, "episodic");
  assert.equal(parsed.confidence, 0.87);
  assert.equal(parsed.confirmation_count, 5);
  assert.equal(parsed.decay_k, 0.0005);
  assert.equal(parsed.pinned, true);
  assert.equal(parsed.injected_count, 14);
  assert.equal(parsed.hit_count, 6);
  assert.deepEqual(parsed.empty_list, []);
  assert.equal(parsed.null_val, null);
  assert.deepEqual(parsed.source, {
    type: "turn",
    agent: "solar-experiment",
    session_id: "sess-42",
  });
  assert.equal(Array.isArray(parsed.related_observations), true);
  assert.equal(parsed.related_observations.length, 2);
  assert.equal(parsed.related_observations[0].id, "O-aaaaaaaaaaaaaaaa");
  assert.equal(
    parsed.related_observations[0].reason,
    "Multiline reason describing why these two observations complement each other"
  );
  assert.equal(parsed.related_observations[1].relation, "supersedes");

  // Roundtrip serialize -> parse
  const reserialized = serializeYamlFrontmatter(parsed);
  const reparsed = parseYamlFrontmatter(reserialized);
  assert.equal(reparsed.summary, parsed.summary);
  assert.equal(reparsed.pinned, true);
  assert.equal(reparsed.confidence, 0.87);
  assert.deepEqual(reparsed.source, parsed.source);
  assert.equal(reparsed.related_observations.length, 2);
  assert.equal(
    reparsed.related_observations[0].reason,
    parsed.related_observations[0].reason
  );
});

// ---------------------------------------------------------------------------
// 4. 3-Layer Observations, Composite Keying & DeepMem Metadata
// ---------------------------------------------------------------------------

test("project home only sees observations for the current workspace project", async () => {
  await withTempMemoryDir(async ({ base, memDir }) => {
    const root = join(base, "projects", "flare-lab");
    await mkdir(root, { recursive: true });
    const expected = hashJinwuProjectRoot(await realpath(root));
    for (const id of [expected, "P-aaaaaaaaaaaaaaaa"]) {
      const dir = join(memDir, "observations", "projects", id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "O-example.md"), "---\nscope: project\nsummary: example\n---\n");
    }
    const lookup = projectSlug => listObservations({ workspaceBase: base, scope: "project", projectSlug });
    const result = await lookup("flare-lab");
    assert.deepEqual(result.nodes.map(node => node.project_id), [expected]);
    assert.equal(result.projects.find(p => p.project_id === expected).slug, "flare-lab");
    assert.deepEqual((await lookup("missing")).nodes, []);
  });
});

test("listObservations supports bot/project/global layers, composite keying, DeepMem metadata, and scope isolation", async () => {
  await withTempMemoryDir(async ({ memDir }) => {
    await mkdir(join(memDir, "observations", "bots", "jinwu"), {
      recursive: true,
    });
    await mkdir(join(memDir, "observations", "projects", "P-aaaaaaaa11111111"), {
      recursive: true,
    });
    await mkdir(join(memDir, "observations", "projects", "P-bbbbbbbb22222222"), {
      recursive: true,
    });
    await mkdir(join(memDir, "observations", "global"), { recursive: true });

    // Same raw observation ID across bot, project A, and project B!
    await writeFile(
      join(memDir, "observations", "bots", "jinwu", "O-shared0000000001.md"),
      `---
id: O-shared0000000001
created_at: '2026-12-30T09:00:00Z'
summary: 'Bot hindsight rule: always check swarm convergence before summarizing'
memory_type: procedural
scope: bot
bot_id: jinwu
kind: hindsight_rule
pinned: true
confidence: 0.9
confirmation_count: 3
injected_count: 10
hit_count: 4
related_observations:
- id: O-global0000000001
  relation: complements
---

## Observation
Check swarm branch status first.
`,
      "utf-8"
    );

    await writeFile(
      join(
        memDir,
        "observations",
        "projects",
        "P-aaaaaaaa11111111",
        "O-shared0000000001.md"
      ),
      `---
id: O-shared0000000001
created_at: '2026-12-30T08:00:00Z'
summary: 'Project A observation'
memory_type: semantic
scope: project
project_id: P-aaaaaaaa11111111
related_observations:
- id: O-projonly00000002
  relation: complements
---

## Observation
Project A only.
`,
      "utf-8"
    );

    await writeFile(
      join(
        memDir,
        "observations",
        "projects",
        "P-bbbbbbbb22222222",
        "O-shared0000000001.md"
      ),
      `---
id: O-shared0000000001
created_at: '2026-12-30T08:30:00Z'
summary: 'Project B observation with identical hash ID'
memory_type: episodic
scope: project
project_id: P-bbbbbbbb22222222
---

## Observation
Project B only.
`,
      "utf-8"
    );

    // An observation ONLY in Project B; Project A's link to O-projonly00000002 must NOT cross-link!
    await writeFile(
      join(
        memDir,
        "observations",
        "projects",
        "P-bbbbbbbb22222222",
        "O-projonly00000002.md"
      ),
      `---
id: O-projonly00000002
created_at: '2026-12-30T08:35:00Z'
summary: 'Project B private observation'
memory_type: semantic
scope: project
project_id: P-bbbbbbbb22222222
---

## Observation
Private to Project B.
`,
      "utf-8"
    );

    await writeFile(
      join(memDir, "observations", "global", "O-global0000000001.md"),
      `---
id: O-global0000000001
created_at: '2026-12-29T12:00:00Z'
summary: 'Global episodic event'
memory_type: episodic
scope: global
confidence: 0.85
confirmation_count: 2
---

## Observation
Global event.
`,
      "utf-8"
    );

    await writeFile(
      join(memDir, "observations", "global", "O-old0000000000001.md"),
      `---
id: O-old0000000000001
created_at: '2026-12-01T12:00:00Z'
summary: 'Superseded global fact'
memory_type: semantic
scope: global
status: invalidated
invalid_at: '2026-12-29T12:00:00Z'
superseded_by: O-global0000000001
---

## Observation
Old fact.
`,
      "utf-8"
    );

    // Default listing hides invalidated observations
    const activeOnly = await listObservations();
    assert.equal(activeOnly.nodes.length, 5);
    assert.equal(activeOnly.stats.total, 6);
    assert.equal(activeOnly.stats.active, 5);
    assert.equal(activeOnly.stats.invalidated, 1);
    assert.equal(activeOnly.stats.pinned, 1);
    assert.equal(activeOnly.stats.hindsight_rules.active, 1);
    assert.equal(activeOnly.stats.by_scope.bot.active, 1);
    assert.equal(activeOnly.stats.by_scope.project.active, 3);
    assert.equal(activeOnly.stats.by_scope.global.active, 1);
    assert.equal(activeOnly.stats.by_scope.global.invalidated, 1);
    assert.equal(activeOnly.stats.by_type.episodic, 2);
    assert.equal(activeOnly.stats.by_type.procedural, 1);
    assert.equal(activeOnly.stats.by_type.semantic, 2);

    // Composite keys prevent collision across bot / project A / project B
    const keys = new Set(activeOnly.nodes.map((n) => n.key));
    assert.equal(
      keys.has(obsCompositeKey("bot", "jinwu", "O-shared0000000001")),
      true
    );
    assert.equal(
      keys.has(
        obsCompositeKey("project", "P-aaaaaaaa11111111", "O-shared0000000001")
      ),
      true
    );
    assert.equal(
      keys.has(
        obsCompositeKey("project", "P-bbbbbbbb22222222", "O-shared0000000001")
      ),
      true
    );

    // Bot -> Global edge exists, while Project A -> Project B cross-project edge is BLOCKED!
    assert.equal(activeOnly.edges.length, 1);
    assert.equal(
      activeOnly.edges[0].source,
      obsCompositeKey("bot", "jinwu", "O-shared0000000001")
    );
    assert.equal(
      activeOnly.edges[0].target,
      obsCompositeKey("global", "", "O-global0000000001")
    );

    const botNode = activeOnly.nodes.find((n) => n.scope === "bot");
    assert.equal(botNode.kind, "hindsight_rule");
    assert.equal(botNode.pinned, true);
    assert.equal(botNode.confidence, 0.9);
    assert.equal(botNode.confirmation_count, 3);
    assert.equal(botNode.injected_count, 10);
    assert.equal(botNode.hit_count, 4);

    // includeInvalidated: true surfaces invalidated node with superseded_by
    const withInvalid = await listObservations({ includeInvalidated: true });
    assert.equal(withInvalid.nodes.length, 6);
    const oldNode = withInvalid.nodes.find((n) => n.id === "O-old0000000000001");
    assert.equal(oldNode.status, "invalidated");
    assert.equal(oldNode.superseded_by, "O-global0000000001");

    // Scope & project filters
    const projAOnly = await listObservations({
      scope: "project",
      projectId: "P-aaaaaaaa11111111",
    });
    assert.equal(projAOnly.nodes.length, 1);
    assert.equal(projAOnly.nodes[0].summary, "Project A observation");

    // Graph physics & colors work cleanly with composite keys and all 3 memory types
    assert.notEqual(nodeColor("semantic"), nodeColor("episodic"));
    assert.notEqual(nodeColor("procedural"), nodeColor("episodic"));
    const initPos = initPositions(activeOnly.nodes, 800, 600);
    assert.equal(new Set(initPos.map((p) => p.id)).size, 5);
    const ticked = tickSimulation(initPos, activeOnly.edges, 800, 600);
    assert.equal(ticked.positions.length, 5);
  });
});

// ---------------------------------------------------------------------------
// 5. Jinwu Project Display-Name Mapping & Empty Template Detection
// ---------------------------------------------------------------------------

test("resolves Jinwu project display names via sha256(jinwu-project:<realpath>) and flags empty templates", async () => {
  await withTempMemoryDir(async ({ base, memDir }) => {
    const wsBase = join(base, "workspace");
    const flareRoot = join(wsBase, "projects", "flare-forecast");
    await mkdir(flareRoot, { recursive: true });
    await writeFile(
      join(flareRoot, "project.json"),
      JSON.stringify({
        schema_version: 2,
        project_id: "flare-forecast",
        display_name: "太阳耀斑预测",
        description: "M+ 耀斑预报实验",
        created_at: "2026-12-01T00:00:00Z",
      }),
      "utf-8"
    );

    const realFlareRoot = await realpath(flareRoot);
    const expectedHash =
      "P-" +
      createHash("sha256")
        .update(`jinwu-project:${realFlareRoot}`, "utf8")
        .digest("hex")
        .slice(0, 16);
    assert.equal(hashJinwuProjectRoot(realFlareRoot), expectedHash);

    // Create a stock untouched empty template project dir + a real legacy project dir
    const emptyPid = "P-0000000000000001";
    const realLegacyPid = "P-0000000000000002";
    await mkdir(join(memDir, "profile", "projects", emptyPid), {
      recursive: true,
    });
    await mkdir(join(memDir, "profile", "projects", realLegacyPid), {
      recursive: true,
    });
    const stockTemplate = `# Project profile

Notes about this workspace: conventions, commands, tests, and traps.

## Workspace conventions

## Commands that work

## Evaluation and testing

## Known traps
`;
    assert.equal(isEmptyProjectProfileTemplate(stockTemplate), true);
    assert.equal(
      isEmptyProjectProfileTemplate(stockTemplate + "\n- Use real HMI data\n"),
      false
    );

    await writeFile(
      join(memDir, "profile", "projects", emptyPid, "PROJECT_PROFILE.md"),
      stockTemplate,
      "utf-8"
    );
    await writeFile(
      join(memDir, "profile", "projects", realLegacyPid, "PROJECT_PROFILE.md"),
      "# Project profile\n\n## Known traps\n- Never leak future magnetograms\n",
      "utf-8"
    );

    // Also add an observation & execution tagged with the Jinwu project's hash
    await mkdir(join(memDir, "observations", "projects", expectedHash), {
      recursive: true,
    });
    await writeFile(
      join(
        memDir,
        "observations",
        "projects",
        expectedHash,
        "O-1111111111111111.md"
      ),
      `---
id: O-1111111111111111
created_at: '2026-12-30T09:30:00Z'
summary: 'Split strictly by active region'
memory_type: procedural
scope: project
project_id: ${expectedHash}
---

## Observation
GroupKFold by NOAA AR.
`,
      "utf-8"
    );

    await mkdir(join(memDir, "executions", "sess-1"), { recursive: true });
    await writeFile(
      join(memDir, "executions", "sess-1", "solar-experiment-1.md"),
      `---
id: E-1111111111111111
created_at: '2026-12-30T09:35:00Z'
project_id: ${expectedHash}
source:
  agent: solar-experiment
  session_id: sess-1
---

## Summary
Evaluated baseline referencing O-1111111111111111.
`,
      "utf-8"
    );

    const listing = await listMemory({ workspaceBase: wsBase });
    const jinwuProj = listing.projects.find((p) => p.project_id === expectedHash);
    assert.ok(jinwuProj);
    assert.equal(jinwuProj.display_name, "太阳耀斑预测");
    assert.equal(jinwuProj.slug, "flare-forecast");
    assert.equal(jinwuProj.is_jinwu_project, true);
    assert.equal(jinwuProj.profile_exists, false);
    assert.equal(jinwuProj.observation_count, 1);

    const emptyProj = listing.projects.find((p) => p.project_id === emptyPid);
    assert.equal(emptyProj.is_empty_template, true);
    const legacyProj = listing.projects.find(
      (p) => p.project_id === realLegacyPid
    );
    assert.equal(legacyProj.is_empty_template, false);

    // Observations & executions carry resolved human-readable project_name
    const obs = await listObservations({ workspaceBase: wsBase });
    assert.equal(obs.nodes[0].project_name, "太阳耀斑预测");
    const execs = await listExecutions({ workspaceBase: wsBase });
    assert.equal(execs.entries[0].project_name, "太阳耀斑预测");
    assert.deepEqual(execs.entries[0].obs_ids, ["O-1111111111111111"]);

    // Saving a Jinwu project's PROJECT_PROFILE.md lazily writes project_meta.json
    await writeMemory(
      `profile/projects/${expectedHash}/PROJECT_PROFILE.md`,
      "# 太阳耀斑预测\n\n- Split by NOAA AR\n",
      { workspaceBase: wsBase }
    );
    const metaRaw = await readFile(
      join(memDir, "profile", "projects", expectedHash, "project_meta.json"),
      "utf-8"
    );
    const meta = JSON.parse(metaRaw);
    assert.equal(meta.display_name, "太阳耀斑预测");
    assert.equal(meta.slug, "flare-forecast");
    assert.equal(meta.project_id, expectedHash);
  });
});

// ---------------------------------------------------------------------------
// 6. Observation Lifecycle Mutations: pin/unpin & invalidate/restore roundtrip
// ---------------------------------------------------------------------------

test("mutateObservation handles pin/unpin and invalidate/restore while preserving body and frontmatter", async () => {
  await withTempMemoryDir(async ({ memDir }) => {
    await mkdir(join(memDir, "observations", "global"), { recursive: true });
    const relPath = "observations/global/O-2222222222222222.md";
    const body = `## Observation

Always verify data splits before training.

## Why It Matters

Prevents temporal leakage across solar active regions.
`;
    await writeFile(
      join(memDir, relPath),
      `---
id: O-2222222222222222
created_at: '2026-12-30T08:00:00Z'
summary: 'Verify splits: no temporal leakage'
memory_type: procedural
scope: global
kind: hindsight_rule
confidence: 0.92
confirmation_count: 4
pinned: false
injected_count: 8
hit_count: 5
source:
  type: turn
  agent: jinwu-bot
---

${body}`,
      "utf-8"
    );

    // Pin
    const pinned = await mutateObservation({ path: relPath, action: "pin" });
    assert.equal(pinned.pinned, true);
    assert.equal(pinned.status, "active");
    assert.equal(pinned.confidence, 0.92);
    assert.equal(pinned.confirmation_count, 4);
    assert.equal(pinned.kind, "hindsight_rule");

    // Unpin
    const unpinned = await mutateObservation({ path: relPath, action: "unpin" });
    assert.equal(unpinned.pinned, false);

    // Invalidate
    const invalidated = await mutateObservation({
      path: relPath,
      action: "invalidate",
    });
    assert.equal(invalidated.status, "invalidated");
    assert.ok(invalidated.invalid_at);

    // Verify hidden by default after invalidation
    const hiddenCheck = await listObservations();
    assert.equal(hiddenCheck.nodes.length, 0);

    // Restore
    const restored = await mutateObservation({
      path: relPath,
      action: "restore",
    });
    assert.equal(restored.status, "active");
    assert.equal(restored.invalid_at, undefined);

    // Verify body is preserved verbatim and frontmatter remains valid
    const diskText = await readFile(join(memDir, relPath), "utf-8");
    const parsed = extractFrontmatter(diskText);
    assert.equal(parsed.body.trim(), body.trim());
    const fm = parseYamlFrontmatter(parsed.yaml);
    assert.equal(fm.summary, "Verify splits: no temporal leakage");
    assert.equal(fm.source.agent, "jinwu-bot");

    // Restoring a superseded observation clears invalid_at, expired_at, AND superseded_by
    const supersededPath = "observations/global/O-3333333333333333.md";
    await writeFile(
      join(memDir, supersededPath),
      `---
id: O-3333333333333333
created_at: '2026-12-20T08:00:00Z'
summary: 'Legacy superseded observation'
memory_type: semantic
scope: global
status: invalidated
invalid_at: '2026-12-29T10:00:00Z'
expired_at: '2026-12-29T10:00:00Z'
superseded_by: O-2222222222222222
---

## Observation

Superseded content.
`,
      "utf-8"
    );
    const restoredSuperseded = await mutateObservation({
      path: supersededPath,
      action: "restore",
    });
    assert.equal(restoredSuperseded.status, "active");
    assert.equal(restoredSuperseded.invalid_at, undefined);
    assert.equal(restoredSuperseded.expired_at, undefined);
    assert.equal(restoredSuperseded.superseded_by, undefined);
    const restoredDisk = await readFile(join(memDir, supersededPath), "utf-8");
    const restoredFm = parseYamlFrontmatter(
      extractFrontmatter(restoredDisk).yaml
    );
    assert.equal(restoredFm.status, "active");
    assert.equal("invalid_at" in restoredFm, false);
    assert.equal("expired_at" in restoredFm, false);
    assert.equal("superseded_by" in restoredFm, false);

    // Reject non-observation paths
    await assert.rejects(
      () => mutateObservation({ path: "profile/SOUL.md", action: "pin" }),
      (err) => err instanceof MemoryPathError && err.code === "INVALID_PATH"
    );
  });
});

// ---------------------------------------------------------------------------
// 7. Audit History (.index.sqlite3 read-only) & 3-Layer Stats
// ---------------------------------------------------------------------------

test("listMemoryHistory degrades gracefully without DB and reads memory_history read-only when present", async () => {
  await withTempMemoryDir(async ({ memDir }) => {
    await mkdir(join(memDir, "profile", "bots", "jinwu"), { recursive: true });
    await writeFile(
      join(memDir, "profile", "bots", "jinwu", "BOT_MEMORY.md"),
      "# Bot\n\n- Ready\n",
      "utf-8"
    );

    // Without .index.sqlite3
    const withoutDb = await listMemoryHistory();
    assert.equal(withoutDb.db_exists, false);
    assert.deepEqual(withoutDb.events, []);
    assert.equal(withoutDb.stats.bot.profiles, 1);

    // Create WAL-mode .index.sqlite3 with memory_history table
    const sqlite = await import("node:sqlite");
    const dbPath = join(memDir, ".index.sqlite3");
    const db = new sqlite.DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE memory_history (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        scope_id TEXT DEFAULT '',
        event TEXT NOT NULL,
        old_content TEXT DEFAULT '',
        new_content TEXT DEFAULT '',
        reason TEXT DEFAULT '',
        actor TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );
    `);

    const insert = db.prepare(`
      INSERT INTO memory_history
        (id, memory_id, scope, scope_id, event, old_content, new_content, reason, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insert.run(
      "evt-1",
      "O-1111111111111111",
      "bot",
      "jinwu",
      "ADD",
      "",
      "Bot learned user prefers Chinese summaries",
      "post-turn extraction",
      "memory-worker",
      "2026-12-30T08:00:00Z"
    );
    insert.run(
      "evt-2",
      "O-2222222222222222",
      "project",
      "P-aaaa1111bbbb2222",
      "SUPERSEDE",
      "Old split strategy",
      "Use GroupKFold by NOAA AR",
      "conflict resolved",
      "consolidator",
      "2026-12-30T09:00:00Z"
    );
    insert.run(
      "evt-3",
      "O-3333333333333333",
      "global",
      "",
      "PROMOTE",
      "",
      "Always report TSS and HSS",
      "confirmed across 2 projects",
      "consolidator",
      "2026-12-30T10:00:00Z"
    );
    insert.run(
      "evt-4",
      "O-4444444444444444",
      "global",
      "",
      "RESTORE",
      "",
      "Restored rule",
      "manual restore",
      "user",
      "2026-12-30T11:00:00Z"
    );

    // Also add project_meta.json so project_name resolves in audit events
    await mkdir(join(memDir, "profile", "projects", "P-aaaa1111bbbb2222"), {
      recursive: true,
    });
    await writeFile(
      join(
        memDir,
        "profile",
        "projects",
        "P-aaaa1111bbbb2222",
        "project_meta.json"
      ),
      JSON.stringify({
        project_id: "P-aaaa1111bbbb2222",
        slug: "flare-exp",
        display_name: "耀斑基线实验",
      }),
      "utf-8"
    );

    try {
      const allHist = await listMemoryHistory();
      assert.equal(allHist.db_available, true);
      assert.equal(allHist.db_exists, true);
      assert.equal(allHist.events.length, 4);
      // Sorted newest first
      assert.equal(allHist.events[0].id, "evt-4");
      assert.equal(allHist.events[0].event, "RESTORE");
      assert.equal(allHist.events[1].id, "evt-3");
      assert.equal(allHist.events[1].event, "PROMOTE");
      assert.equal(allHist.events[2].project_name, "耀斑基线实验");
      assert.equal(allHist.events[3].scope, "bot");

      // Filtered by scope & event
      const botOnly = await listMemoryHistory({ scope: "bot" });
      assert.equal(botOnly.events.length, 1);
      assert.equal(botOnly.events[0].id, "evt-1");

      const supersedeOnly = await listMemoryHistory({ event: "SUPERSEDE" });
      assert.equal(supersedeOnly.events.length, 1);
      assert.equal(supersedeOnly.events[0].memory_id, "O-2222222222222222");

      const limited = await listMemoryHistory({ limit: 2 });
      assert.equal(limited.events.length, 2);
    } finally {
      db.close();
    }
  });
});

// ---------------------------------------------------------------------------
// 8. Bot Right-Sidebar Muse Memory Helpers (botMemory.ts)
// ---------------------------------------------------------------------------

test("botMemory helpers format MM.DD.YY dates, derive bot display name, compute summary, and sort observations", () => {
  const {
    BOT_MEMORY_PATH,
    BOT_SOUL_PATH,
    computeBotMemorySummary,
    formatMuseDate,
    resolveBotDisplayName,
    sortBotObservations,
  } = botMemoryMod;

  // Date formatting into MM.DD.YY
  assert.equal(formatMuseDate(null), "--.--.--");
  assert.equal(formatMuseDate(undefined), "--.--.--");
  assert.equal(formatMuseDate(0), "--.--.--");
  assert.equal(formatMuseDate("not-a-date"), "--.--.--");
  assert.equal(formatMuseDate(new Date(2026, 11, 20, 12, 0, 0)), "12.20.26");
  assert.equal(formatMuseDate(new Date(2026, 0, 5, 9, 30, 0).getTime()), "01.05.26");

  // Display name normalization
  assert.equal(resolveBotDisplayName(null), "金乌");
  assert.equal(resolveBotDisplayName({ title: "金乌 bot" }), "金乌");
  assert.equal(resolveBotDisplayName({ title: "金乌 BOT" }), "金乌");
  assert.equal(resolveBotDisplayName({ title: "太阳研究助手" }), "太阳研究助手");

  // Summary aggregation across SOUL.md, BOT_MEMORY.md, and bot observations
  const soulTs = new Date(2026, 11, 20, 10, 0, 0).getTime();
  const botProfileTs = new Date(2026, 11, 24, 10, 0, 0).getTime();
  const botObsTs = new Date(2026, 11, 25, 16, 0, 0).getTime();
  const summary = computeBotMemorySummary(
    [
      { path: BOT_SOUL_PATH, mtime: soulTs },
      { path: BOT_MEMORY_PATH, mtime: botProfileTs },
      { path: "observations/bots/jinwu/O-1.md", mtime: botObsTs },
      { path: "observations/global/O-9.md", mtime: new Date(2027, 0, 1).getTime() },
    ],
    {
      nodes: [
        {
          key: "bot:jinwu:O-1",
          id: "O-1",
          path: "observations/bots/jinwu/O-1.md",
          summary: "Active hindsight rule",
          memory_type: "procedural",
          scope: "bot",
          scope_id: "jinwu",
          project_id: "",
          bot_id: "jinwu",
          kind: "hindsight_rule",
          status: "active",
          pinned: true,
          confidence: 0.9,
          confirmation_count: 3,
          created_at: "2026-12-25T08:00:00Z",
          injected_count: 5,
          hit_count: 2,
          degree: 0,
        },
        {
          key: "bot:jinwu:O-2",
          id: "O-2",
          path: "observations/bots/jinwu/O-2.md",
          summary: "Invalidated bot note",
          memory_type: "semantic",
          scope: "bot",
          scope_id: "jinwu",
          project_id: "",
          bot_id: "jinwu",
          kind: "observation",
          status: "invalidated",
          pinned: false,
          confidence: 0.6,
          confirmation_count: 0,
          created_at: "2026-12-21T08:00:00Z",
          injected_count: 0,
          hit_count: 0,
          degree: 0,
        },
        {
          key: "global::O-9",
          id: "O-9",
          path: "observations/global/O-9.md",
          summary: "Global fact ignored by bot summary",
          memory_type: "semantic",
          scope: "global",
          scope_id: "",
          project_id: "",
          bot_id: "",
          kind: "observation",
          status: "active",
          pinned: true,
          confidence: 0.8,
          confirmation_count: 1,
          created_at: "2027-01-01T00:00:00Z",
          injected_count: 0,
          hit_count: 0,
          degree: 0,
        },
      ],
    }
  );
  assert.equal(summary.soulExists, true);
  assert.equal(summary.soulDate, "12.20.26");
  assert.equal(summary.botMemoryExists, true);
  assert.equal(summary.botMemoryDate, "12.25.26");
  assert.equal(summary.activeObsCount, 1);
  assert.equal(summary.invalidatedObsCount, 1);
  assert.equal(summary.hindsightRuleCount, 1);
  assert.equal(summary.pinnedCount, 1);

  // Untouched state falls back cleanly to --.--.--
  const emptySummary = computeBotMemorySummary([], { nodes: [] });
  assert.equal(emptySummary.soulDate, "--.--.--");
  assert.equal(emptySummary.botMemoryDate, "--.--.--");

  // Sorting: active pinned > active hindsight_rule > active normal > invalidated
  const sorted = sortBotObservations([
    { id: "inv", status: "invalidated", pinned: true, kind: "hindsight_rule", created_at: "2026-12-30T00:00:00Z" },
    { id: "norm", status: "active", pinned: false, kind: "observation", created_at: "2026-12-30T00:00:00Z" },
    { id: "rule", status: "active", pinned: false, kind: "hindsight_rule", created_at: "2026-12-20T00:00:00Z" },
    { id: "pin", status: "active", pinned: true, kind: "observation", created_at: "2026-12-10T00:00:00Z" },
  ]);
  assert.deepEqual(
    sorted.map((n) => n.id),
    ["pin", "rule", "norm", "inv"]
  );
});
