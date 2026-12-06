"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type {
  FeedbackSubmitResult,
  ImageAnnotationBox,
  ImageFeedbackDraft,
  LightboxImageItem,
  QuoteItem,
  TextAnnotationItem,
} from "@/lib/chatFeedback";

export interface ImageLightboxState {
  open: boolean;
  images: LightboxImageItem[];
  currentIndex: number;
}

export interface ChatFeedbackContextValue {
  quotes: QuoteItem[];
  textAnnotations: TextAnnotationItem[];
  imageFeedbacks: ImageFeedbackDraft[];
  lightbox: ImageLightboxState;
  addQuote: (text: string, messageId?: string) => void;
  removeQuote: (id: string) => void;
  addTextAnnotation: (quote: string, comment: string, messageId?: string) => void;
  updateTextAnnotation: (id: string, comment: string) => void;
  removeTextAnnotation: (id: string) => void;
  addImageFeedback: (draft: Omit<ImageFeedbackDraft, "id" | "createdAt">) => void;
  removeImageFeedback: (id: string) => void;
  clearAllFeedback: () => void;
  openLightbox: (image: LightboxImageItem, gallery?: LightboxImageItem[]) => void;
  closeLightbox: () => void;
  setLightboxIndex: (index: number) => void;
  /** Optional hook to send all pending feedback right away (or focus composer). */
  submitFeedbackNow?: (extraNote?: string) => FeedbackSubmitResult;
  focusComposer?: () => void;
  /** Upload an annotated PNG file to the workspace and attach it to pending files. */
  uploadAnnotatedImage?: (
    file: File
  ) => Promise<{ name: string; path: string; size: number } | null>;
  /**
   * Hand image annotations back to the agent. With `sendImmediately` it returns
   * whether the message actually went out; when the thread cannot accept a turn
   * the draft is kept in the pending queue and `queued` reports that.
   */
  handBackImageFeedback?: (
    draft: Omit<ImageFeedbackDraft, "id" | "createdAt">,
    options?: { sendImmediately?: boolean }
  ) => FeedbackSubmitResult;
}

const ChatFeedbackContext = createContext<ChatFeedbackContextValue | null>(null);

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

export interface ChatFeedbackProviderProps {
  children: React.ReactNode;
  focusComposer?: () => void;
  uploadAnnotatedImage?: (
    file: File
  ) => Promise<{ name: string; path: string; size: number } | null>;
  onSendImmediateFeedback?: (payload: {
    quotes: QuoteItem[];
    textAnnotations: TextAnnotationItem[];
    imageFeedbacks: ImageFeedbackDraft[];
    extraNote?: string;
  }) => FeedbackSubmitResult;
}

