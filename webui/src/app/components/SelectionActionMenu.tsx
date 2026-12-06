"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, MessageSquarePlus, Quote, X } from "@/components/kubai-icons";
import { copyText } from "@/lib/clipboard";
import { normalizeSelectionText, truncateExcerpt } from "@/lib/chatFeedback";
import { useChatFeedback } from "@/app/components/ChatFeedbackContext";
import { toast } from "sonner";

interface SelectionActionMenuProps {
  /** Ref to the scroll container holding the chat message list. */
  containerRef: React.RefObject<HTMLElement | null>;
}

function getContainerElement(
  ref: React.RefObject<HTMLElement | null>
): HTMLElement | null {
  return (
    ref.current ??
    (typeof document !== "undefined"
      ? document.querySelector<HTMLElement>("[data-jw-chat-scroll-root='true']")
      : null)
  );
}

interface ActiveSelectionState {
  text: string;
  messageId?: string;
  top: number;
  left: number;
  placement: "above" | "below";
}

function findAssistantScope(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  if (!el) return null;
  // Never trigger inside interactive form controls or buttons
  if (
    el.closest(
      "input, textarea, select, [contenteditable='true'], [data-jw-selection-popover]"
    )
  ) {
    return null;
  }
  return el.closest<HTMLElement>("[data-jw-assistant-selectable='true']");
}

