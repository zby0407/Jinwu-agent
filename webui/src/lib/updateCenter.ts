import { kbGet, kbSend } from "@/lib/knowledgeBase";

/** Client for the backend update center (`/api/update-center/*`). */

export type UpdateKind = "data" | "literature";

export interface UpdateCenterItem {
  id: string;
  title?: string;
  status:
    | "pending"
    | "running"
    | "updated"
    | "unchanged"
    | "ok"
    | "partial"
    | "failed"
    | "skipped"
    | string;
  message?: string;
  started_at?: string;
  finished_at?: string;
  result_count?: number;
  new_source_count?: number;
  new_family_count?: number;
  bytes?: number;
  sha256?: string;
  [key: string]: unknown;
}

export interface UpdateCenterRun {
  run_id: string;
  kind: UpdateKind;
  trigger: "manual" | "automatic" | string;
  started_at: string;
  finished_at?: string;
  status: "ok" | "partial" | "error" | "busy" | string;
  summary: {
    message?: string;
    total_items?: number;
    updated_count?: number;
    unchanged_count?: number;
    failed_count?: number;
    skipped_count?: number;
    ok_count?: number;
    partial_count?: number;
    result_count?: number;
    new_source_count?: number;
    new_family_count?: number;
    [key: string]: unknown;
  };
  items: UpdateCenterItem[];
}

export interface UpdateCenterServiceState {
  kind: UpdateKind;
  is_running: boolean;
  running: {
    run_id: string;
    kind: UpdateKind;
    trigger: string;
    started_at: string;
    current_item: string | null;
    completed_items: number;
    total_items: number;
    items: UpdateCenterItem[];
    message?: string;
  } | null;
  last_run: UpdateCenterRun | null;
  history: UpdateCenterRun[];
  auto_update: {
    enabled: boolean;
    scheduler_enabled: boolean;
    frequency: "daily" | string;
    hour_utc: number;
    due_now: boolean;
    next_due_at: string | null;
  };
}

export interface UpdateCenterStatus {
  status: "ok" | string;
  schema_version: string;
  generated_at: string;
  data: UpdateCenterServiceState;
  literature: UpdateCenterServiceState;
}

export async function fetchUpdateCenterStatus(): Promise<UpdateCenterStatus> {
  return kbGet<UpdateCenterStatus>("/api/update-center/status");
}

export async function startUpdateCenterRefresh(
  kind: UpdateKind,
  itemIds?: string[]
): Promise<{
  status: "ok" | string;
  outcome: "started" | "already_running" | string;
  update: UpdateCenterServiceState;
}> {
  const key = kind === "data" ? "dataset_ids" : "feed_ids";
  return kbSend(`/api/update-center/${kind}/refresh`, "POST", {
    [key]: itemIds ?? [],
  });
}
