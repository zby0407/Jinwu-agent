export type BackgroundCommandStatus = "running" | "exited" | "stopped" | "failed";

export type BackgroundCommandSource =
  | "os_process"
  | "codex_live"
  | "codex_detached"
  | "tool_call";

export interface BackgroundCommandItem {
  id: string;
  source: BackgroundCommandSource;
  name: string;
  command: string;
  cwd?: string;
  pid?: number;
  logPath?: string;
  status: BackgroundCommandStatus;
  returncode?: number | null;
  startedAtMs?: number;
  finishedAtMs?: number;
  elapsedSeconds?: number;
  outputTail: string;
  stoppable: boolean;
  threadId?: string | null;
  traceId?: string;
}

export interface OpenBgCommandFloatDetail {
  id?: string;
  traceId?: string;
  command?: string;
  pid?: number;
}

export const OPEN_BG_COMMAND_FLOAT_EVENT = "jw:open-bg-command-float";

export function openBackgroundCommandFloat(detail?: OpenBgCommandFloatDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenBgCommandFloatDetail>(OPEN_BG_COMMAND_FLOAT_EVENT, {
      detail: detail ?? {},
    })
  );
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strip quoted strings and shell logical/redirection operators containing `&`
 * so standalone background `&` detection avoids false positives like `&&`,
 * `2>&1`, or `echo "a & b"`.
 */
export function stripQuotedAndRedirects(command: string): string {
  let result = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < command.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    result += ch;
  }
  return result
    .replace(/&&/g, " ")
    .replace(/\|\|/g, " ")
    .replace(/\d*>&\d+/g, " ")
    .replace(/\d*>&-/g, " ")
    .replace(/&>>/g, " ")
    .replace(/&>/g, " ");
}

const DETACHED_LAUNCHER_PATTERNS: RegExp[] = [
  /\bnohup\b/,
  /\bsetsid\b/,
  /\bdisown\b/,
  /\btmux\s+new(?:-session)?\b[^\n]*\s-d\b/,
  /\bscreen\s+-[a-zA-Z]*d[a-zA-Z]*m/,
  /\bdocker(?:\s+compose)?\s+(?:up|run)\b[^\n]*\s-d\b/,
  /\bpm2\s+start\b/,
];

const DAEMON_COMMAND_PATTERNS: RegExp[] = [
  /\buvicorn\b/,
  /\bgunicorn\b/,
  /\bflask\s+run\b/,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|preview|serve|watch)\b/,
  /\bnext\s+dev\b/,
  /\bvite(?:\s|$)/,
  /\btensorboard\b/,
  /\bjupyter\s+(?:lab|notebook)\b/,
  /\bpython(?:3)?\s+-m\s+http\.server\b/,
  /\bstreamlit\s+run\b/,
  /\bgradio\b/,
  /\bcelery\b[^\n]*\bworker\b/,
  /\bray\s+start\b/,
  /\btail\s+-[a-zA-Z]*f\b/,
  /\bwatch\s+/,
];

/**
 * Repeatedly unwrap shell invocation wrappers like
 * `/bin/bash -lc 'cd /dir && python train.py ...'` so background detection
 * and UI command summaries see the real inner command.
 */
