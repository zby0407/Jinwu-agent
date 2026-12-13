export type ResearchMode = "explore" | "rigorous";

const KEY = "jw-research-mode";
const memory = new Map<string, ResearchMode>();

export function getResearchMode(threadId: string | null): ResearchMode {
  const key = threadId || "__new__";
  if (memory.has(key)) return memory.get(key)!;
  try {
    const modes = JSON.parse(localStorage.getItem(KEY) || "{}");
    return (modes?.[key] ?? memory.get("__new__") ?? modes?.__new__) === "rigorous" ? "rigorous" : "explore";
  } catch {
    return memory.get("__new__") ?? "explore";
  }
}

export function setResearchMode(threadId: string | null, mode: ResearchMode): void {
  memory.set(threadId || "__new__", mode);
  try {
    const modes = JSON.parse(localStorage.getItem(KEY) || "{}");
    localStorage.setItem(KEY, JSON.stringify({ ...modes, [threadId || "__new__"]: mode }));
  } catch { /* Storage may be unavailable in private browsing. */ }
}
