// Pure helpers & templates for Jinwu's Bot right-sidebar Memory UI (Muse-inspired).
// Kept React- and server-free so unit tests can import it directly under Node.

import type { ObsGraphData, ObsNode } from "@/lib/observationGraph";

export const BOT_ID = "jinwu";
export const BOT_SOUL_PATH = "profile/SOUL.md";
export const BOT_MEMORY_PATH = `profile/bots/${BOT_ID}/BOT_MEMORY.md`;

export const BOT_SOUL_STARTER_TEMPLATE = `# 金乌人设 (SOUL)

金乌的核心价值观、表达风格与协作边界。

## Operating principles

## Voice

## Lines not to cross
`;

export const BOT_MEMORY_STARTER_TEMPLATE = `# 金乌 Bot 记忆

金乌 Bot 在跨任务、跨实验集群中沉淀的长期经验与协作准则。

## Orchestration lessons

## Delegation preferences

## Recurring swarm & task patterns

## Guardrails
`;

/**
 * Format an epoch-ms timestamp or ISO date string into Muse's compact
 * `MM.DD.YY` format (e.g. `12.30.26`). Returns `--.--.--` when absent/invalid.
 */
export function formatMuseDate(
  value?: number | string | Date | null
): string {
  if (value === null || value === undefined || value === "") {
    return "--.--.--";
  }
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return "--.--.--";
    date = new Date(value);
  } else {
    const trimmed = value.trim();
    if (!trimmed) return "--.--.--";
    date = new Date(trimmed);
  }
  const ms = date.getTime();
  if (!Number.isFinite(ms) || ms <= 0) return "--.--.--";
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const yy = String(date.getFullYear() % 100).padStart(2, "0");
  return `${mm}.${dd}.${yy}`;
}

/**
 * Derive a clean short display name for the Bot Identity hero card
 * (e.g. `"金乌 bot"` -> `"金乌"`).
 */
export function resolveBotDisplayName(
  bot?: { title?: string | null } | null
): string {
  const raw = typeof bot?.title === "string" ? bot.title.trim() : "";
  if (!raw) return "金乌";
  const stripped = raw.replace(/\s+bot$/i, "").trim();
  return stripped || raw;
}

export interface BotMemoryListingEntry {
  path: string;
  mtime: number;
  size?: number;
}

export interface BotMemorySummary {
  soulExists: boolean;
  soulMtime: number;
  soulDate: string;
  botMemoryExists: boolean;
  botMemoryMtime: number;
  botMemoryDate: string;
  activeObsCount: number;
  invalidatedObsCount: number;
  hindsightRuleCount: number;
  pinnedCount: number;
}

function parseIsoMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Aggregate updated dates and counts for the Bot right-sidebar Muse cards
 * (`人设` from `profile/SOUL.md`, `记忆` from `profile/bots/jinwu/BOT_MEMORY.md`
 * plus bot-scoped observations).
 */
export function computeBotMemorySummary(
  entries: BotMemoryListingEntry[] | null | undefined,
  obsData: Pick<ObsGraphData, "nodes"> | null | undefined
): BotMemorySummary {
  let soulExists = false;
  let soulMtime = 0;
  let botMemoryExists = false;
  let botMemoryMtime = 0;

  const botObsPrefix = `observations/bots/${BOT_ID}/`;
  for (const entry of entries ?? []) {
    const mtime = typeof entry.mtime === "number" && entry.mtime > 0 ? entry.mtime : 0;
    if (entry.path === BOT_SOUL_PATH) {
      soulExists = true;
      if (mtime > soulMtime) soulMtime = mtime;
    } else if (entry.path === BOT_MEMORY_PATH) {
      botMemoryExists = true;
      if (mtime > botMemoryMtime) botMemoryMtime = mtime;
    } else if (entry.path.startsWith(botObsPrefix)) {
      if (mtime > botMemoryMtime) botMemoryMtime = mtime;
    }
  }

  let activeObsCount = 0;
  let invalidatedObsCount = 0;
  let hindsightRuleCount = 0;
  let pinnedCount = 0;

  for (const node of obsData?.nodes ?? []) {
    if (node.scope !== "bot") continue;
    if (node.bot_id && node.bot_id !== BOT_ID) continue;
    const nodeMs = Math.max(
      parseIsoMs(node.updated_at),
      parseIsoMs(node.created_at)
    );
    if (nodeMs > botMemoryMtime) botMemoryMtime = nodeMs;
    if (node.status === "invalidated") {
      invalidatedObsCount += 1;
    } else {
      activeObsCount += 1;
      if (node.kind === "hindsight_rule") hindsightRuleCount += 1;
      if (node.pinned) pinnedCount += 1;
    }
  }

  return {
    soulExists,
    soulMtime,
    soulDate: formatMuseDate(soulMtime),
    botMemoryExists,
    botMemoryMtime,
    botMemoryDate: formatMuseDate(botMemoryMtime),
    activeObsCount,
    invalidatedObsCount,
    hindsightRuleCount,
    pinnedCount,
  };
}

/** Sort bot observations: pinned first, then hindsight rules, then newest first. */
export function sortBotObservations(nodes: ObsNode[]): ObsNode[] {
  return [...nodes].sort((a, b) => {
    const aInvalid = a.status === "invalidated" ? 1 : 0;
    const bInvalid = b.status === "invalidated" ? 1 : 0;
    if (aInvalid !== bInvalid) return aInvalid - bInvalid;
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const aRule = a.kind === "hindsight_rule" ? 1 : 0;
    const bRule = b.kind === "hindsight_rule" ? 1 : 0;
    if (aRule !== bRule) return bRule - aRule;
    const aTime = a.updated_at || a.created_at || "";
    const bTime = b.updated_at || b.created_at || "";
    return bTime.localeCompare(aTime);
  });
}
