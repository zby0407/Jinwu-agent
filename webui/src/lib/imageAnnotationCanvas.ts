import { type ImageAnnotationBox } from "@/lib/chatFeedback";

const ANNOTATION_COLORS = [
  "#ef4444", // red-500
  "#f97316", // orange-500
  "#2563eb", // blue-600
  "#16a34a", // green-600
  "#9333ea", // purple-600
  "#db2777", // pink-600
];

export function annotationColor(index: number): string {
  return ANNOTATION_COLORS[index % ANNOTATION_COLORS.length];
}

export interface CompositedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  /** True when the base image could not be drawn due to CORS tainting and a fallback grid was rendered. */
  usedFallbackCanvas: boolean;
}

function loadHtmlImage(src: string, useCrossOrigin: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCrossOrigin) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image for annotation export"));
    img.src = src;
  });
}

function drawAnnotationsOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotations: ImageAnnotationBox[]
) {
  const baseUnit = Math.max(12, Math.round(Math.min(width, height) * 0.024));
  const lineWidth = Math.max(2, Math.round(baseUnit * 0.16));
  const badgeRadius = Math.max(11, Math.round(baseUnit * 0.65));
  const fontSize = Math.max(12, Math.round(baseUnit * 0.72));

  annotations.forEach((box, idx) => {
    const color = annotationColor(idx);
    const numLabel = String(idx + 1);
    const px = box.x * width;
    const py = box.y * height;
    const pw = box.w * width;
    const ph = box.h * height;

    ctx.save();
    if (box.kind === "point" || (pw < 6 && ph < 6)) {
      const cx = px + pw / 2;
      const cy = py + ph / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, badgeRadius * 1.15, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.fill();
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, badgeRadius * 0.85, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(numLabel, cx, cy + 0.5);
    } else {
      // Translucent highlight fill + crisp stroke
      ctx.fillStyle = `${color}22`;
      ctx.fillRect(px, py, pw, ph);

      ctx.lineWidth = lineWidth + 2;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.strokeRect(px, py, pw, ph);

      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = color;
      ctx.strokeRect(px, py, pw, ph);

      // Number badge pinned near top-left of box
      const bx = Math.min(width - badgeRadius - 2, Math.max(badgeRadius + 2, px + badgeRadius * 0.5));
      const by = Math.min(height - badgeRadius - 2, Math.max(badgeRadius + 2, py - badgeRadius * 0.35));

      ctx.beginPath();
      ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, lineWidth * 0.7);
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(numLabel, bx, by + 0.5);
    }
    ctx.restore();
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas toBlob returned null"));
      },
      "image/png",
      0.95
    );
  });
}

/**
 * Composite the base image and numbered annotation overlays into a PNG Blob + dataUrl.
 * Handles same-origin /be/** and /api/workspace/file images cleanly, tries CORS fetch
 * or anonymous crossOrigin for external URLs, and falls back gracefully if the remote
 * server blocks CORS so export never crashes with a tainted-canvas SecurityError.
 */
export async function compositeAnnotatedImage(
  src: string,
  annotations: ImageAnnotationBox[],
  fallbackSize: { width: number; height: number } = { width: 1000, height: 700 }
): Promise<CompositedImageResult> {
  const isSameOrigin =
    src.startsWith("/") ||
    src.startsWith("data:") ||
    src.startsWith("blob:") ||
    (typeof window !== "undefined" && src.startsWith(window.location.origin));

  let loadedImage: HTMLImageElement | null = null;
  let objectUrlToRevoke: string | null = null;

  try {
    if (isSameOrigin) {
      loadedImage = await loadHtmlImage(src, false);
    } else {
      // Try crossOrigin anonymous first so the canvas remains untainted.
      try {
        loadedImage = await loadHtmlImage(src, true);
      } catch {
        // Retry via CORS fetch -> object URL if direct image load failed.
        try {
          const resp = await fetch(src, { mode: "cors" });
          if (resp.ok) {
            const blob = await resp.blob();
            objectUrlToRevoke = URL.createObjectURL(blob);
            loadedImage = await loadHtmlImage(objectUrlToRevoke, false);
          }
        } catch {
          loadedImage = null;
        }
      }
    }

    const width = loadedImage?.naturalWidth || fallbackSize.width;
    const height = loadedImage?.naturalHeight || fallbackSize.height;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("无法创建 2D Canvas 上下文");
    }

    let usedFallbackCanvas = false;
    if (loadedImage) {
      ctx.drawImage(loadedImage, 0, 0, width, height);
    } else {
      usedFallbackCanvas = true;
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, width - 8, height - 8);
      ctx.fillStyle = "#475569";
      ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText("原图跨域受限，已保留归一化标注框位置", 24, 36);
    }

    drawAnnotationsOnContext(ctx, width, height, annotations);

    try {
      const dataUrl = canvas.toDataURL("image/png");
      const blob = await canvasToBlob(canvas);
      return { blob, dataUrl, width, height, usedFallbackCanvas };
    } catch {
      // Tainted canvas fallback: re-render overlays on a clean canvas.
      const fallbackCanvas = document.createElement("canvas");
      fallbackCanvas.width = width;
      fallbackCanvas.height = height;
      const fctx = fallbackCanvas.getContext("2d");
      if (!fctx) throw new Error("无法创建备用 Canvas 上下文");
      fctx.fillStyle = "#f8fafc";
      fctx.fillRect(0, 0, width, height);
      fctx.strokeStyle = "#cbd5e1";
      fctx.lineWidth = 2;
      fctx.strokeRect(4, 4, width - 8, height - 8);
      drawAnnotationsOnContext(fctx, width, height, annotations);
      const dataUrl = fallbackCanvas.toDataURL("image/png");
      const blob = await canvasToBlob(fallbackCanvas);
      return { blob, dataUrl, width, height, usedFallbackCanvas: true };
    }
  } finally {
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}

export function buildAnnotatedFileName(sourceLabel: string): string {
  const clean = sourceLabel
    .split(/[?#]/, 1)[0]
    .split("/")
    .filter(Boolean)
    .pop() || "image";
  const stem = clean.replace(/\.[a-zA-Z0-9]+$/, "").replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_") || "image";
  const stamp = new Date().toISOString().replace(/[:.TZ-]/g, "").slice(0, 14);
  return `${stem}-annotated-${stamp}.png`;
}
