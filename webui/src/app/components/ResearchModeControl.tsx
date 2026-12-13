"use client";

import { useEffect, useRef, useState } from "react";
import { getConfig } from "@/lib/config";
import { getResearchMode, setResearchMode, type ResearchMode } from "@/lib/researchMode";
import { toast } from "sonner";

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

export function ResearchModeControl({ threadId, busy }: { threadId: string | null; busy: boolean }) {
  const [mode, setMode] = useState<ResearchMode>(() => getResearchMode(threadId));
  const [review, setReview] = useState<Review | null>(null);
  const [saving, setSaving] = useState(false);
  const [queuedId, setQueuedId] = useState<string | null>(null);
  const preferenceRevision = useRef(0);
  const base = (getConfig()?.deploymentUrl || "/be").replace(/\/+$/, "");

  useEffect(() => {
    setMode(getResearchMode(threadId));
    setReview(null);
    if (!threadId) return;
    let cancelled = false;
    let initialized = false;
    const revision = preferenceRevision.current;
    const refresh = async () => {
      try {
        const response = await fetch(`${base}/api/codex/threads/${encodeURIComponent(threadId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const snapshot = await response.json();
        if (cancelled) return;
        setReview(snapshot.researchReview || null);
        if (!initialized && revision === preferenceRevision.current) {
          const savedMode = snapshot.thread?.researchMode;
          if (savedMode === "explore" || savedMode === "rigorous") {
            setResearchMode(threadId, savedMode);
            setMode(savedMode);
          }
          initialized = true;
        }
      } catch { /* The next refresh recovers a transient disconnect. */ }
    };
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [base, threadId]);

  const changeMode = async (next: ResearchMode) => {
    const previous = mode;
    preferenceRevision.current += 1;
    setResearchMode(threadId, next);
    setMode(next);
    setSaving(true);
    try {
      if (threadId) {
        const response = await fetch(`${base}/api/codex/threads/${encodeURIComponent(threadId)}/metadata`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ researchMode: next }),
        });
        if (!response.ok) throw new Error("科研模式保存失败，请重试。");
      }
      setResearchMode(null, next);
    } catch (error) {
      setResearchMode(threadId, previous);
      setMode(previous);
      toast.error(error instanceof Error ? error.message : "科研模式保存失败。");
    }
    finally { setSaving(false); }
  };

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

  return <div className="px-2 pb-2" data-testid="research-mode">
    {review && <section aria-label="独立复核证据" className="mb-2 max-h-64 overflow-auto rounded-xl border border-border bg-muted/30 p-3 text-xs">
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
    </section>}
    <div role="group" aria-label="科研模式" className="inline-flex rounded-full border border-border bg-muted/40 p-0.5 text-xs">
      {([ ["explore", "自由探索"], ["rigorous", "严谨定论"] ] as const).map(([value, label]) => <button
        key={value} type="button" aria-pressed={mode === value} disabled={busy || saving}
        onClick={() => void changeMode(value)}
        title={value === "explore" ? "全工具开放，自动批准" : "交付前自动独立盲审与隔离复算"}
        className={`rounded-full px-3 py-1.5 transition-colors disabled:opacity-50 ${mode === value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
      >{label}</button>)}
    </div>
  </div>;
}
