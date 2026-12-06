"use client";

import React, { useState } from "react";
import { Check, Image as ImageIcon, MessageSquareText, Pencil, Quote, Send, Trash as Trash2, X } from "@/components/kubai-icons";
import { useChatFeedback } from "@/app/components/ChatFeedbackContext";
import { truncateExcerpt } from "@/lib/chatFeedback";
import { toast } from "sonner";

interface PendingAnnotationsBarProps {
  /** Whether the send button should be disabled (e.g. pending interrupt or uploading). */
  sendDisabled?: boolean;
  /** Current composer text so the user knows extra instructions are included. */
  composerText?: string;
}

export function PendingAnnotationsBar({
  sendDisabled = false,
  composerText = "",
}: PendingAnnotationsBarProps) {
  const feedback = useChatFeedback();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");

  if (!feedback) return null;
  const {
    quotes,
    textAnnotations,
    imageFeedbacks,
    removeQuote,
    updateTextAnnotation,
    removeTextAnnotation,
    removeImageFeedback,
    clearAllFeedback,
    submitFeedbackNow,
  } = feedback;

  const totalFeedback =
    quotes.length + textAnnotations.length + imageFeedbacks.length;
  if (totalFeedback === 0) return null;

  const hasAnnotations =
    textAnnotations.length > 0 || imageFeedbacks.length > 0;

  return (
    <div
      data-jw-pending-feedback-bar="true"
      aria-label="待发送的引用与批注"
      className="flex flex-col gap-2 border-b border-border bg-muted/25 px-3 py-2.5 text-xs"
    >
      {/* Quotes strip */}
      {quotes.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {quotes.map((quote) => (
            <div
              key={quote.id}
              data-jw-pending-quote="true"
              className="flex items-start gap-2 rounded-lg border border-border/80 bg-background/80 px-2.5 py-1.5"
            >
              <Quote
                className="mt-0.5 size-3.5 shrink-0 text-[var(--brand)]"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 line-clamp-2 text-foreground/90">
                {truncateExcerpt(quote.text, 180)}
              </span>
              <button
                type="button"
                onClick={() => removeQuote(quote.id)}
                aria-label="移除引用"
                title="移除引用"
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Annotations header + batch actions */}
      {hasAnnotations && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <MessageSquareText
                className="size-3.5 text-[var(--brand)]"
                aria-hidden="true"
              />
              <span>
                待发批注（{textAnnotations.length + imageFeedbacks.length}）
              </span>
              <span className="font-normal text-muted-foreground">
                可在下方补充说明，或直接交还 Agent 修改
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={clearAllFeedback}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Trash2 className="size-3" aria-hidden="true" />
                清空
              </button>
              {submitFeedbackNow && (
                <button
                  type="button"
                  disabled={sendDisabled}
                  onClick={() => {
                    const result = submitFeedbackNow(composerText);
                    if (result.accepted) return;
                    toast.error(
                      result.reason === "blocked"
                        ? "当前会话暂时无法发送，请先处理上方确认请求后重试；批注已保留。"
                        : "没有可发送的批注。"
                    );
                  }}
                  data-jw-send-annotations="true"
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--brand-solid)] px-2.5 py-1 text-[11px] font-medium text-[var(--brand-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="size-3" aria-hidden="true" />
                  一键交还 Agent 修改
                </button>
              )}
            </div>
          </div>

          {/* Text annotations list */}
          {textAnnotations.map((item, idx) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                data-jw-pending-annotation="true"
                className="flex flex-col gap-1 rounded-lg border border-border/80 bg-background/90 px-2.5 py-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="mr-1.5 inline-flex size-4 items-center justify-center rounded-full bg-[var(--brand)]/15 text-[10px] font-semibold text-[var(--brand)]">
                      {idx + 1}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      “{truncateExcerpt(item.quote, 90)}”
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditDraft(item.comment);
                        }}
                        aria-label="编辑批注"
                        title="编辑批注"
                        className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <Pencil className="size-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeTextAnnotation(item.id)}
                      aria-label="删除批注"
                      title="删除批注"
                      className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {isEditing ? (
                  <div className="flex items-center gap-1.5 pl-5">
                    <input
                      type="text"
                      value={editDraft}
                      onChange={(event) => setEditDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && editDraft.trim()) {
                          updateTextAnnotation(item.id, editDraft);
                          setEditingId(null);
                        } else if (event.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                      aria-label="编辑批注内容"
                      className="h-7 min-w-0 flex-1 rounded border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-[var(--brand)]"
                    />
                    <button
                      type="button"
                      disabled={!editDraft.trim()}
                      onClick={() => {
                        updateTextAnnotation(item.id, editDraft);
                        setEditingId(null);
                      }}
                      aria-label="保存批注"
                      className="inline-flex h-7 items-center gap-1 rounded bg-[var(--brand-solid)] px-2 text-[11px] text-[var(--brand-foreground)] disabled:opacity-40"
                    >
                      <Check className="size-3" aria-hidden="true" />
                      保存
                    </button>
                  </div>
                ) : (
                  <div className="pl-5 text-xs font-medium text-foreground">
                    {item.comment}
                  </div>
                )}
              </div>
            );
          })}

          {/* Image annotation drafts */}
          {imageFeedbacks.map((img) => (
            <div
              key={img.id}
              data-jw-pending-image-feedback="true"
              className="flex items-start gap-2.5 rounded-lg border border-border/80 bg-background/90 px-2.5 py-2"
            >
              {img.previewUrl ? (
                <img
                  src={img.previewUrl}
                  alt={img.sourceLabel}
                  className="h-12 w-16 shrink-0 rounded border border-border object-cover"
                />
              ) : (
                <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded border border-border bg-muted">
                  <ImageIcon className="size-4 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium text-foreground">
                    图片批注：{img.workspacePath || img.sourceLabel}
                  </span>
                  <span className="shrink-0 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-600 dark:text-red-400">
                    {img.annotations.length} 处标注
                  </span>
                </div>
                <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                  {img.annotations.map((box, idx) => (
                    <li key={box.id} className="truncate">
                      <span className="font-semibold text-foreground">
                        #{idx + 1}
                      </span>{" "}
                      {box.comment || "请优化此处"}
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => removeImageFeedback(img.id)}
                aria-label="删除图片批注"
                title="删除图片批注"
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
