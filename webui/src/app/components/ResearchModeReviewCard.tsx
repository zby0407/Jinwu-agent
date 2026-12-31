"use client";

import { useEffect, useState } from "react";
import { getConfig } from "@/lib/config";
import { setResearchMode } from "@/lib/researchMode";
import { toast } from "sonner";
import { ResearchJobs, type ResearchJob } from "./ResearchJobs";

interface Review {
  review_id: string;
  status: string;
  level?: string;
  error?: string;
  question?: string;
  critic_id?: string;
  limitation?: string;
  report?: {
    verdict: string;
    evidence_grade: string;
    claim_checks?: Array<{ claim: string; source_refs: string[]; recomputed_value: unknown; rationale: string }>;
    issues?: unknown[];
    counterevidence?: unknown[];
    probes?: unknown[];
  };
  recalculations?: unknown[];
}

/**
 * Shows the rigorous-mode independent review receipt for the current thread:
 * polls the thread snapshot, keeps the locally persisted mode in sync with the
 * server's thread metadata, and offers one-click Wiki ingestion. The mode
 * selection itself lives in 设置 → 模型管理 → 会话偏好
 * (ResearchModeSettings); this card only surfaces the evidence.
 */
export function ResearchModeReviewCard({ threadId }: { threadId: string | null }) {
  const [jobs, setJobs] = useState<ResearchJob[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [saving, setSaving] = useState(false);
  const [queuedId, setQueuedId] = useState<string | null>(null);
  const base = (getConfig()?.deploymentUrl || "/be").replace(/\/+$/, "");

  useEffect(() => {
    setReview(null);
    setJobs([]);
    if (!threadId) return;
    let cancelled = false;
    let initialized = false;
    const refresh = async () => {
      try {
        const response = await fetch(`${base}/api/codex/threads/${encodeURIComponent(threadId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const snapshot = await response.json();
        if (cancelled) return;
        setReview(snapshot.researchReview || null);
        setJobs(Array.isArray(snapshot.researchJobs) ? snapshot.researchJobs : []);
        if (!initialized) {
          const savedMode = snapshot.thread?.researchMode;
          if (savedMode === "explore" || savedMode === "rigorous") setResearchMode(threadId, savedMode);
          initialized = true;
        }
      } catch { /* The next refresh recovers a transient disconnect. */ }
    };
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [base, threadId]);

  const saveWiki = async () => {
    if (!review?.report) return;
    setSaving(true);
    try {
      const form = new FormData();
      const markdown = `# 科研独立复核\n\n${review.question || ""}\n\n证据等级：${review.level}\n\n会话：${threadId}\n\n复核回执：${review.review_id}\n\n\`\`\`json\n${JSON.stringify(review, null, 2)}\n\`\`\`\n`;
      form.append("files", new Blob([markdown], { type: "text/markdown" }), `review-${review.review_id}.md`);
      const response = await fetch(`${base}/api/kb/upload`, { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok || result.status !== "accepted") throw new Error(result.error || "Wiki 入库失败。");
      setQueuedId(review.review_id);
      toast.success("已提交 Wiki 入库，处理结果将在工作台消息中通知。");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Wiki 入库失败。"); }
    finally { setSaving(false); }
  };

  const activity = threadId && <ResearchJobs threadId={threadId} jobs={jobs} />;
  if (!review) return activity;
  return <>{activity}<section aria-label="独立复核证据" data-testid="research-review" className="mx-2 mb-2 max-h-64 overflow-auto rounded-xl border border-border bg-muted/30 p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-sm">独立复核 · {review.level || (review.status === "pending" ? "等待最终结论" : "复核中")}</strong>
      {review.report && <button type="button" onClick={() => void saveWiki()} disabled={saving || queuedId === review.review_id} className="rounded-md border border-border px-2 py-1 disabled:opacity-50">
        {queuedId === review.review_id ? "已提交 Wiki 入库" : "一键入库 Wiki"}
      </button>}
    </div>
    {review.error && <p className="mt-2 text-destructive">{review.error}</p>}
    {review.limitation && <p className="mt-2 text-muted-foreground">{review.limitation}</p>}
    {review.report && <>
      <p className="mt-1 text-muted-foreground">critic {review.report.verdict} · 原始等级 {review.report.evidence_grade}</p>
      {(Array.isArray(review.report.claim_checks) ? review.report.claim_checks : []).map((check, index) => <div className="mt-2 border-t border-border pt-2" key={index}>
        <p className="font-medium">{check.claim}</p>
        <p>复算值 {JSON.stringify(check.recomputed_value) ?? "未提供"} · {check.rationale}</p>
        <p className="mt-1 break-all text-muted-foreground">来源 {Array.isArray(check.source_refs) ? check.source_refs.join(" · ") : String(check.source_refs || "未提供")}</p>
      </div>)}
      <details className="mt-2"><summary className="cursor-pointer">完整报告、反证与复算溯源</summary><pre className="mt-2 whitespace-pre-wrap break-all">{JSON.stringify(review, null, 2)}</pre></details>
    </>}
  </section></>;
}
