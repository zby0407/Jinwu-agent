"use client";

import { useEffect, useRef, useState } from "react";
import {
  Archive,
  Check,
  LoaderCircle as Loader2,
} from "@/components/kubai-icons";
import { assistantWikiCandidatePayload } from "@/lib/assistantMessageActions";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export function AssistantWikiIngestButton({
  threadId,
  messageId,
  text,
  disabled = false,
}: {
  threadId: string | null;
  messageId: string;
  text: string;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle"
  );
  const [savedId, setSavedId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleIngest = async () => {
    if (busyRef.current || status === "saved" || !text.trim()) return;
    busyRef.current = true;
    setStatus("saving");
    try {
      const response = await fetch("/be/api/kb/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          assistantWikiCandidatePayload(threadId, messageId, text)
        ),
      });
      const data = (await response.json().catch(() => ({}))) as {
        entry?: { id?: string };
      };
      if (!response.ok) throw new Error("Could not create Wiki candidate.");
      window.dispatchEvent(new CustomEvent("jw:kb-updated"));
      if (!mountedRef.current) return;
      setSavedId(data.entry?.id ?? null);
      setStatus("saved");
    } catch {
      if (!mountedRef.current) return;
      setStatus("error");
      toast.error("沉淀失败，请稍后重试。");
    } finally {
      busyRef.current = false;
    }
  };

  const label =
    status === "saved"
      ? "已沉淀到 LLM Wiki 候选"
      : status === "error"
        ? "沉淀失败，点击重试"
        : "沉淀到 LLM Wiki";

  return (
    <>
      <button
        type="button"
        onClick={() => void handleIngest()}
        disabled={disabled || status === "saving" || status === "saved"}
        aria-label={label}
        title={status === "saved" && savedId ? `${label}（${savedId}）` : label}
        className={cn(
          "inline-flex items-center rounded p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40",
          status === "saved" && "text-[var(--color-success)]",
          status === "error" && "text-destructive"
        )}
      >
        {status === "saving" ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : status === "saved" ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Archive className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {status === "saved"
          ? "已提交为 LLM Wiki 候选，等待审阅"
          : status === "error"
            ? "沉淀失败，可重试"
            : status === "saving"
              ? "正在提交 LLM Wiki 候选"
              : ""}
      </span>
    </>
  );
}
