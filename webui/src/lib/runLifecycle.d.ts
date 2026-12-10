export function isTerminalRunStatus(status: string): boolean;
export function resumableRunStorageKey(threadId: string): string;
export function isSubAgentRunning(
  status: string | undefined,
  isLoading: boolean
): boolean;
export function isActiveRunStatus(status: string): boolean;
export function streamReconnectDelayMs(failureCount: number): number;
