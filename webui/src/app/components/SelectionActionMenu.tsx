"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, MessageSquarePlus, Quote, X } from "@/components/kubai-icons";
import { copyText } from "@/lib/clipboard";
import { normalizeSelectionText, stageFileFeedback, truncateExcerpt, type FileFeedbackSource } from "@/lib/chatFeedback";
import { useChatFeedback } from "@/app/components/ChatFeedbackContext";
import { toast } from "sonner";

interface SelectionActionMenuProps {
  /** Ref to the scroll container holding the chat message list. */
  containerRef: React.RefObject<HTMLElement | null>;
  fileSource?: FileFeedbackSource;
  onStaged?: () => void;
  onAnnotate?: (quote: string, range: Range) => void;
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
  range?: Range;
  text: string;
  messageId?: string;
  top: number;
  left: number;
  placement: "above" | "below";
}

function findSelectionScope(node: Node | null, selector: string): HTMLElement | null {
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
  return el.closest<HTMLElement>(selector);
}

export function SelectionActionMenu({
  containerRef,
  fileSource,
  onStaged,
  onAnnotate,
}: SelectionActionMenuProps) {
  const bounded = Boolean(fileSource || onAnnotate);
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
    const selector = onAnnotate ? "[data-jw-artifact-selectable]" : fileSource
      ? "[data-jw-file-selectable='true']"
      : "[data-jw-assistant-selectable='true']";
    const startScope = findSelectionScope(range.startContainer, selector);
    const endScope = findSelectionScope(range.endContainer, selector);
    const commonScope = findSelectionScope(range.commonAncestorContainer, selector);
    const scope = commonScope || (startScope && endScope ? startScope : null);
    if (onAnnotate && (!startScope || startScope !== endScope || !container.contains(startScope) ||
      Array.from(startScope.querySelectorAll("button, .art-files, [role=status]")).some(node => range.intersectsNode(node)))) {
      setSelectionState(null);
      return;
    }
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
    const containerTop = bounded ? Math.max(0, container.getBoundingClientRect().top) : 0;
    const showAbove = rect.top > containerTop + 68 && rect.top <= viewportH;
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
      range: onAnnotate ? range.cloneRange() : undefined,
      text,
      messageId,
      top,
      left: clampedLeft,
      placement: showAbove ? "above" : "below",
    });
  }, [containerRef, fileSource, bounded, onAnnotate]);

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
      } else if (bounded) {
        scheduleRead();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (fileSource && event.target instanceof Element && event.target.closest("[data-markdown-reading-toggle]")) return;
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
    const observer = bounded && container ? new ResizeObserver(() => {
      if (modeRef.current === "annotate") setSelectionState(previous => previous ? { ...previous } : previous);
    }) : null;
    if (container) observer?.observe(container);
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && popoverRef.current?.contains(event.target)) return;
      if (modeRef.current !== "toolbar") {
        if (fileSource && event.type === "resize") {
          setSelectionState(previous => previous ? { ...previous } : previous);
        }
        return;
      }
      if (bounded) {
        dismiss();
        return;
      }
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
    document.addEventListener("touchend", scheduleRead);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("selectionchange", handleSelectionChange);
    document.addEventListener("pointerdown", handlePointerDown);
    container?.addEventListener("scroll", handleScroll, { passive: true, capture: true });
    window.addEventListener("resize", handleScroll);

    return () => {
      cancelAnimationFrame(rafId);
      observer?.disconnect();
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("touchend", scheduleRead);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("selectionchange", handleSelectionChange);
      document.removeEventListener("pointerdown", handlePointerDown);
      container?.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [containerRef, dismiss, bounded, fileSource, readCurrentSelection]);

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
    if (!selectionState) return;
    if (fileSource) {
      if (!stageFileFeedback({ ...fileSource, quote: selectionState.text })) {
        toast.error("请先打开对应会话的输入框");
        return;
      }
      onStaged?.();
    } else {
      if (!feedback) return;
      feedback.addQuote(selectionState.text, selectionState.messageId);
    }
    window.getSelection()?.removeAllRanges();
    toast.success(fileSource ? "文件引用已放入输入框" : "已添加到引用");
    dismiss();
  }, [dismiss, feedback, fileSource, onStaged, selectionState]);

  const handleStartAnnotate = useCallback(() => {
    if (!selectionState) return;
    if (onAnnotate && selectionState.range) {
      // This toolbar closes immediately. Allow a new selection even within
      // the pointer-down grace period used to keep the toolbar open.
      interactingWithPopoverRef.current = false;
      onAnnotate(selectionState.text, selectionState.range);
      window.getSelection()?.removeAllRanges();
      dismiss();
      return;
    }
    setMode("annotate");
    setComment("");
  }, [dismiss, onAnnotate, selectionState]);

  const handleSubmitAnnotation = useCallback(() => {
    if (!selectionState) return;
    const trimmed = comment.trim();
    if (!trimmed) return;
    if (fileSource) {
      if (!stageFileFeedback({ ...fileSource, quote: selectionState.text, comment: trimmed })) {
        toast.error("请先打开对应会话的输入框");
        return;
      }
      onStaged?.();
    } else {
      if (!feedback) return;
      feedback.addTextAnnotation(selectionState.text, trimmed, selectionState.messageId);
    }
    window.getSelection()?.removeAllRanges();
    toast.success(fileSource ? "文件批注已放入输入框" : "已加入待发批注");
    dismiss();
  }, [comment, dismiss, feedback, fileSource, onStaged, selectionState]);

  if (!selectionState || (!feedback && !bounded) || typeof document === "undefined") {
    return null;
  }

  const transform =
    mode !== "annotate" && selectionState.placement === "above"
      ? "translate(-50%, -100%)"
      : "translate(-50%, 0)";
  const fileBounds = bounded ? containerRef.current?.getBoundingClientRect() : null;
  const bounds = {
    left: Math.max(0, fileBounds?.left ?? 0),
    right: Math.min(window.innerWidth, fileBounds?.right ?? window.innerWidth),
    top: Math.max(0, fileBounds?.top ?? 0),
    bottom: Math.min(window.innerHeight, fileBounds?.bottom ?? window.innerHeight),
  };
  const annotationWidth = Math.min(352, bounds.right - bounds.left - 32);
  const toolbarWidth = Math.min(onAnnotate ? 184 : 280, bounds.right - bounds.left - 32);
  const compactFileToolbar = Boolean(fileBounds && bounds.right - bounds.left < 240);
  const halfWidth = mode === "annotate" ? annotationWidth / 2 : toolbarWidth / 2;
  const left = Math.max(bounds.left + halfWidth + 16, Math.min(bounds.right - halfWidth - 16, selectionState.left));
  const top = mode === "annotate"
    ? Math.max(bounds.top + 12, Math.min(bounds.bottom - 300, selectionState.top - 100))
    : Math.max(bounds.top + (selectionState.placement === "above" ? 48 : 12), Math.min(bounds.bottom - 48, selectionState.top));

  return createPortal(
    <div
      ref={popoverRef}
      data-jw-selection-popover="true"
      role="dialog"
      aria-label={mode === "annotate" ? "添加文本批注" : "选中文本操作"}
      style={{
        position: fileBounds ? "absolute" : "fixed",
        top: top - (fileBounds?.top ?? 0),
        left: left - (fileBounds?.left ?? 0),
        width: mode === "toolbar" ? "max-content" : undefined,
        maxWidth: mode === "toolbar" ? toolbarWidth : undefined,
        transform,
        zIndex: 60,
      }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        getContainerElement(containerRef)?.focus({ preventScroll: true });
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
        <div className="flex flex-wrap items-center justify-center gap-0.5 rounded-full border border-border bg-popover/95 px-1.5 py-1 text-xs text-popover-foreground shadow-lg backdrop-blur-md">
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
            <span className={compactFileToolbar ? "sr-only" : undefined}>{copied ? "已复制" : "复制"}</span>
          </button>
          {!onAnnotate && <>
            <span className="h-3.5 w-px bg-border" aria-hidden="true" />
            <button
              type="button"
              onClick={handleQuote}
              data-jw-selection-action="quote"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Quote className="size-3.5" aria-hidden="true" />
              <span className={compactFileToolbar ? "sr-only" : undefined}>引用</span>
            </button>
          </>}
          <span className="h-3.5 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={handleStartAnnotate}
            data-jw-selection-action="annotate"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-[var(--brand)] transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MessageSquarePlus className="size-3.5" aria-hidden="true" />
            <span className={compactFileToolbar ? "sr-only" : undefined}>批注</span>
          </button>
        </div>
      ) : (
        <div
          className="overflow-y-auto rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
          style={{ width: annotationWidth, maxHeight: bounds.bottom - bounds.top - 24 }}
        >
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-muted-foreground">
                {fileSource ? fileSource.path : "针对选中片段添加批注"}
              </div>
              <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-foreground">
                <span className="box-decoration-clone rounded-sm bg-muted/70 px-1 py-0.5">
                  {truncateExcerpt(selectionState.text, 140)}
                </span>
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
                event.stopPropagation();
                dismiss();
                getContainerElement(containerRef)?.focus({ preventScroll: true });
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {!fileSource && (
              <span className="text-[11px] text-muted-foreground">
                支持连续添加多条批注后统一交还 Agent
              </span>
            )}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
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
                {fileSource ? "放入输入框" : "添加批注"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    bounded ? containerRef.current ?? document.body : document.body
  );
}