export function unwrapShellWrapper(command: string): string {
  let current = command.trim();
  const pattern = /^(?:\/usr\/bin\/|\/bin\/)?(?:ba|z|da)?sh\s+-[a-zA-Z]*c\s+([\s\S]+)$/;
  for (let depth = 0; depth < 3; depth += 1) {
    const match = current.match(pattern);
    if (!match) break;
    const arg = match[1].trim();
    if (arg.length >= 2 && arg.startsWith("'") && arg.endsWith("'")) {
      current = arg.slice(1, -1).replace(/'\\''/g, "'").trim();
      continue;
    }
    if (arg.length >= 2 && arg.startsWith('"') && arg.endsWith('"')) {
      current = arg
        .slice(1, -1)
        .replace(/\\(["\\$`])/g, "$1")
        .trim();
      continue;
    }
    break;
  }
  return current;
}

export function isDetachedShellCommand(command: string): boolean {
  const trimmed = unwrapShellWrapper(command);
  if (!trimmed) return false;
  const cleaned = stripQuotedAndRedirects(trimmed);
  if (DETACHED_LAUNCHER_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return true;
  }
  const ampPattern = /(?:^|[\s;)\w./-])&(?:\s|$|;|#|\n)/g;
  let lastAmpEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = ampPattern.exec(cleaned)) !== null) {
    lastAmpEnd = match.index + match[0].length;
  }
  if (lastAmpEnd === -1) return false;
  // Exclude parallel in-command fan-out that explicitly waits before returning
  // (e.g. `python a.py & python b.py & wait`).
  const afterLastAmp = cleaned.slice(lastAmpEnd);
  if (/(?:^|[;\n])\s*wait\b/.test(afterLastAmp)) {
    return false;
  }
  return true;
}

export function isLongRunningDaemonCommand(command: string): boolean {
  const trimmed = unwrapShellWrapper(command);
  if (!trimmed) return false;
  const cleaned = stripQuotedAndRedirects(trimmed);
  return DAEMON_COMMAND_PATTERNS.some((pattern) => pattern.test(cleaned));
}

export function isBackgroundShellCommand(command: string): boolean {
  return isDetachedShellCommand(command) || isLongRunningDaemonCommand(command);
}

const BACKGROUND_TOOL_NAMES = new Set([
  "run_in_background",
  "start_background",
  "background_run",
  "background_process",
]);

export function isBackgroundToolName(toolName: string): boolean {
  return BACKGROUND_TOOL_NAMES.has(toolName.trim().toLowerCase());
}

function isTerminalToolName(toolName: string): boolean {
  const n = toolName.trim().toLowerCase();
  return (
    n === "execute" ||
    n === "shell" ||
    n.includes("command") ||
    n.includes("terminal") ||
    n.includes("bash")
  );
}

export function summarizeCommandName(command: string, maxLen = 44): string {
  let s = unwrapShellWrapper(command);
  if (!s) return "后台命令";

  // Strip chained echo PID statements at the end (after `&`, `;`, or `&&`).
  s = s.replace(/\s*(?:;|&&|&)\s*echo\b.*$/i, "");
  // Strip leading `cd ... &&` prefixes.
  while (/^cd\s+[^&;\n]+&&\s*/.test(s)) {
    s = s.replace(/^cd\s+[^&;\n]+&&\s*/, "");
  }
  // Strip leading env assignments and nohup/setsid wrappers in any order.
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s.replace(/^(?:nohup|setsid)\s+/, "");
    s = s.replace(/^[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+/, "");
  }
  // Strip output redirections like `> /tmp/out.log 2>&1`.
  s = s.replace(/\s*\d*>&\d+/g, "");
  s = s.replace(/\s*(?:>>?|&>>?|&>)\s*(?:'[^']*'|"[^"]*"|[^\s&;|]+)/g, "");
  // Strip trailing background `&`.
  s = s.replace(/\s*&\s*$/, "");
  s = s.replace(/\s+/g, " ").trim();

  if (!s) return "后台命令";
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export function extractPidAndLogFromOutput(
  command: string,
  output: string
): { pid?: number; logPath?: string } {
  const unwrapped = unwrapShellWrapper(command);
  let pid: number | undefined;
  const text = output || "";

  const pidPatterns: RegExp[] = [
    /\bPID\s*[:=]\s*(\d{2,7})\b/i,
    /\[\d+\]\s+(\d{2,7})\b/,
    /\bpid\s*=\s*(\d{2,7})\b/i,
  ];
  for (const pattern of pidPatterns) {
    const match = text.match(pattern);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        pid = parsed;
        break;
      }
    }
  }
  if (pid === undefined && unwrapped.includes("$!")) {
    const standalone = text.match(/^\s*(\d{2,7})\s*$/m);
    if (standalone) {
      const parsed = Number.parseInt(standalone[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        pid = parsed;
      }
    }
  }

  let logPath: string | undefined;
  const redirectMatch = unwrapped.match(/(?:>>?|&>>?|&>)\s*['"]?([^\s'"&;|]+)['"]?/);
  if (redirectMatch) {
    const candidate = redirectMatch[1].trim();
    if (candidate && candidate !== "/dev/null" && !/^&\d+$/.test(candidate)) {
      logPath = candidate;
    }
  }
  if (!logPath) {
    const outputLogMatch = text.match(/\bLog(?:\s+file)?\s*:\s*([^\s]+)/i);
    if (outputLogMatch) {
      const candidate = outputLogMatch[1].trim();
      if (candidate && candidate !== "/dev/null") {
        logPath = candidate;
      }
    }
  }

  return {
    ...(pid !== undefined ? { pid } : {}),
    ...(logPath ? { logPath } : {}),
  };
}

export function extractKilledPidsAtIndex(command: string): number[] {
  const pids: number[] = [];
  const pattern = /\bkill\b(?:\s+-[A-Za-z0-9]+)*\s+((?:\d+\s*)+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(command)) !== null) {
    const nums = match[1].match(/\d+/g);
    if (!nums) continue;
    for (const raw of nums) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        pids.push(parsed);
      }
    }
  }
  return pids;
}

