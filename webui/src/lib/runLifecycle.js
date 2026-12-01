const TERMINAL_RUN_STATUSES = new Set([
  "error",
  "success",
  "timeout",
  "interrupted",
]);

export function isTerminalRunStatus(status) {
  return TERMINAL_RUN_STATUSES.has(status);
}

export function resumableRunStorageKey(threadId) {
  return `lg:stream:${threadId}`;
}

export function isSubAgentRunning(status, isLoading) {
  return isLoading && status === "pending";
}

export function isActiveRunStatus(status) {
  return status === "pending" || status === "running";
}

export function streamReconnectDelayMs(failureCount) {
  const exponent = Math.min(Math.max(0, failureCount), 4);
  return Math.min(1_000 * 2 ** exponent, 10_000);
}
