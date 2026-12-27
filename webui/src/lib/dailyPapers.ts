import { getConfig } from "@/lib/config";

export interface DailyPaperPreferences {
  topics: string[];
  query: string;
  limit: number;
  journals: string[];
  exclude: string[];
  days: number;
  deduplicate: boolean;
  enabled: boolean;
  time: string;
}

export interface DailyPaper {
  id: string;
  source_id: string;
  title: string;
  authors: string[];
  published: string;
  year: number | null;
  url: string;
  pdf_url: string;
  doi: string;
  arxiv_id: string;
  provider: string;
  journal?: string;
  journal_id?: string;
  categories: string[];
  abstract: string;
  title_zh?: string;
  abstract_zh?: string;
}

type PaperBrief = { key: string; abstract_count: number } & (
  | { status: "pending" | "insufficient" | "failed" | "unavailable" }
  | {
      status: "generated";
      summary: string;
      picks: { paper_id: string; finding: string; reason: string; evidence: string }[];
    }
);

export interface DailyPaperIssue {
  id: string;
  date: string;
  title: string;
  topics: string[];
  query: string;
  brief?: PaperBrief;
  fetched_at: string;
  papers: DailyPaper[];
}

export interface DailyPapersState {
  preferences: DailyPaperPreferences;
  issues: DailyPaperIssue[];
  next_run: string | null;
  records: DailyPaperRecord[];
  running: boolean;
}

export interface DailyPaperRecord {
  id: string;
  trigger: "scheduled" | "catchup" | "manual";
  status: "success" | "empty" | "partial" | "failed" | "running";
  started_at: string;
  finished_at: string | null;
  preferences: DailyPaperPreferences;
  sources: string[];
  errors: string[];
  issue_id: string | null;
  papers: Pick<DailyPaper, "id" | "title" | "url" | "journal">[];
  count: number;
  kb_sync?: { synced: number; skipped: number };
}

export const recordStatus = {
  success: "成功",
  empty: "无新论文",
  partial: "部分成功",
  failed: "失败",
  running: "推送中",
};

const beijingTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function paperTime(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : beijingTime.format(date).replaceAll("/", "-");
}

function apiBase(): { baseUrl: string; headers: Record<string, string> } {
  const cfg = getConfig();
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (cfg?.langsmithApiKey) {
    headers["X-Api-Key"] = cfg.langsmithApiKey;
  }
  return { baseUrl: "/be", headers };
}

export async function fetchDailyPapers(): Promise<DailyPapersState> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers`, {
    method: "GET",
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function fetchDailyPaperBrief(issueId: string, key: string, retry: boolean) {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/brief`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ issue_id: issueId, key, retry }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const result: PaperBrief | { status: "stale" } = await res.json();
  if (result.status === "stale" || result.key !== key) return { status: "stale" } as const;
  return result;
}

export async function refreshDailyPapers(
  body: Partial<DailyPaperPreferences> | { retry_id: string } = {},
): Promise<{ issue: DailyPaperIssue | null; record: DailyPaperRecord } & DailyPapersState> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/refresh`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return readDailyResponse(res);
}

export async function updateDailyPaperPreferences(
  body: Partial<DailyPaperPreferences>,
): Promise<DailyPapersState> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/preferences`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return readDailyResponse(res);
}

async function readDailyResponse(res: Response) {
  if (res.status === 409) {
    throw new Error("已有推送正在进行，请稍后再试。");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || data?.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function deleteDailyPaperIssue(
  issueId: string,
): Promise<{ status: string; issues: DailyPaperIssue[] }> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(
    `${baseUrl}/api/daily-papers/issues/${encodeURIComponent(issueId)}`,
    {
      method: "DELETE",
      headers,
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function translateDailyPaper(input: {
  issue_id: string;
  paper_id: string;
  title: string;
  abstract: string;
}): Promise<{ status: string; paper_id: string; title_zh: string; abstract_zh: string }> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/translate`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}