export function ChatFeedbackProvider({
  children,
  focusComposer,
  uploadAnnotatedImage,
  onSendImmediateFeedback,
}: ChatFeedbackProviderProps) {
  const [quotes, setQuotes] = useState<QuoteItem[]>([]);
  const [textAnnotations, setTextAnnotations] = useState<TextAnnotationItem[]>([]);
  const [imageFeedbacks, setImageFeedbacks] = useState<ImageFeedbackDraft[]>([]);
  const [lightbox, setLightbox] = useState<ImageLightboxState>({
    open: false,
    images: [],
    currentIndex: 0,
  });

  const addQuote = useCallback(
    (rawText: string, messageId?: string) => {
      const text = rawText.trim();
      if (!text) return;
      setQuotes((prev) => {
        if (prev.some((q) => q.text === text && q.messageId === messageId)) {
          return prev;
        }
        return [...prev, { id: nextId("quote"), text, messageId }];
      });
      focusComposer?.();
    },
    [focusComposer]
  );

  const removeQuote = useCallback((id: string) => {
    setQuotes((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addTextAnnotation = useCallback(
    (rawQuote: string, rawComment: string, messageId?: string) => {
      const quote = rawQuote.trim();
      const comment = rawComment.trim();
      if (!quote || !comment) return;
      setTextAnnotations((prev) => [
        ...prev,
        {
          id: nextId("ann"),
          quote,
          comment,
          messageId,
          createdAt: Date.now(),
        },
      ]);
    },
    []
  );

  const updateTextAnnotation = useCallback((id: string, rawComment: string) => {
    const comment = rawComment.trim();
    if (!comment) return;
    setTextAnnotations((prev) =>
      prev.map((item) => (item.id === id ? { ...item, comment } : item))
    );
  }, []);

  const removeTextAnnotation = useCallback((id: string) => {
    setTextAnnotations((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const addImageFeedback = useCallback(
    (draft: Omit<ImageFeedbackDraft, "id" | "createdAt">) => {
      setImageFeedbacks((prev) => [
        ...prev,
        {
          ...draft,
          id: nextId("imgfb"),
          createdAt: Date.now(),
        },
      ]);
    },
    []
  );

  const removeImageFeedback = useCallback((id: string) => {
    setImageFeedbacks((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAllFeedback = useCallback(() => {
    setQuotes([]);
    setTextAnnotations([]);
    setImageFeedbacks([]);
  }, []);

  const openLightbox = useCallback(
    (image: LightboxImageItem, gallery?: LightboxImageItem[]) => {
      const list =
        gallery && gallery.length > 0
          ? gallery
          : [image];
      const matchIdx = list.findIndex(
        (item) =>
          item.src === image.src &&
          (item.workspacePath ?? "") === (image.workspacePath ?? "")
      );
      setLightbox({
        open: true,
        images: matchIdx >= 0 ? list : [image, ...list],
        currentIndex: matchIdx >= 0 ? matchIdx : 0,
      });
    },
    []
  );

  const closeLightbox = useCallback(() => {
    setLightbox((prev) => ({ ...prev, open: false }));
  }, []);

  const setLightboxIndex = useCallback((index: number) => {
    setLightbox((prev) => {
      if (prev.images.length === 0) return prev;
      const clamped = Math.max(0, Math.min(prev.images.length - 1, index));
      return { ...prev, currentIndex: clamped };
    });
  }, []);

  const submitFeedbackNow = useCallback(
    (extraNote?: string): FeedbackSubmitResult => {
      if (!onSendImmediateFeedback) {
        return { accepted: false, reason: "blocked" };
      }
      return onSendImmediateFeedback({
        quotes,
        textAnnotations,
        imageFeedbacks,
        extraNote,
      });
    },
    [imageFeedbacks, onSendImmediateFeedback, quotes, textAnnotations]
  );

  const handBackImageFeedback = useCallback(
    (
      draft: Omit<ImageFeedbackDraft, "id" | "createdAt">,
      options?: { sendImmediately?: boolean }
    ): FeedbackSubmitResult => {
      const nextDraft: ImageFeedbackDraft = {
        ...draft,
        id: nextId("imgfb"),
        createdAt: Date.now(),
      };
      if (options?.sendImmediately && onSendImmediateFeedback) {
        const result = onSendImmediateFeedback({
          quotes,
          textAnnotations,
          imageFeedbacks: [...imageFeedbacks, nextDraft],
        });
        if (result.accepted) return result;
        // The thread could not take the turn (pending interrupt, uploading, …).
        // Keep the annotations the user just drew instead of dropping them.
        setImageFeedbacks((prev) => [...prev, nextDraft]);
        focusComposer?.();
        return { accepted: false, queued: true, reason: result.reason ?? "blocked" };
      }
      setImageFeedbacks((prev) => [...prev, nextDraft]);
      focusComposer?.();
      return { accepted: false, queued: true };
    },
    [focusComposer, imageFeedbacks, onSendImmediateFeedback, quotes, textAnnotations]
  );

  const value = useMemo<ChatFeedbackContextValue>(
    () => ({
      quotes,
      textAnnotations,
      imageFeedbacks,
      lightbox,
      addQuote,
      removeQuote,
      addTextAnnotation,
      updateTextAnnotation,
      removeTextAnnotation,
      addImageFeedback,
      removeImageFeedback,
      clearAllFeedback,
      openLightbox,
      closeLightbox,
      setLightboxIndex,
      submitFeedbackNow: onSendImmediateFeedback ? submitFeedbackNow : undefined,
      focusComposer,
      uploadAnnotatedImage,
      handBackImageFeedback,
    }),
    [
      quotes,
      textAnnotations,
      imageFeedbacks,
      lightbox,
      addQuote,
      removeQuote,
      addTextAnnotation,
      updateTextAnnotation,
      removeTextAnnotation,
      addImageFeedback,
      removeImageFeedback,
      clearAllFeedback,
      openLightbox,
      closeLightbox,
      setLightboxIndex,
      onSendImmediateFeedback,
      submitFeedbackNow,
      focusComposer,
      uploadAnnotatedImage,
      handBackImageFeedback,
    ]
  );

  return (
    <ChatFeedbackContext.Provider value={value}>
      {children}
    </ChatFeedbackContext.Provider>
  );
}

export function useChatFeedback(): ChatFeedbackContextValue | null {
  return useContext(ChatFeedbackContext);
}

/**
 * Helper used by clickable images inside chat messages to collect all visible
 * agent output images in the same conversation viewport for prev/next gallery
 * navigation in the Lightbox.
 */
export function collectAssistantImagesInContainer(
  root: HTMLElement | null
): LightboxImageItem[] {
  if (!root) return [];
  const imgs = Array.from(
    root.querySelectorAll<HTMLImageElement>("img[data-jw-lightbox-src]")
  );
  const items: LightboxImageItem[] = [];
  const seen = new Set<string>();
  for (const img of imgs) {
    const src = img.dataset.jwLightboxSrc || img.currentSrc || img.src;
    if (!src) continue;
    const workspacePath = img.dataset.jwLightboxWorkspacePath || undefined;
    const key = `${src}::${workspacePath ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      src,
      alt: img.alt || undefined,
      workspacePath,
      external: img.dataset.jwLightboxExternal === "1",
      messageId: img.closest<HTMLElement>("[data-message-id]")?.dataset.messageId,
    });
  }
  return items;
}

export type { ImageAnnotationBox, ImageFeedbackDraft, LightboxImageItem, QuoteItem, TextAnnotationItem };
