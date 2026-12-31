"use client";

/**
 * GenuiFence: renders a ```genui (or ```visual / ```interactive) fenced block
 * as a sandboxed interactive HTML/SVG visual inside an isolated iframe
 * (`sandbox="allow-scripts"`, no `allow-same-origin`).
 *
 * Features:
 * - Streaming skeleton while the model is still emitting the fence.
 * - Automatic light/dark theme token injection synced with the host document.
 * - Auto-height sizing via ResizeObserver + postMessage.
 * - Optional follow-up prompt bridge (`window.genuiSendPrompt(text)` or
 *   `data-genui-prompt="..."` on any clickable element).
 * - Built-in toolbar: title, preview/source toggle, reload, and fullscreen modal.
 */

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { CodeBlock } from "@/app/components/CodeBlock";
import { useGenuiAction } from "@/app/components/GenuiProvider";
import { ResearchGenui } from "./ResearchGenui";

function IconSparkles({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
    </svg>
  );
}

function IconCode({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

function IconEye({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconReload({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function IconMaximize({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

function IconMinimize({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" y1="10" x2="21" y2="3" />
      <line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

interface GenuiFenceProps {
  raw: string;
  isStreaming?: boolean;
  embedded?: boolean;
  sessionId?: string;
  fenceKey?: string | number;
}

function extractTitle(raw: string): string {
  const commentMatch = raw.match(/<!--\s*title\s*:\s*([^\n]+?)\s*-->/i);
  if (commentMatch?.[1]) return commentMatch[1].trim();
  const dataTitleMatch = raw.match(/\bdata-title=["']([^"']+)["']/i);
  if (dataTitleMatch?.[1]) return dataTitleMatch[1].trim();
  const head = raw.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const titleMatch = head?.[1].match(/<title\b[^>]*>([^<]+)<\/title>/i)
    ?? raw.match(/^\s*<title\b[^>]*>([^<]+)<\/title>/i);
  if (titleMatch?.[1]) return titleMatch[1].trim();
  return "图解";
}

function detectHostTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function buildSrcDoc(raw: string, frameId: string, initialTheme: "dark" | "light"): string {
  const safeFrameId = JSON.stringify(frameId);
  const safeTheme = JSON.stringify(initialTheme);

  // Strip outer <html>/<head>/<body> wrappers if the model emitted a full document,
  // preserving <style> and <script> tags so our theme tokens & bridge always apply.
  let bodyContent = raw.trim();
  const headStyles: string[] = [];
  if (/<html[\s>]/i.test(bodyContent)) {
    const styleMatches = bodyContent.match(/<style[\s\S]*?<\/style>/gi);
    if (styleMatches) headStyles.push(...styleMatches);
    const bodyMatch = bodyContent.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch?.[1]) {
      bodyContent = bodyMatch[1].trim();
    }
  }

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme=${safeTheme}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;" />
<style>
  :root, html[data-theme="light"] {
    --bg: #ffffff;
    --surface: #f8fafc;
    --surface-2: #f1f5f9;
    --text: #0f172a;
    --muted: #475569;
    --border: #e2e8f0;
    --accent: #2563eb;
    --accent-soft: rgba(37, 99, 235, 0.12);
    --success: #16a34a;
    --warn: #d97706;
    --danger: #dc2626;
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  html[data-theme="dark"] {
    --bg: #0f172a;
    --surface: #1e293b;
    --surface-2: #334155;
    --text: #f1f5f9;
    --muted: #94a3b8;
    --border: rgba(148, 163, 184, 0.22);
    --accent: #60a5fa;
    --accent-soft: rgba(96, 165, 250, 0.16);
    --success: #4ade80;
    --warn: #fbbf24;
    --danger: #f87171;
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    overflow-x: hidden;
  }
  #genui-root {
    padding: 16px;
    width: 100%;
  }
  svg { max-width: 100%; height: auto; display: block; }
  button {
    font-family: inherit;
    cursor: pointer;
  }
</style>
${headStyles.join("\n")}
</head>
<body>
<div id="genui-root">${bodyContent}</div>
<script>
(function() {
  var FRAME_ID = ${safeFrameId};

  function luminance(color) {
    var match = /^rgb\\((\\d+), (\\d+), (\\d+)\\)$/.exec(color);
    if (!match) return null;
    var rgb = match.slice(1).map(function(channel) {
      var value = Number(channel) / 255;
      return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }

  var adjusted = new Map();
  function checkTextContrast() {
    adjusted.forEach(function(colors, node) { node.style.color = colors.original; });
    adjusted.clear();
    document.querySelectorAll('#genui-root *').forEach(function(node) {
      if (!(node instanceof HTMLElement) || node.childElementCount || !node.textContent.trim()) return;
      var style = getComputedStyle(node);
      if (style.backgroundImage !== 'none') return;
      var bg = luminance(style.backgroundColor);
      var fg = luminance(style.color);
      if (bg === null || fg === null) return;
      var contrast = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      if (contrast < 3) adjusted.set(node, { original: node.style.color, readable: bg > 0.179 ? '#000' : '#fff' });
    });
    adjusted.forEach(function(colors, node) { node.style.color = colors.readable; });
  }

  function postHeight() {
    var root = document.getElementById("genui-root");
    var h = root ? Math.ceil(root.getBoundingClientRect().height) : document.body.scrollHeight;
    if (h > 0) {
      window.parent.postMessage({ type: "genui:resize", id: FRAME_ID, height: h }, "*");
    }
  }

  window.genuiSendPrompt = function(text) {
    if (typeof text === "string" && text.trim()) {
      window.parent.postMessage({ type: "genui:prompt", id: FRAME_ID, prompt: text.trim() }, "*");
    }
  };

  document.addEventListener("click", function(e) {
    var target = e.target && e.target.closest ? e.target.closest("[data-genui-prompt]") : null;
    if (target) {
      var prompt = target.getAttribute("data-genui-prompt");
      if (prompt) window.genuiSendPrompt(prompt);
    }
  });

  window.addEventListener("message", function(e) {
    var data = e.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "genui:theme" && (data.theme === "dark" || data.theme === "light")) {
      document.documentElement.setAttribute("data-theme", data.theme);
      checkTextContrast();
    }
  });

  if (typeof ResizeObserver !== "undefined") {
    var ro = new ResizeObserver(function() { postHeight(); });
    var root = document.getElementById("genui-root");
    if (root) ro.observe(root);
  }
  window.addEventListener("load", function() {
    checkTextContrast();
    postHeight();
  });
  setTimeout(postHeight, 60);
  setTimeout(postHeight, 300);
})();
</script>
</body>
</html>`;
}

export const GenuiFence = React.memo<GenuiFenceProps>(({ raw, isStreaming = false, embedded = false }) => {
  if (!raw.trim()) return null;
  if (raw.trimStart().startsWith("{")) {
    return <ResearchGenui raw={raw} isStreaming={isStreaming} />;
  }
  return <VisualFence raw={raw} embedded={embedded} isStreaming={isStreaming} />;
});

function VisualFence({ raw, isStreaming = false, embedded = false }: GenuiFenceProps) {
  const reactId = useId();
  const frameId = useMemo(() => `genui-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [reactId]);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sendPrompt = useGenuiAction();

  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [expanded, setExpanded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [height, setHeight] = useState(320);
  const [theme, setTheme] = useState<"dark" | "light">(() => detectHostTheme());

  const title = useMemo(() => extractTitle(raw), [raw]);

  // Sync host dark/light theme changes into the iframe.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => {
      const next = detectHostTheme();
      setTheme(next);
      iframeRef.current?.contentWindow?.postMessage(
        { type: "genui:theme", theme: next },
        "*"
      );
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);

  // Listen for resize & follow-up prompt messages from this iframe.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object" || data.id !== frameId) return;
      if (data.type === "genui:resize" && typeof data.height === "number") {
        const clamped = Math.max(120, Math.min(1400, Math.ceil(data.height) + 4));
        setHeight(clamped);
      } else if (!embedded && data.type === "genui:prompt" && typeof data.prompt === "string") {
        sendPrompt?.(data.prompt);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frameId, sendPrompt, embedded]);

  // Close fullscreen modal on Escape.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const srcDoc = useMemo(() => {
    if (isStreaming) return "";
    return buildSrcDoc(raw, frameId, theme);
  }, [raw, frameId, isStreaming, reloadNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isStreaming) {
    return (
      <div className="my-3 overflow-hidden rounded-xl border border-border/80 bg-card/60">
        <div className="flex items-center justify-between border-b border-border/60 bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <IconSparkles className="h-3.5 w-3.5 animate-pulse text-primary" />
            {title}
          </span>
          <span>正在绘制…</span>
        </div>
        <div className="flex h-40 items-center justify-center px-6">
          <div className="flex w-full max-w-md flex-col gap-2.5">
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-20 w-full animate-pulse rounded-lg bg-muted/70" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        </div>
      </div>
    );
  }

  const toolbar = (
    <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/35 px-3.5 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        <IconSparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="truncate">{title}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setMode((m) => (m === "preview" ? "code" : "preview"))}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          title={mode === "preview" ? "查看源码" : "返回预览"}
        >
          {mode === "preview" ? (
            <>
              <IconCode className="h-3.5 w-3.5" />
              <span>源码</span>
            </>
          ) : (
            <>
              <IconEye className="h-3.5 w-3.5" />
              <span>预览</span>
            </>
          )}
        </button>
        {mode === "preview" && (
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="重新加载"
          >
            <IconReload className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          title={expanded ? "退出全屏" : "全屏查看"}
        >
          {expanded ? (
            <IconMinimize className="h-3.5 w-3.5" />
          ) : (
            <IconMaximize className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </div>
  );

  const body =
    mode === "code" ? (
      <div className="max-h-[70vh] overflow-auto">
        <CodeBlock language="html" value={raw} />
      </div>
    ) : (
      <iframe
        key={`${frameId}-${reloadNonce}`}
        ref={iframeRef}
        title={title}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        style={{ height: expanded ? "calc(100vh - 7rem)" : `${height}px` }}
        className="block w-full border-0 bg-transparent transition-[height] duration-150"
      />
    );

  if (embedded) return body;

  if (expanded) {
    return (
      <>
        <div className="my-3 rounded-xl border border-dashed border-border/80 bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
          「{title}」正在全屏查看中
        </div>
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
        >
          <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-background shadow-2xl">
            {toolbar}
            <div className="min-h-0 flex-1 overflow-auto">{body}</div>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border/80 bg-background shadow-xs">
      {toolbar}
      {body}
    </div>
  );
}

GenuiFence.displayName = "GenuiFence";
