"use client";

import type { ActionRequest } from "@/app/types/types";
import { Button } from "@/components/ui/button";

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function approvalSummary(request: ActionRequest): { title: string; detail: string } {
  const args = (request.args || {}) as Record<string, unknown>;
  if (request.name === "execCommandApproval") {
    return {
      title: "命令执行需要批准",
      detail: text(args.command) || text(args.cmd) || JSON.stringify(args, null, 2),
    };
  }
  if (request.name === "applyPatchApproval") {
    return {
      title: "文件修改需要批准",
      detail: text(args.reason) || JSON.stringify(args.changes ?? args, null, 2),
    };
  }
  return {
    title: "操作需要批准",
    detail: text(args.reason) || JSON.stringify(args, null, 2),
  };
}

export function CodexApprovalCard({
  requests,
  isLoading,
  onDecision,
}: {
  requests: ActionRequest[];
  isLoading?: boolean;
  onDecision: (approvalId: string, decision: "accept" | "decline") => void;
}) {
  if (requests.length === 0) return null;
  return (
    <div className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 shadow-sm">
      <div className="mb-3 text-sm font-medium text-foreground">等待手动批准</div>
      <div className="space-y-3">
        {requests.map((request, index) => {
          const summary = approvalSummary(request);
          const approvalId = typeof request.id === "string" ? request.id : "";
          return (
            <div key={approvalId || `${request.name}-${index}`} className="rounded-xl border border-border bg-background/80 p-3">
              <div className="text-sm font-medium text-foreground">{summary.title}</div>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">
                {summary.detail}
              </pre>
              <div className="mt-3 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isLoading || !approvalId}
                  onClick={() => onDecision(approvalId, "decline")}
                >
                  拒绝
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isLoading || !approvalId}
                  className="bg-green-600 text-white hover:bg-green-700"
                  onClick={() => onDecision(approvalId, "accept")}
                >
                  批准
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
