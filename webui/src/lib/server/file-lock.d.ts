export function withFileLock<T>(path: string, fn: () => Promise<T>): Promise<T>;

export function joinThreadScope<T extends object>(
  record: T,
  threadId: string
): T & { thread_ids: string[] };