function normalizeCommandForDedup(command: string): string {
  return command.trim().replace(/\s+/g, " ");
}

function isCodexItemCompletedOrFailed(item: JsonObject): {
  done: boolean;
  failed: boolean;
} {
  const status = typeof item.status === "string" ? item.status.toLowerCase() : "";
  const failed = status === "failed" || status === "error";
  const completed =
    status === "completed" ||
    typeof item.completedAtMs === "number" ||
    typeof item.exitCode === "number";
  return { done: completed || failed, failed };
}

function parseJsonObject(value: unknown): JsonObject {
  if (isObject(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (isObject(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

function textFromUnknownResult(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  if (isObject(value)) {
    if (typeof value.output === "string") return value.output;
    if (typeof value.text === "string") return value.text;
    if (typeof value.result === "string") return value.result;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return "";
    }
  }
  return String(value);
}

export function extractCodexBackgroundCommands(
  codexItems: unknown[],
  options?: {
    threadId?: string | null;
    nowMs?: number;
    liveThresholdMs?: number;
  }
): BackgroundCommandItem[] {
  const nowMs = options?.nowMs ?? Date.now();
  const liveThresholdMs = options?.liveThresholdMs ?? 8000;
  const threadId = options?.threadId ?? null;

  const items: JsonObject[] = Array.isArray(codexItems)
    ? codexItems.filter((entry): entry is JsonObject => isObject(entry))
    : [];

  // Record the latest item index at which each PID was killed by a completed command.
  const killedAtByPid = new Map<number, number>();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.type !== "commandExecution") continue;
    const { done } = isCodexItemCompletedOrFailed(item);
    if (!done) continue;
    const command = typeof item.command === "string" ? item.command : "";
    if (!command) continue;
    for (const pid of extractKilledPidsAtIndex(command)) {
      killedAtByPid.set(pid, i);
    }
  }

  const results: BackgroundCommandItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const type = typeof item.type === "string" ? item.type : "";
    const id = typeof item.id === "string" && item.id ? item.id : `codex-${i}`;
    const startedAtMs =
      typeof item.startedAtMs === "number" ? item.startedAtMs : undefined;
    const completedAtMs =
      typeof item.completedAtMs === "number" ? item.completedAtMs : undefined;

    if (type === "commandExecution") {
      const command = typeof item.command === "string" ? item.command : "";
      if (!command.trim()) continue;
      const cwd = typeof item.cwd === "string" && item.cwd ? item.cwd : undefined;
      const output =
        typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
      const exitCode = typeof item.exitCode === "number" ? item.exitCode : null;
      const { done, failed } = isCodexItemCompletedOrFailed(item);
      const { pid, logPath } = extractPidAndLogFromOutput(command, output);

      if (!done) {
        const isBg = isBackgroundShellCommand(command);
        const longRunning =
          startedAtMs !== undefined && nowMs - startedAtMs >= liveThresholdMs;
        if (!isBg && !longRunning) continue;
        results.push({
          id: `codex-live:${id}`,
          source: "codex_live",
          name: summarizeCommandName(command),
          command,
          cwd,
          pid,
          logPath,
          status: "running",
          returncode: null,
          startedAtMs,
          elapsedSeconds:
            startedAtMs !== undefined
              ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
              : undefined,
          outputTail: output,
          stoppable: false,
          threadId,
          traceId: id,
        });
        continue;
      }

      if (!failed && (exitCode === 0 || exitCode === null) && isDetachedShellCommand(command)) {
        const killedAt = pid !== undefined ? killedAtByPid.get(pid) : undefined;
        const killed = killedAt !== undefined && killedAt > i;
        results.push({
          id: `codex-detached:${id}`,
          source: "codex_detached",
          name: summarizeCommandName(command),
          command,
          cwd,
          pid,
          logPath,
          status: killed ? "stopped" : "running",
          returncode: killed ? null : exitCode,
          startedAtMs,
          finishedAtMs: killed ? undefined : completedAtMs,
          elapsedSeconds:
            startedAtMs !== undefined
              ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
              : undefined,
          outputTail: output,
          stoppable: false,
          threadId,
          traceId: id,
        });
      }
      continue;
    }

    if (type === "mcpToolCall") {
      const toolName =
        typeof item.tool === "string"
          ? item.tool
          : typeof item.name === "string"
            ? item.name
            : "";
      if (!isBackgroundToolName(toolName)) continue;
      const args = parseJsonObject(item.arguments ?? item.args);
      const command =
        typeof args.command === "string"
          ? args.command
          : typeof args.name === "string"
            ? args.name
            : toolName;
      const output = textFromUnknownResult(item.result);
      const { pid, logPath } = extractPidAndLogFromOutput(command, output);
      const { done, failed } = isCodexItemCompletedOrFailed(item);
      const name =
        typeof args.name === "string" && args.name.trim()
          ? args.name.trim()
          : summarizeCommandName(command);
      results.push({
        id: `codex-tool:${id}`,
        source: "tool_call",
        name,
        command,
        pid,
        logPath,
        status: failed ? "failed" : done ? "running" : "running",
        startedAtMs,
        elapsedSeconds:
          startedAtMs !== undefined
            ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
            : undefined,
        outputTail: output,
        stoppable: false,
        threadId,
        traceId: id,
      });
    }
  }

  return results;
}

export function extractLangGraphBackgroundCommands(
  messages: unknown[],
  options?: { threadId?: string | null; nowMs?: number }
): BackgroundCommandItem[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const threadId = options?.threadId ?? null;
  const nowMs = options?.nowMs ?? Date.now();

  const toolResults = new Map<string, string>();
  for (const raw of messages) {
    if (!isObject(raw)) continue;
    const role = typeof raw.type === "string" ? raw.type : typeof raw.role === "string" ? raw.role : "";
    if (role !== "tool") continue;
    const callId = typeof raw.tool_call_id === "string" ? raw.tool_call_id : "";
    if (!callId) continue;
    toolResults.set(callId, textFromUnknownResult(raw.content));
  }

  const results: BackgroundCommandItem[] = [];
  for (const raw of messages) {
    if (!isObject(raw)) continue;
    const toolCalls = Array.isArray(raw.tool_calls) ? raw.tool_calls : [];
    for (const tc of toolCalls) {
      if (!isObject(tc)) continue;
      const toolName = typeof tc.name === "string" ? tc.name : "";
      const callId = typeof tc.id === "string" ? tc.id : "";
      const args = parseJsonObject(tc.args);
      const command = typeof args.command === "string" ? args.command : "";
      const isBgTool = isBackgroundToolName(toolName);
      const isBgShell = isTerminalToolName(toolName) && isDetachedShellCommand(command);
      if (!isBgTool && !isBgShell) continue;
      const output = callId ? toolResults.get(callId) ?? "" : "";
      const { pid, logPath } = extractPidAndLogFromOutput(command, output);
      const startedAtMs =
        typeof raw.created_at === "number"
          ? raw.created_at
          : typeof raw.timestamp === "number"
            ? raw.timestamp
            : undefined;
      results.push({
        id: `lg-tool:${callId || `${toolName}-${results.length}`}`,
        source: "tool_call",
        name:
          typeof args.name === "string" && args.name.trim()
            ? args.name.trim()
            : summarizeCommandName(command || toolName),
        command: command || toolName,
        pid,
        logPath,
        status: "running",
        startedAtMs,
        elapsedSeconds:
          startedAtMs !== undefined
            ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
            : undefined,
        outputTail: output,
        stoppable: false,
        threadId,
        traceId: callId || undefined,
      });
    }
  }
  return results;
}

export function mergeBackgroundCommands(
  osProcesses: BackgroundCommandItem[],
  traceCommands: BackgroundCommandItem[]
): BackgroundCommandItem[] {
  const merged: BackgroundCommandItem[] = [...osProcesses];
  const seenIds = new Set(osProcesses.map((item) => item.id));

  for (const candidate of traceCommands) {
    if (seenIds.has(candidate.id)) continue;
    const candidateNorm = normalizeCommandForDedup(candidate.command);
    const duplicatesOs = osProcesses.some((osItem) => {
      if (candidate.pid !== undefined && osItem.pid === candidate.pid) {
        return true;
      }
      if (
        candidateNorm &&
        normalizeCommandForDedup(osItem.command) === candidateNorm
      ) {
        if (
          candidate.startedAtMs !== undefined &&
          osItem.startedAtMs !== undefined
        ) {
          return Math.abs(candidate.startedAtMs - osItem.startedAtMs) <= 10_000;
        }
        return candidate.source === "tool_call";
      }
      return false;
    });
    if (duplicatesOs) continue;
    seenIds.add(candidate.id);
    merged.push(candidate);
  }

  merged.sort((a, b) => {
    const aRunning = a.status === "running" ? 0 : 1;
    const bRunning = b.status === "running" ? 0 : 1;
    if (aRunning !== bRunning) return aRunning - bRunning;
    return (b.startedAtMs ?? 0) - (a.startedAtMs ?? 0);
  });

  return merged;
}

export function formatElapsedSeconds(totalSeconds: number | undefined): string {
  if (
    typeof totalSeconds !== "number" ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds < 0
  ) {
    return "00:00";
  }
  const sec = Math.floor(totalSeconds);
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}

interface RawBackendBgProcess {
  process_id: string;
  name?: string;
  command?: string;
  pid?: number;
  log_path?: string;
  origin_thread_id?: string | null;
  started_ts?: number;
  finished_ts?: number | null;
  returncode?: number | null;
  stopped?: boolean;
  elapsed_seconds?: number;
  status?: string;
  output_tail?: string;
}

function mapBackendProcess(raw: RawBackendBgProcess): BackgroundCommandItem {
  const status: BackgroundCommandStatus =
    raw.status === "running" ||
    raw.status === "exited" ||
    raw.status === "stopped" ||
    raw.status === "failed"
      ? raw.status
      : raw.returncode === null || raw.returncode === undefined
        ? "running"
        : raw.stopped
          ? "stopped"
          : raw.returncode === 0
            ? "exited"
            : "failed";
  const outputTail =
    typeof raw.output_tail === "string" &&
    raw.output_tail !== "(no output yet)" &&
    raw.output_tail !== "(no output captured yet)"
      ? raw.output_tail
      : "";
  const command = typeof raw.command === "string" ? raw.command : "";
  return {
    id: raw.process_id,
    source: "os_process",
    name:
      typeof raw.name === "string" && raw.name.trim()
        ? raw.name.trim()
        : summarizeCommandName(command),
    command,
    pid: typeof raw.pid === "number" ? raw.pid : undefined,
    logPath: typeof raw.log_path === "string" ? raw.log_path : undefined,
    status,
    returncode:
      typeof raw.returncode === "number" ? raw.returncode : null,
    startedAtMs:
      typeof raw.started_ts === "number"
        ? Math.round(raw.started_ts * 1000)
        : undefined,
    finishedAtMs:
      typeof raw.finished_ts === "number"
        ? Math.round(raw.finished_ts * 1000)
        : undefined,
    elapsedSeconds:
      typeof raw.elapsed_seconds === "number" ? raw.elapsed_seconds : undefined,
    outputTail,
    stoppable: status === "running",
    threadId: raw.origin_thread_id ?? null,
  };
}

function buildAuthHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers["X-Api-Key"] = apiKey;
  }
  return headers;
}

