export type RunProgressPhase = "model" | "tool";
export type RunProgressStatus = "started" | "heartbeat" | "completed" | "failed";

export interface RunProgressEvent {
  type: "jw.run_progress";
  schema: 1;
  phase: RunProgressPhase;
  status: RunProgressStatus;
  operationId: string;
  elapsedMs: number;
  emittedAtMs: number;
  modelName?: string;
  toolName?: string;
  toolCallId?: string;
  subagentType?: string;
}

export interface ActiveRunProgress {
  key: string;
  namespace: string;
  phase: RunProgressPhase;
  operationId: string;
  elapsedMs: number;
  emittedAtMs: number;
  updatedAtMs: number;
  lastEventStatus: "started" | "heartbeat";
  modelName?: string;
  toolName?: string;
  toolCallId?: string;
  subagentType?: string;
}

export function parseRunProgressEvent(data: unknown): RunProgressEvent | null;
export function runProgressKey(event: RunProgressEvent, namespace: string): string;
export function applyRunProgressEvent(
  active: Record<string, ActiveRunProgress>,
  data: unknown,
  options?: { namespace?: string; receivedAtMs?: number }
): Record<string, ActiveRunProgress>;
export function activeRunProgressList(
  active: Record<string, ActiveRunProgress>
): ActiveRunProgress[];
export function choosePrimaryProgress(
  operations: ActiveRunProgress[]
): ActiveRunProgress | null;
export function progressElapsedNow(
  operation: ActiveRunProgress,
  nowMs: number
): number;
export function progressHeartbeatAgeMs(
  operation: ActiveRunProgress,
  nowMs: number
): number;
export function formatElapsedMs(elapsedMs: number): string;
export function runProgressLabel(operation: ActiveRunProgress): string;
