"use client";

import { useId, useRef, useState } from "react";
import {
  GitBranch,
  LoaderCircle as Loader2,
} from "@/components/kubai-icons";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export function AssistantForkButton({
  messageId,
  onFork,
  disabled = false,
  disabledReason,
}: {
  messageId: string;
  onFork?: (messageId: string) => Promise<boolean | void> | boolean | void;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [pending, setPending] = useState(false);
  const busyRef = useRef(false);
  const reasonId = useId();
  const reason = disabled ? disabledReason || "当前不能分叉此会话。" : "";

  const handleFork = async () => {
    if (busyRef.current || disabled || !onFork) return;
    busyRef.current = true;
    setPending(true);
    try {
      const switched = await onFork(messageId);
      toast.success(
        switched === false
          ? "分叉会话已创建；你已切换会话，页面未自动跳转。"
          : "已分叉并切换到新会话。"
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "分叉会话失败。"
      );
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleFork()}
        disabled={disabled || pending || !onFork}
        aria-label={pending ? "正在分叉对话" : "从此回复分叉对话"}
        aria-describedby={reason ? reasonId : undefined}
        title={disabled ? reason : "从此回复分叉对话"}
        className={cn(
          "inline-flex items-center rounded p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
        )}
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <GitBranch className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  );
}