export interface BackgroundProcessSnapshot {
  processes: BackgroundCommandItem[];
  pidAlive: Record<string, boolean>;
}

export async function fetchBackgroundProcessSnapshot(
  config: { deploymentUrl: string; langsmithApiKey?: string },
  options?: {
    threadId?: string | null;
    includeAll?: boolean;
    tailBytes?: number;
    checkPids?: number[];
    signal?: AbortSignal;
  }
): Promise<BackgroundProcessSnapshot> {
  const base = config.deploymentUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();
  if (options?.threadId) params.set("thread_id", options.threadId);
  if (options?.includeAll) params.set("all", "true");
  if (typeof options?.tailBytes === "number") {
    params.set("tail_bytes", String(options.tailBytes));
  }
  if (Array.isArray(options?.checkPids) && options.checkPids.length > 0) {
    const uniquePids = Array.from(
      new Set(
        options.checkPids.filter((pid) => Number.isInteger(pid) && pid > 0)
      )
    ).slice(0, 32);
    if (uniquePids.length > 0) {
      params.set("pids", uniquePids.join(","));
    }
  }
  const query = params.toString();
  const response = await fetch(
    `${base}/api/background-processes${query ? `?${query}` : ""}`,
    {
      method: "GET",
      headers: buildAuthHeaders(config.langsmithApiKey),
      signal: options?.signal,
      cache: "no-store",
    }
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    processes?: RawBackendBgProcess[];
    pid_alive?: Record<string, boolean>;
  };
  const processes = Array.isArray(data.processes)
    ? data.processes.map(mapBackendProcess)
    : [];
  const pidAlive =
    data.pid_alive && typeof data.pid_alive === "object" ? data.pid_alive : {};
  return { processes, pidAlive };
}

export async function fetchBackgroundProcesses(
  config: { deploymentUrl: string; langsmithApiKey?: string },
  options?: {
    threadId?: string | null;
    includeAll?: boolean;
    tailBytes?: number;
    checkPids?: number[];
    signal?: AbortSignal;
  }
): Promise<BackgroundCommandItem[]> {
  const snapshot = await fetchBackgroundProcessSnapshot(config, options);
  return snapshot.processes;
}

export async function stopBackgroundProcess(
  config: { deploymentUrl: string; langsmithApiKey?: string },
  processId: string
): Promise<{ process: BackgroundCommandItem | null; message: string }> {
  const base = config.deploymentUrl.replace(/\/+$/, "");
  const response = await fetch(
    `${base}/api/background-processes/${encodeURIComponent(processId)}/stop`,
    {
      method: "POST",
      headers: buildAuthHeaders(config.langsmithApiKey),
    }
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = (await response.json()) as {
    process?: RawBackendBgProcess | null;
    message?: string;
  };
  return {
    process: data.process ? mapBackendProcess(data.process) : null,
    message: typeof data.message === "string" ? data.message : "已发送停止信号",
  };
}
