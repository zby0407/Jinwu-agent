"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Hand, LoaderCircle as Loader2, MapPin, Maximize as Maximize2, RotateCcw, Square, Trash as Trash2, Undo2, X, ZoomIn, ZoomOut } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";
import {
  normalizeBoxCoords,
  type ImageAnnotationBox,
} from "@/lib/chatFeedback";
import {
  annotationColor,
  buildAnnotatedFileName,
  compositeAnnotatedImage,
} from "@/lib/imageAnnotationCanvas";
import { useChatFeedback } from "@/app/components/ChatFeedbackContext";
import { toast } from "sonner";

type ToolMode = "pan" | "box" | "point";

interface DraftBox {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

let boxIdCounter = 0;
function nextBoxId(): string {
  boxIdCounter += 1;
  return `img-box-${Date.now()}-${boxIdCounter}`;
}

const HINT_TEXT = "单击关闭，双击放大，← → 切换";

export function ImageLightbox() {
  const feedback = useChatFeedback();
  const lightbox = feedback?.lightbox;
  const isOpen = Boolean(lightbox?.open && lightbox.images.length > 0);
  const currentImage = isOpen
    ? lightbox!.images[lightbox!.currentIndex] ?? lightbox!.images[0]
    : null;

  const [tool, setTool] = useState<ToolMode>("pan");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [annotations, setAnnotations] = useState<ImageAnnotationBox[]>([]);
  const [activeBoxId, setActiveBoxId] = useState<string | null>(null);
  const [draftBox, setDraftBox] = useState<DraftBox | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 1000,
    height: 700,
  });
  const [submitting, setSubmitting] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageWrapRef = useRef<HTMLDivElement | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const commentInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const clickCloseTimer = useRef<number | null>(null);
  const hintTimer = useRef<number | null>(null);

  // Reset per-image state whenever current image or open state changes.
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDraftBox(null);
    setAnnotations([]);
    setActiveBoxId(null);
    setTool("pan");
  }, [currentImage?.src, isOpen]);

  // Show the usage hint for a few seconds when the lightbox opens.
  useEffect(() => {
    if (!isOpen) return;
    setHintVisible(true);
    hintTimer.current = window.setTimeout(() => setHintVisible(false), 3600);
    return () => {
      if (hintTimer.current) window.clearTimeout(hintTimer.current);
    };
  }, [isOpen]);

  const closeLightbox = feedback?.closeLightbox;
  const setLightboxIndex = feedback?.setLightboxIndex;
  const totalImages = lightbox?.images.length ?? 0;
  const currentIndex = lightbox?.currentIndex ?? 0;

  const goPrev = useCallback(() => {
    if (!setLightboxIndex || totalImages <= 1) return;
    setLightboxIndex((currentIndex - 1 + totalImages) % totalImages);
  }, [currentIndex, setLightboxIndex, totalImages]);

  const goNext = useCallback(() => {
    if (!setLightboxIndex || totalImages <= 1) return;
    setLightboxIndex((currentIndex + 1) % totalImages);
  }, [currentIndex, setLightboxIndex, totalImages]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox?.();
        return;
      }
      if (inInput) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
      } else if (event.key === "-") {
        event.preventDefault();
        setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))));
      } else if (event.key === "0") {
        event.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeLightbox, goNext, goPrev, isOpen]);

  const normalizedPointFromEvent = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const wrap = imageWrapRef.current;
      if (!wrap) return null;
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      return { x, y };
    },
    []
  );

  const handleStageWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => Math.min(4, Math.max(0.25, Number((z + delta).toFixed(2)))));
    },
    []
  );

  const zoomByStep = useCallback((direction: 1 | -1) => {
    setZoom((z) =>
      Math.min(4, Math.max(0.25, Number((z + direction * 0.25).toFixed(2))))
    );
  }, []);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleStagePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (tool !== "pan" || event.button !== 0) return;
      if (event.target !== event.currentTarget && !imageWrapRef.current?.contains(event.target as Node)) {
        return;
      }
      panDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: pan.x,
        originY: pan.y,
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [pan.x, pan.y, tool]
  );

  const handleStagePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (
        Math.abs(event.clientX - drag.startX) > 4 ||
        Math.abs(event.clientY - drag.startY) > 4
      ) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      setPan({
        x: drag.originX + (event.clientX - drag.startX),
        y: drag.originY + (event.clientY - drag.startY),
      });
    },
    []
  );

  const handleStagePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (panDragRef.current?.pointerId === event.pointerId) {
        panDragRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }
    },
    []
  );

  // 单击空白关闭（延迟执行，双击时取消）；双击放大
  const handleStageClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (tool !== "pan") return;
      if (imageWrapRef.current?.contains(event.target as Node)) return;
      if (clickCloseTimer.current) window.clearTimeout(clickCloseTimer.current);
      clickCloseTimer.current = window.setTimeout(() => {
        closeLightbox?.();
      }, 260);
    },
    [closeLightbox, tool]
  );

  const handleStageDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (tool !== "pan") return;
      if (clickCloseTimer.current) {
        window.clearTimeout(clickCloseTimer.current);
        clickCloseTimer.current = null;
      }
      const insideImage = imageWrapRef.current?.contains(event.target as Node);
      // 双击图片或空白都放大；已在放大状态则复位
      if (!insideImage && zoom <= 1) return;
      if (zoom > 1) {
        resetZoom();
      } else {
        setZoom(2);
      }
    },
    [resetZoom, tool, zoom]
  );

  useEffect(
    () => () => {
      if (clickCloseTimer.current) window.clearTimeout(clickCloseTimer.current);
    },
    []
  );

  const handleOverlayPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (tool === "pan" || event.button !== 0) return;
      event.stopPropagation();
      const pt = normalizedPointFromEvent(event.clientX, event.clientY);
      if (!pt) return;

      if (tool === "point") {
        const id = nextBoxId();
        const box: ImageAnnotationBox = {
          id,
          index: annotations.length + 1,
          x: Number(pt.x.toFixed(4)),
          y: Number(pt.y.toFixed(4)),
          w: 0,
          h: 0,
          comment: "",
          kind: "point",
        };
        setAnnotations((prev) => [...prev, box]);
        setActiveBoxId(id);
        requestAnimationFrame(() => commentInputRefs.current[id]?.focus());
        return;
      }

      // Box drawing start
      event.currentTarget.setPointerCapture(event.pointerId);
      setDraftBox({
        startX: pt.x,
        startY: pt.y,
        currX: pt.x,
        currY: pt.y,
      });
    },
    [annotations.length, normalizedPointFromEvent, tool]
  );

  const handleOverlayPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      event.stopPropagation();
      const pt = normalizedPointFromEvent(event.clientX, event.clientY);
      if (!pt) return;
      setDraftBox((prev) =>
        prev ? { ...prev, currX: pt.x, currY: pt.y } : null
      );
    },
    [draftBox, normalizedPointFromEvent]
  );

  const handleOverlayPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      event.stopPropagation();
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      const normalized = normalizeBoxCoords(
        draftBox.startX,
        draftBox.startY,
        draftBox.currX,
        draftBox.currY
      );
      setDraftBox(null);

      // Ignore accidental tiny clicks (< 1% width & height)
      if (normalized.w < 0.01 && normalized.h < 0.01) {
        return;
      }

      const id = nextBoxId();
      const newBox: ImageAnnotationBox = {
        id,
        index: annotations.length + 1,
        ...normalized,
        comment: "",
        kind: "box",
      };
      setAnnotations((prev) => [...prev, newBox]);
      setActiveBoxId(id);
      requestAnimationFrame(() => commentInputRefs.current[id]?.focus());
    },
    [annotations.length, draftBox]
  );

  const updateAnnotationComment = useCallback((id: string, comment: string) => {
    setAnnotations((prev) =>
      prev.map((item) => (item.id === id ? { ...item, comment } : item))
    );
  }, []);

  const removeAnnotation = useCallback((id: string) => {
    setAnnotations((prev) =>
      prev
        .filter((item) => item.id !== id)
        .map((item, idx) => ({ ...item, index: idx + 1 }))
    );
  }, []);

  const undoLastAnnotation = useCallback(() => {
    setAnnotations((prev) => prev.slice(0, -1));
  }, []);

  const copyImage = useCallback(async () => {
    if (!currentImage) return;
    try {
      const response = await fetch(currentImage.src);
      const blob = await response.blob();
      // Clipboard only supports png reliably; transcode when needed
      let pngBlob = blob;
      if (blob.type !== "image/png") {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        pngBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("转换失败"))), "image/png")
        );
      }
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": pngBlob }),
      ]);
      toast.success("图片已复制到剪贴板。");
    } catch {
      toast.error("复制图片失败（可能受跨域限制）。");
    }
  }, [currentImage]);

  const handleHandBack = useCallback(
    async (sendImmediately: boolean) => {
      if (!currentImage || !feedback) return;
      if (annotations.length === 0) {
        toast.error("请先在图片上框选或标点添加至少一处标注。");
        return;
      }
      setSubmitting(true);
      try {
        const reindexed = annotations.map((item, idx) => ({
          ...item,
          index: idx + 1,
        }));
        const sourceLabel =
          currentImage.workspacePath || currentImage.alt || currentImage.src;
        const composited = await compositeAnnotatedImage(
          currentImage.src,
          reindexed,
          naturalSize
        );
        const fileName = buildAnnotatedFileName(sourceLabel);
        let uploadedPath: string | undefined;
        let uploadedName: string | undefined;
        if (feedback.uploadAnnotatedImage) {
          const file = new File([composited.blob], fileName, {
            type: "image/png",
          });
          const uploaded = await feedback.uploadAnnotatedImage(file);
          if (uploaded) {
            uploadedPath = uploaded.path;
            uploadedName = uploaded.name;
          }
        }
        const result = feedback.handBackImageFeedback?.(
          {
            sourceLabel,
            workspacePath: currentImage.workspacePath,
            annotatedFilePath: uploadedPath,
            annotatedFileName: uploadedName ?? fileName,
            previewUrl: composited.dataUrl,
            annotations: reindexed,
          },
          { sendImmediately }
        ) ?? { accepted: false, queued: false, reason: "blocked" as const };

        if (!result.accepted && !result.queued) {
          toast.error("当前会话无法发送批注，请稍后重试；标注仍保留在灯箱中。");
          return;
        }
        if (composited.usedFallbackCanvas) {
          toast.info("外链图片受跨域限制，已生成标注坐标图并附上归一化坐标。");
        } else if (result.accepted) {
          toast.success(
            result.queued
              ? "当前轮次运行中，图片批注已加入队列，结束后自动发送。"
              : "已将图片批注与标注图发送给 Agent 修改。"
          );
        } else {
          toast.info("当前会话暂时无法发送，标注已保留在输入框待发批注中。");
        }
        feedback.closeLightbox();
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "导出标注图片失败。"
        );
      } finally {
        setSubmitting(false);
      }
    },
    [annotations, currentImage, feedback, naturalSize]
  );

  const previewDraftRect = useMemo(() => {
    if (!draftBox) return null;
    return normalizeBoxCoords(
      draftBox.startX,
      draftBox.startY,
      draftBox.currX,
      draftBox.currY
    );
  }, [draftBox]);

  if (!isOpen || !currentImage || typeof document === "undefined") {
    return null;
  }

  const displayTitle =
    currentImage.workspacePath || currentImage.alt || "图片预览";

  return createPortal(
    <div
      data-jw-image-lightbox="true"
      role="dialog"
      aria-modal="true"
      aria-label={`图片查看与批注：${displayTitle}`}
      className="fixed inset-0 z-[70] flex flex-col bg-[#17181c]/95 text-slate-100"
    >
      {/* Close button — top right */}
      <button
        type="button"
        onClick={() => feedback?.closeLightbox()}
        aria-label="关闭灯箱"
        title="关闭 (Esc)"
        className="absolute right-5 top-5 z-30 flex size-10 items-center justify-center rounded-full bg-white/8 text-slate-200 shadow-lg ring-1 ring-white/15 backdrop-blur transition-colors hover:bg-white/15 hover:text-white"
      >
        <X className="size-5" aria-hidden="true" />
      </button>

      {/* Main interactive stage */}
      <div
        ref={stageRef}
        onWheel={handleStageWheel}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        onClick={handleStageClick}
        onDoubleClick={handleStageDoubleClick}
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden select-none",
          tool === "pan" ? "cursor-grab active:cursor-grabbing" : "cursor-crosshair"
        )}
      >
        {totalImages > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label="上一张图片"
              className="absolute left-4 top-1/2 z-20 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/15 backdrop-blur transition-colors hover:bg-black/75"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label="下一张图片"
              className="absolute right-4 top-1/2 z-20 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/15 backdrop-blur transition-colors hover:bg-black/75"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </>
        )}

        <div
          ref={imageWrapRef}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "center center",
          }}
          className="relative inline-block max-h-full max-w-full transition-transform duration-75"
        >
          <img
            src={currentImage.src}
            alt={displayTitle}
            draggable={false}
            onLoad={(event) => {
              const el = event.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setNaturalSize({
                  width: el.naturalWidth,
                  height: el.naturalHeight,
                });
              }
            }}
            className="block max-h-[calc(100vh-10rem)] max-w-[calc(100vw-8rem)] rounded-md object-contain shadow-2xl"
          />

          {/* Interactive annotation overlay */}
          <div
            data-jw-lightbox-overlay="true"
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            onPointerUp={handleOverlayPointerUp}
            className={cn(
              "absolute inset-0",
              tool === "pan" ? "pointer-events-none" : "pointer-events-auto cursor-crosshair"
            )}
          >
            {annotations.map((box, idx) => {
              const color = annotationColor(idx);
              const isActive = activeBoxId === box.id;
              if (box.kind === "point") {
                return (
                  <button
                    key={box.id}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveBoxId(box.id);
                      commentInputRefs.current[box.id]?.focus();
                    }}
                    style={{
                      left: `${box.x * 100}%`,
                      top: `${box.y * 100}%`,
                      backgroundColor: color,
                    }}
                    className={cn(
                      "pointer-events-auto absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold text-white shadow-md",
                      isActive && "ring-2 ring-white/80 ring-offset-1 ring-offset-slate-900"
                    )}
                  >
                    {idx + 1}
                  </button>
                );
              }

              return (
                <div
                  key={box.id}
                  data-jw-lightbox-box={idx + 1}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveBoxId(box.id);
                    commentInputRefs.current[box.id]?.focus();
                  }}
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.w * 100}%`,
                    height: `${box.h * 100}%`,
                    borderColor: color,
                    backgroundColor: `${color}26`,
                  }}
                  className={cn(
                    "pointer-events-auto absolute border-2 shadow-sm",
                    isActive && "ring-2 ring-white/80"
                  )}
                >
                  <span
                    style={{ backgroundColor: color }}
                    className="absolute -left-2.5 -top-2.5 flex size-5 items-center justify-center rounded-full border border-white text-[10px] font-bold text-white shadow"
                  >
                    {idx + 1}
                  </span>
                </div>
              );
            })}

            {previewDraftRect && (
              <div
                style={{
                  left: `${previewDraftRect.x * 100}%`,
                  top: `${previewDraftRect.y * 100}%`,
                  width: `${previewDraftRect.w * 100}%`,
                  height: `${previewDraftRect.h * 100}%`,
                }}
                className="pointer-events-none absolute border-2 border-dashed border-red-400 bg-red-500/20"
              />
            )}
          </div>
        </div>

        {/* Floating annotation panel — appears once a draw tool is active or annotations exist */}
        {(tool !== "pan" || annotations.length > 0) && (
          <aside
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute right-5 top-20 z-20 flex max-h-[calc(100vh-12rem)] w-72 flex-col overflow-hidden rounded-2xl bg-black/60 shadow-2xl ring-1 ring-white/15 backdrop-blur-md"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2.5">
              <h2 className="text-xs font-semibold text-slate-200">
                图片批注（{annotations.length}）
              </h2>
              {annotations.length > 0 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={undoLastAnnotation}
                    aria-label="撤销最后一个标注"
                    title="撤销最后一个标注"
                    className="rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Undo2 className="size-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnotations([])}
                    aria-label="清空全部标注"
                    title="清空全部标注"
                    className="rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-red-400"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
              {annotations.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/15 bg-white/[0.04] p-3 text-center text-[11px] leading-relaxed text-slate-400">
                  在图中{tool === "point" ? "点击要打点的位置" : "拖动框选需要调整的区域"}
                  ，填写意见后即可交还 Agent 修改。
                </div>
              ) : (
                annotations.map((box, idx) => {
                  const color = annotationColor(idx);
                  const isActive = activeBoxId === box.id;
                  return (
                    <div
                      key={box.id}
                      onClick={() => setActiveBoxId(box.id)}
                      className={cn(
                        "rounded-lg border p-2 transition-colors",
                        isActive
                          ? "border-sky-400/70 bg-white/10"
                          : "border-white/10 bg-white/5 hover:border-white/20"
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-100">
                          <span
                            style={{ backgroundColor: color }}
                            className="inline-flex size-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                          >
                            {idx + 1}
                          </span>
                          <span>{box.kind === "point" ? "标点" : "框选区域"}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeAnnotation(box.id);
                          }}
                          aria-label={`删除标注 #${idx + 1}`}
                          className="rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-red-400"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <input
                        ref={(el) => {
                          commentInputRefs.current[box.id] = el;
                        }}
                        type="text"
                        value={box.comment}
                        onChange={(event) =>
                          updateAnnotationComment(box.id, event.target.value)
                        }
                        placeholder="填写修改意见…"
                        aria-label={`标注 #${idx + 1} 修改意见`}
                        data-jw-lightbox-comment={idx + 1}
                        className="w-full rounded-md border border-white/15 bg-slate-950/80 px-2 py-1.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                      />
                    </div>
                  );
                })
              )}
            </div>

            {annotations.length > 0 && (
              <div className="space-y-1.5 border-t border-white/10 p-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleHandBack(false)}
                  data-jw-lightbox-attach="true"
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {submitting && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                  附加到输入框
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleHandBack(true)}
                  data-jw-lightbox-send-now="true"
                  className="flex w-full items-center justify-center rounded-lg px-3 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  直接发送给 Agent
                </button>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom floating toolbar */}
      <div className="pointer-events-none absolute inset-x-0 bottom-6 z-30 flex flex-col items-center gap-2.5">
        {hintVisible && (
          <div className="pointer-events-none rounded-full bg-black/70 px-4 py-1.5 text-xs text-slate-200 shadow-lg ring-1 ring-white/10 backdrop-blur">
            {HINT_TEXT}
          </div>
        )}
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/75 px-3 py-1.5 shadow-2xl ring-1 ring-white/12 backdrop-blur-md"
        >
          {totalImages > 1 && (
            <>
              <span className="px-1.5 text-xs tabular-nums text-slate-300">
                {currentIndex + 1} / {totalImages}
              </span>
              <div className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            onClick={() => zoomByStep(-1)}
            aria-label="缩小"
            title="缩小 (-)"
            className="flex size-8 items-center justify-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            data-jw-lightbox-zoom="true"
            aria-label="适配窗口"
            title="适配窗口 (0)"
            className="min-w-12 rounded-full px-1.5 py-1 text-center text-xs tabular-nums text-slate-200 transition-colors hover:bg-white/10"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomByStep(1)}
            aria-label="放大"
            title="放大 (+)"
            className="flex size-8 items-center justify-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </button>

          <div className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />

          <button
            type="button"
            onClick={() => void copyImage()}
            aria-label="复制图片"
            title="复制图片"
            className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Copy className="size-4" aria-hidden="true" />
            复制图片
          </button>

          <div className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />

          <div
            role="group"
            aria-label="标注工具"
            className="flex items-center gap-0.5"
          >
            <button
              type="button"
              onClick={() => setTool("pan")}
              data-jw-lightbox-tool="pan"
              aria-pressed={tool === "pan"}
              title="拖拽查看"
              aria-label="拖拽查看"
              className={cn(
                "flex size-8 items-center justify-center rounded-full transition-colors",
                tool === "pan"
                  ? "bg-white text-slate-900"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              )}
            >
              <Hand className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setTool("box")}
              data-jw-lightbox-tool="box"
              aria-pressed={tool === "box"}
              title="画框批注"
              aria-label="画框批注"
              className={cn(
                "flex size-8 items-center justify-center rounded-full transition-colors",
                tool === "box"
                  ? "bg-red-500 text-white"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              )}
            >
              <Square className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setTool("point")}
              data-jw-lightbox-tool="point"
              aria-pressed={tool === "point"}
              title="打点批注"
              aria-label="打点批注"
              className={cn(
                "flex size-8 items-center justify-center rounded-full transition-colors",
                tool === "point"
                  ? "bg-red-500 text-white"
                  : "text-slate-300 hover:bg-white/10 hover:text-white"
              )}
            >
              <MapPin className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />

          <a
            href={currentImage.src}
            download={currentImage.workspacePath?.split("/").pop() || "image.png"}
            aria-label="下载图片"
            title="下载原图"
            className="flex size-8 items-center justify-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Download className="size-4" aria-hidden="true" />
          </a>
          <a
            href={currentImage.src}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在新窗口打开图片"
            title="在新窗口打开"
            className="flex size-8 items-center justify-center rounded-full text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>,
    document.body
  );
}
