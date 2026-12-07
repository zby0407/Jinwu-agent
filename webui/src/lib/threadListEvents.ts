export const THREADS_UPDATED_EVENT = "jw:threads-updated";

export function notifyThreadListUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(THREADS_UPDATED_EVENT));
  }
}
