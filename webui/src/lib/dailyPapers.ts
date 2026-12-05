import { getConfig } from "@/lib/config";

export interface DailyPaperPreferences {
  topics: string[];
  query: string;
  limit: number;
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
  categories: string[];
  abstract: string;
  title_zh?: string;
  abstract_zh?: string;
}

export interface DailyPaperIssue {
  id: string;
  date: string;
  title: string;
  topics: string[];
  query: string;
  ai_brief?: string;
  fetched_at: string;
  papers: DailyPaper[];
}

export interface DailyPapersState {
  preferences: DailyPaperPreferences;
  issues: DailyPaperIssue[];
}

function apiBase(): { baseUrl: string; headers: Record<string, string> } {
  const cfg = getConfig();
  const baseUrl = (cfg?.deploymentUrl || "/be").replace(/\/+$/, "");
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (cfg?.langsmithApiKey) {
    headers["X-Api-Key"] = cfg.langsmithApiKey;
  }
  return { baseUrl, headers };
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

export async function refreshDailyPapers(
  body: Partial<DailyPaperPreferences> = {},
): Promise<{ status: string; issue: DailyPaperIssue } & DailyPapersState> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/refresh`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export async function updateDailyPaperPreferences(
  body: Partial<DailyPaperPreferences>,
): Promise<{ status: string; preferences: DailyPaperPreferences }> {
  const { baseUrl, headers } = apiBase();
  const res = await fetch(`${baseUrl}/api/daily-papers/preferences`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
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
