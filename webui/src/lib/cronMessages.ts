import { getConfig } from "@/lib/config";

export interface CronDeliverable {
  name: string;
  size: number;
  modifiedAt: string;
}

export interface CronMessage {
  runId: string;
  jobId: string | null;
  jobName: string;
  jobArchived: boolean;
  trigger: string;
  status: "completed" | "failed" | "running" | "unknown";
  startedAt: string | null;
  completedAt: string | null;
  feedback: string;
  deliverables: CronDeliverable[];
}

function base(): string {
  const cfg = getConfig();
  return (cfg?.deploymentUrl ?? "").replace(/\/$/, "");
}

export async function fetchCronMessages(): Promise<CronMessage[]> {
  const response = await fetch(`${base()}/api/cron/messages?limit=20`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`cron messages ${response.status}`);
  const payload = (await response.json()) as { messages?: CronMessage[] };
  return payload.messages ?? [];
}

export function cronRunFileUrl(runId: string, path: string, download = false): string {
  const params = new URLSearchParams({ path });
  if (download) params.set("download", "1");
  return `${base()}/api/cron/runs/${encodeURIComponent(runId)}/file?${params}`;
}

export async function fetchCronRunFileText(runId: string, path: string): Promise<string> {
  const response = await fetch(cronRunFileUrl(runId, path), { cache: "no-store" });
  if (!response.ok) throw new Error(`run file ${response.status}`);
  return response.text();
}