export function SelectionActionMenu({
  containerRef,
}: SelectionActionMenuProps) {
  const feedback = useChatFeedback();
  const [selectionState, setSelectionState] =
    useState<ActiveSelectionState | null>(null);
  const [mode, setMode] = useState<"toolbar" | "annotate">("toolbar");
  const [comment, setComment] = useState("");
  const [copied, setCopied] = useState(false);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const openScrollTopRef = useRef<number | null>(null);
  const interactingWithPopoverRef = useRef(false);
  const openedAtRef = useRef(0);

  const dismiss = useCallback(() => {
    setSelectionState(null);
    setMode("toolbar");
    setComment("");
    setCopied(false);
  }, []);

  const readCurrentSelection = useCallback(() => {
    if (modeRef.current === "annotate") return;
    const container = getContainerElement(containerRef);
    if (!container) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionState(null);
      return;
    }

    const rawText = sel.toString();
    const text = normalizeSelectionText(rawText);
    if (!text) {
      setSelectionState(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const startScope = findAssistantScope(range.startContainer);
    const endScope = findAssistantScope(range.endContainer);
    const commonScope = findAssistantScope(range.commonAncestorContainer);
    const scope = commonScope || (startScope && endScope ? startScope : null);
    if (!scope || !container.contains(scope)) {
      setSelectionState(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionState(null);
      return;
    }

    const margin = 12;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const desiredLeft = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      140,
      Math.min(Math.max(140, viewportW - 140), desiredLeft)
    );
    const showAbove = rect.top > 68 && rect.top <= viewportH;
    const rawTop = showAbove ? rect.top - margin : rect.bottom + margin;
    const top = showAbove
      ? Math.max(48, Math.min(viewportH - 12, rawTop))
      : Math.max(12, Math.min(viewportH - 56, rawTop));
    const messageId =
      scope.closest<HTMLElement>("[data-message-id]")?.dataset.messageId ||
      scope.dataset.messageId;

    setCopied(false);
    openScrollTopRef.current = container.scrollTop;
    openedAtRef.current = Date.now();
    setSelectionState({
      text,
      messageId,
      top,
      left: clampedLeft,
      placement: showAbove ? "above" : "below",
    });
  }, [containerRef]);

  useEffect(() => {
    let rafId = 0;
    const scheduleRead = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => readCurrentSelection());
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (
        popoverRef.current &&
        event.target instanceof Node &&
        popoverRef.current.contains(event.target)
      ) {
        return;
      }
      scheduleRead();
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismiss();
        return;
      }
      if (event.shiftKey) {
        scheduleRead();
      }
    };

    const handleSelectionChange = () => {
      if (modeRef.current === "annotate" || interactingWithPopoverRef.current) {
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionState(null);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (
        popoverRef.current &&
        event.target instanceof Node &&
        popoverRef.current.contains(event.target)
      ) {
        return;
      }
      if (modeRef.current === "annotate") {
        dismiss();
      }
    };

    const container = getContainerElement(containerRef);
    const handleScroll = (event: Event) => {
      if (modeRef.current !== "toolbar") return;
      if (Date.now() - openedAtRef.current < 400) return;
      const target = event.target;
      if (
        target instanceof Node &&
        popoverRef.current &&
        popoverRef.current.contains(target)
      ) {
        return;
      }
      const el = getContainerElement(containerRef);
      if (
        el &&
        openScrollTopRef.current !== null &&
        Math.abs(el.scrollTop - openScrollTopRef.current) < 24
      ) {
        return;
      }
      setSelectionState(null);
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("pointerdown", handlePointerDown);
    container?.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
      document.removeEventListener("pointerdown", handlePointerDown);
      container?.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [containerRef, dismiss, readCurrentSelection]);

  useEffect(() => {
    if (mode === "annotate") {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [mode]);

  const handleCopy = useCallback(async () => {
    if (!selectionState) return;
    const ok = await copyText(selectionState.text);
    if (ok) {
      setCopied(true);
      toast.success("已复制选中文本");
      setTimeout(() => {
        dismiss();
      }, 650);
    } else {
      toast.error("无法复制到剪贴板");
    }
  }, [dismiss, selectionState]);

  const handleQuote = useCallback(() => {
    if (!selectionState || !feedback) return;
    feedback.addQuote(selectionState.text, selectionState.messageId);
    window.getSelection()?.removeAllRanges();
    toast.success("已添加到引用");
    dismiss();
  }, [dismiss, feedback, selectionState]);

  const handleStartAnnotate = useCallback(() => {
    if (!selectionState) return;
    setMode("annotate");
    setComment("");
  }, [selectionState]);

  const handleSubmitAnnotation = useCallback(() => {
    if (!selectionState || !feedback) return;
    const trimmed = comment.trim();
    if (!trimmed) return;
    feedback.addTextAnnotation(
      selectionState.text,
      trimmed,
      selectionState.messageId
    );
    window.getSelection()?.removeAllRanges();
    toast.success("已加入待发批注");
    dismiss();
  }, [comment, dismiss, feedback, selectionState]);

  if (!selectionState || !feedback || typeof document === "undefined") {
    return null;
  }

  const transform =
    selectionState.placement === "above"
      ? "translate(-50%, -100%)"
      : "translate(-50%, 0)";

  return createPortal(
    <div
      ref={popoverRef}
      data-jw-selection-popover="true"
      role="dialog"
      aria-label={mode === "annotate" ? "添加文本批注" : "选中文本操作"}
      style={{
        position: "fixed",
        top: selectionState.top,
        left: selectionState.left,
        transform,
        zIndex: 60,
      }}
      onMouseDown={(event) => {
        // Keep selection intact when clicking toolbar buttons; allow focus inside textarea in annotate mode.
        if (mode === "toolbar") {
          interactingWithPopoverRef.current = true;
          event.preventDefault();
          setTimeout(() => {
            interactingWithPopoverRef.current = false;
          }, 150);
        }
      }}
      onPointerDown={(event) => {
        if (mode === "toolbar") {
          interactingWithPopoverRef.current = true;
          event.preventDefault();
          setTimeout(() => {
            interactingWithPopoverRef.current = false;
          }, 150);
        }
      }}
      className="pointer-events-auto"
    >
      {mode === "toolbar" ? (
        <div className="flex items-center gap-0.5 rounded-full border border-border bg-popover/95 px-1.5 py-1 text-xs text-popover-foreground shadow-lg backdrop-blur-md">
          <button
            type="button"
            onClick={() => void handleCopy()}
            data-jw-selection-action="copy"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copied ? (
              <Check className="size-3.5 text-[var(--color-success)]" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={handleQuote}
            data-jw-selection-action="quote"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Quote className="size-3.5" aria-hidden="true" />
            <span>引用</span>
          </button>
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={handleStartAnnotate}
            data-jw-selection-action="annotate"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-[var(--brand)] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MessageSquarePlus className="size-3.5" aria-hidden="true" />
            <span>批注</span>
          </button>
        </div>
      ) : (
        <div className="w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                针对选中片段添加批注
              </div>
              <p className="mt-1 line-clamp-2 rounded-md border-l-2 border-[var(--brand)] bg-muted/60 px-2 py-1 text-xs text-foreground">
                {truncateExcerpt(selectionState.text, 140)}
              </p>
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="关闭批注输入框"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <textarea
            ref={inputRef}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                event.preventDefault();
                dismiss();
              } else if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey || !event.shiftKey)
              ) {
                event.preventDefault();
                handleSubmitAnnotation();
              }
            }}
            rows={2}
            placeholder="输入修改意见或批注（Enter 添加，Shift+Enter 换行）…"
            aria-label="批注内容"
            className="w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-[var(--brand)] focus:ring-2 focus:ring-[var(--brand)]/20"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              支持连续添加多条批注后统一交还 Agent
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={dismiss}
                className="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSubmitAnnotation}
                disabled={!comment.trim()}
                data-jw-annotation-submit="true"
                className="rounded-md bg-[var(--brand-solid)] px-2.5 py-1 text-xs font-medium text-[var(--brand-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                添加批注
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
