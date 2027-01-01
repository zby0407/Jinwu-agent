"use client";

import React, { useMemo, useState, useEffect, useRef } from "react";
import { ChevronLeft, Clipboard, Download, ExternalLink, Eye, FileText, LoaderCircle as Loader2, Maximize2, Minimize2, Pencil, RotateCw as RefreshCw, Save, Trash as Trash2, ZoomIn, ZoomOut } from "@/components/kubai-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { FileOriginContext, MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import { useMarkdownReading } from "@/app/hooks/useMarkdownReading";
import { MarkdownReadingButton } from "./MarkdownSidebar";
import { stripSwarmPrefix } from "@/lib/taskLink";
import { isMarkdownFile } from "@/lib/fileLink";
import { SelectionActionMenu } from "@/app/components/SelectionActionMenu";
import { useQueryState } from "nuqs";
import { toast } from "sonner";

const LANGUAGE_MAP: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  cpp: "cpp",
  c: "c",
  cs: "csharp",
  php: "php",
  swift: "swift",
  kt: "kotlin",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  json: "json",
  jsonl: "json",
  xml: "xml",
  html: "html",
  css: "css",
  scss: "scss",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  ini: "ini",
  tex: "latex",
  bib: "latex",
  r: "r",
};

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]);
// Extensions we render as text. Anything not here and not an image/pdf is
// treated as a binary download.
const TEXT_EXTS = new Set([
  ...Object.keys(LANGUAGE_MAP),
  "txt",
  "md",
  "markdown",
  "log",
  "csv",
  "tsv",
  "cfg",
  "conf",
  "env",
  "gitignore",
]);
// Inline text preview is capped — bigger files are offered as a download so we
// never pull tens of MB into the browser just to render it.
const MAX_INLINE_TEXT_BYTES = 2 * 1024 * 1024;

export function workspaceFileUrl(
  path: string,
  download = false,
  threadId?: string | null,
  sourceRun?: string
): string {
  const qs = new URLSearchParams({ path });
  if (download) qs.set("download", "1");
  if (threadId) qs.set("threadId", threadId);
  if (sourceRun) qs.set("sourceRun", sourceRun);
  return `/api/workspace/file?${qs.toString()}`;
}

type Kind = "text" | "image" | "pdf" | "binary";

function kindOf(ext: string): Kind {
  if (IMAGE_EXTS.has(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (TEXT_EXTS.has(ext)) return "text";
  return "binary";
}

export const WorkspaceFileDialog = React.memo<{
  /** Task-relative path or full /project/ input path; null closes the dialog. */
  path: string | null;
  /** Byte size from the listing — used to gate inline text preview. */
  size?: number;
  onClose: () => void;
  /** Called after a successful save or delete so the listing can refresh. */
  onChanged?: () => void;
  /** Artifact previews are immutable: hide edit/delete controls. */
  readOnly?: boolean;
  previewThreadId?: string;
  sourceRun?: string;
  sourceLabel?: string;
  /** Render inside the current file browser instead of opening a modal. */
  inline?: boolean;
  linked?: boolean;
  keepAfterAnnotation?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}>(({
  path,
  size,
  onClose,
  onChanged,
  readOnly = false,
  previewThreadId,
  sourceRun,
  sourceLabel,
  inline = false,
  linked = false,
  keepAfterAnnotation = !linked,
  expanded = false,
  onExpandedChange,
}) => {
  const [activeThreadId] = useQueryState("threadId");
  const threadId = previewThreadId ?? activeThreadId;
  const previewId = React.useId();
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [imageZoomed, setImageZoomed] = useState(false);

  // Edit / save / delete state.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [discardAction, setDiscardAction] = useState<
    "close" | "cancel-edit" | (() => void) | null
  >(null);

  // Suppress state updates after unmount — closing the inspector panel mid
  // save/delete unmounts this dialog while a request is still in flight.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const name = path ? path.split("/").pop() || path : "";
  const ext = useMemo(
    () => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : ""),
    [name]
  );
  const kind = kindOf(ext);
  const immutable = readOnly || !!path?.startsWith("/project/");
  const showEditing = editing && !immutable;
  const tooBigForText =
    kind === "text" && size != null && size > MAX_INLINE_TEXT_BYTES;
  const editable = !immutable && kind === "text" && !tooBigForText;

  // Move focus into the in-sidebar preview so Escape reads as "back to files"
  // before it reaches the drawer's own close handler.
  useEffect(() => {
    if (!inline) return;
    previewRef.current?.closest("section")?.focus({ preventScroll: true });
  }, [inline, path]);

  useEffect(() => {
    setImageZoomed(false);
  }, [path]);

  useEffect(() => {
    if (!path || kind !== "text" || tooBigForText) {
      setContent(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEditing(false);
    setActionError(null);
    fetch(workspaceFileUrl(path, false, threadId, sourceRun))
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error || `加载文件失败（${res.status}）`);
        }
        return res.text();
      })
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message ?? "加载文件失败。");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, kind, tooBigForText, threadId, sourceRun, reloadKey]);

  const dirty = showEditing && content !== null && draft !== content;
  const sidebar = React.useContext(MarkdownSidebar);
  const confirmLeave = sidebar?.confirmLeave;
  const reading = useMarkdownReading(linked || !sidebar?.preview);
  useEffect(() => {
    if (!linked || !dirty || !confirmLeave) return;
    confirmLeave.current = action => setDiscardAction(() => action);
    return () => { confirmLeave.current = null; };
  }, [linked, dirty, confirmLeave]);

  if (!path) return null;

  const isMarkdown = isMarkdownFile(path);
  const language = LANGUAGE_MAP[ext] || "text";

  const runOrConfirmDiscard = (action: "close" | "cancel-edit") => {
    if (!dirty) {
      if (action === "close") onClose();
      else setEditing(false);
      return;
    }
    setDiscardAction(action);
  };

  const requestClose = () => {
    runOrConfirmDiscard("close");
  };

  const startEdit = () => {
    if (immutable) return;
    setDraft(content ?? "");
    setActionError(null);
    setEditing(true);
  };

  const save = async () => {
    if (immutable) return;
    setSaving(true);
    setActionError(null);
    try {
      const res = await fetch(workspaceFileUrl(path, false, threadId), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: draft }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "保存失败。");
      if (!mountedRef.current) return;
      setContent(draft);
      setEditing(false);
      onChanged?.();
    } catch (e) {
      if (mountedRef.current) {
        setActionError(e instanceof Error ? e.message : "保存失败。");
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const remove = async () => {
    if (immutable) return;
    setDeleting(true);
    setActionError(null);
    try {
      const res = await fetch(workspaceFileUrl(path, false, threadId), {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "删除失败。");
      }
      onChanged?.();
      onClose();
    } catch (e) {
      if (mountedRef.current) {
        // Close the confirm dialog so the error (rendered in the main dialog)
        // isn't hidden behind the confirm overlay.
        setDeleteOpen(false);
        setActionError(e instanceof Error ? e.message : "删除失败。");
      }
    } finally {
      if (mountedRef.current) setDeleting(false);
    }
  };

  const confirmDiscardChanges = () => {
    const action = discardAction;
    setDiscardAction(null);
    if (typeof action === "function") action();
    if (action === "close") onClose();
    if (action === "cancel-edit") setEditing(false);
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(path.startsWith("/") ? path : `/${path}`);
      toast.success("已复制文件路径");
    } catch {
      toast.error("无法复制路径");
    }
  };

  const PreviewSurface = inline ? "section" : DialogContent;

  const preview = (
      <PreviewSurface
        {...(inline
          ? {
              id: previewId,
              "data-markdown-fullscreen": reading.fullscreen || undefined,
              tabIndex: -1,
              "aria-label": `文件预览 ${path}`,
              onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                if (!event.currentTarget.contains(event.target as Node)) return;
                event.preventDefault();
                event.stopPropagation();
                if (previewRef.current?.querySelector("[data-jw-selection-popover]")) return;
                if (reading.fullscreen) reading.toggle();
                else if (expanded) onExpandedChange?.(false);
                else requestClose();
              },
            }
          : {
              "aria-describedby": undefined,
              onEscapeKeyDown: (event: KeyboardEvent) => {
                if (previewRef.current?.querySelector("[data-jw-selection-popover]")) {
                  event.preventDefault();
                }
              },
            })}
        className={
          inline
            ? linked
              ? "flex h-full min-h-0 flex-col overflow-hidden p-3 outline-none"
              : "flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-background/45 p-3"
            : "flex h-[92vh] max-h-[92vh] w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-col p-4 sm:w-[98vw] sm:max-w-[98vw] sm:p-6"
        }
      >
          {inline ? (
            <h2 className="sr-only">{path}</h2>
          ) : (
            <DialogTitle className="sr-only">{path}</DialogTitle>
          )}
          <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 ${inline ? "" : "mb-4 gap-3 pb-4"}`}>
            <div className="flex min-w-0 items-center gap-2">
              {inline && !reading.fullscreen && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0 gap-1 px-2"
                  onClick={requestClose}
                  aria-label={linked ? "关闭预览" : "返回文件列表"}
                  title={linked ? "关闭预览" : "返回文件列表"}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  <span className={linked ? undefined : "hidden sm:inline"}>{linked ? "返回" : "文件"}</span>
                </Button>
              )}
              <FileText
                className="h-4 w-4 shrink-0 text-[var(--color-text-tertiary)]"
                aria-hidden="true"
              />
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium text-primary" title={path}>
                {sourceLabel ? `${stripSwarmPrefix(sourceLabel)} · ${path}` : path}
              </span>
            </div>
            <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
              {inline && isMarkdown && <MarkdownReadingButton reading={reading} />}
              {inline && !isMarkdown && onExpandedChange && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1 px-2"
                  onClick={() => onExpandedChange(!expanded)}
                  aria-label={expanded ? "还原预览" : "放大预览"}
                  title={expanded ? "还原预览" : "放大预览"}
                >
                  {expanded ? (
                    <Minimize2 className="size-4" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="size-4" aria-hidden="true" />
                  )}
                  <span>{expanded ? "还原" : "放大"}</span>
                </Button>
              )}
              {showEditing ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => {
                      runOrConfirmDiscard("cancel-edit");
                    }}
                    disabled={saving}
                  >
                    <Eye
                      size={16}
                      className="mr-1"
                      aria-hidden="true"
                    />
                    取消
                  </Button>
                  <Button
                    size="sm"
                    className="h-8 bg-[var(--brand-solid)] px-3 text-[var(--brand-foreground)] hover:opacity-90"
                    onClick={save}
                    disabled={saving || !dirty}
                  >
                    {saving ? (
                      <Loader2
                        size={16}
                        className="mr-1 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Save
                        size={16}
                        className="mr-1"
                        aria-hidden="true"
                      />
                    )}
                    {saving ? "正在保存…" : "保存"}
                  </Button>
                </>
              ) : (
                <>
                  {editable && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2"
                      onClick={startEdit}
                      disabled={loading || content === null}
                      aria-label="编辑文件"
                    >
                      <Pencil
                        size={16}
                        className="mr-1"
                        aria-hidden="true"
                      />
                      编辑
                    </Button>
                  )}
                  {kind === "image" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2"
                      onClick={() => setImageZoomed((value) => !value)}
                      aria-pressed={imageZoomed}
                      title={imageZoomed ? "缩小图片" : "放大图片"}
                    >
                      {imageZoomed ? (
                        <ZoomOut
                          size={16}
                          className="mr-1"
                          aria-hidden="true"
                        />
                      ) : (
                        <ZoomIn
                          size={16}
                          className="mr-1"
                          aria-hidden="true"
                        />
                      )}
                      {imageZoomed ? "缩小" : "放大"}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2"
                    asChild
                  >
                    <a
                      href={workspaceFileUrl(path, true, threadId, sourceRun)}
                      download={name}
                    >
                      <Download
                        size={16}
                        className="mr-1"
                        aria-hidden="true"
                      />
                      下载
                    </a>
                  </Button>
                  {immutable && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2"
                        onClick={() => void copyPath()}
                        title="复制路径"
                      >
                        <Clipboard
                          size={16}
                          className="mr-1"
                          aria-hidden="true"
                        />
                        复制路径
                      </Button>
                      {(kind === "pdf" || kind === "image") && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2"
                          asChild
                        >
                          <a
                            href={workspaceFileUrl(path, false, threadId, sourceRun)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalLink
                              size={16}
                              className="mr-1"
                              aria-hidden="true"
                            />
                            原文件
                          </a>
                        </Button>
                      )}
                    </>
                  )}
                  {!immutable && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-muted-foreground hover:text-destructive"
                      onClick={() => setDeleteOpen(true)}
                      disabled={deleting}
                      aria-label="删除文件"
                      title="删除文件"
                    >
                      {deleting ? (
                        <Loader2
                          size={16}
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2
                          size={16}
                          aria-hidden="true"
                        />
                      )}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          {actionError && (
            <p
              role="alert"
              className="mb-2 text-sm text-destructive"
            >
              {actionError}
            </p>
          )}

          <div ref={previewRef} tabIndex={-1} className="relative min-h-0 flex-1 overflow-hidden outline-none">
            {threadId && !(readOnly || (sourceRun && immutable)) && isMarkdown && !showEditing && !loading && !error && content && (
              <SelectionActionMenu
                key={`${threadId}:${path}:${reloadKey}`}
                containerRef={previewRef}
                fileSource={{ threadId, path }}
                onStaged={inline && keepAfterAnnotation ? (reading.fullscreen ? reading.toggle : undefined) : onClose}
              />
            )}
            {showEditing ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                aria-label="文件内容"
                className="h-full w-full resize-none rounded-md border border-border bg-background p-4 font-mono text-sm leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                placeholder="文件为空…"
              />
            ) : kind === "image" ? (
              <ScrollArea
                horizontal
                className="h-full rounded-md bg-[var(--color-surface)]"
              >
                <div
                  className={`flex min-h-full min-w-full p-4 ${
                    imageZoomed
                      ? "items-start justify-start"
                      : "items-center justify-center"
                  }`}
                >
                  <img
                    src={workspaceFileUrl(path, false, threadId, sourceRun)}
                    alt={name}
                    draggable={false}
                    onClick={() => setImageZoomed((value) => !value)}
                    className={
                      imageZoomed
                        ? "h-auto w-[200%] max-w-none cursor-zoom-out object-contain"
                        : inline
                          ? "max-h-full max-w-full cursor-zoom-in object-contain"
                          : "max-h-[calc(92vh-9rem)] max-w-full cursor-zoom-in object-contain"
                    }
                  />
                </div>
              </ScrollArea>
            ) : kind === "pdf" ? (
              <iframe
                src={workspaceFileUrl(path, false, threadId, sourceRun)}
                title={name}
                className="h-full w-full rounded-md border border-border"
              />
            ) : kind === "binary" || tooBigForText ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-12 text-center">
                <p className="text-sm text-muted-foreground">
                  {tooBigForText
                    ? "文件过大，无法在页面内预览。"
                    : "此文件类型无法预览。"}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  asChild
                >
                  <a
                    href={workspaceFileUrl(path, true, threadId, sourceRun)}
                    download={name}
                  >
                    <Download
                      size={16}
                      className="mr-1"
                      aria-hidden="true"
                    />
                    下载文件
                  </a>
                </Button>
              </div>
            ) : loading ? (
              <div
                role="status"
                className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2
                  className="size-5 animate-spin"
                  aria-hidden="true"
                />
                正在读取文件…
              </div>
            ) : error ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-12">
                <p
                  role="alert"
                  className="text-center text-sm text-destructive"
                >
                  {error}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReloadKey((value) => value + 1)}
                >
                  <RefreshCw
                    size={16}
                    className="mr-1"
                    aria-hidden="true"
                  />
                  重试
                </Button>
              </div>
            ) : (
              <ScrollArea
                horizontal={!isMarkdown}
                className="h-full rounded-md bg-[var(--color-surface)]"
              >
                {/* Radix measures its children in a display:table wrapper.
                    Keep a wide table or code block from sizing the whole document. */}
                <div className={isMarkdown ? "w-full [contain:inline-size] p-1" : "min-w-full p-4"}>
                  {content && content.length > 0 ? (
                    isMarkdown ? (
                      <div data-jw-file-selectable="true" className="rounded-md px-2 py-3">
                        <FileOriginContext.Provider value={{ threadId, sourceRun, sourceLabel, readOnly: immutable }}>
                          <MarkdownContent
                            content={content}
                            workspaceDocumentPath={path}
                            className="[overflow-wrap:anywhere] [&_table]:min-w-max [&_td]:max-w-72 [&_th]:max-w-72"
                            projectFileUrl={sourceRun && immutable
                              ? (relative) => workspaceFileUrl(relative, false, threadId, sourceRun)
                              : undefined}
                          />
                        </FileOriginContext.Provider>
                      </div>
                    ) : (
                      <SyntaxHighlighter
                        language={language}
                        style={oneDark}
                        customStyle={{
                          margin: 0,
                          borderRadius: "0.5rem",
                          fontSize: "0.875rem",
                          minWidth: "100%",
                          width: "max-content",
                          overflow: "visible",
                        }}
                        showLineNumbers
                        wrapLines={false}
                        codeTagProps={{ style: { whiteSpace: "pre" } }}
                      >
                        {content}
                      </SyntaxHighlighter>
                    )
                  ) : (
                    <div className="flex items-center justify-center p-12">
                      <p className="text-sm text-muted-foreground">文件为空</p>
                    </div>
                  )}
                </div>
              </ScrollArea>
            )}
          </div>
      </PreviewSurface>
  );

  return (
    <>
      {inline ? (
        preview
      ) : (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) requestClose();
          }}
        >
          {preview}
        </Dialog>
      )}

      <Dialog
        open={discardAction !== null}
        onOpenChange={(open) => {
          if (!open) setDiscardAction(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>放弃未保存的更改？</DialogTitle>
            <DialogDescription>对“{name}”的编辑尚未保存。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDiscardAction(null)}
            >
              继续编辑
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDiscardChanges}
            >
              放弃更改
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteOpen && !immutable}
        onOpenChange={(open) => {
          if (!deleting) setDeleteOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>删除文件？</DialogTitle>
            <DialogDescription>
              “{name}”将从工作区中永久移除。此操作无法撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              disabled={deleting}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={remove}
              disabled={deleting}
            >
              {deleting ? "正在删除…" : "删除"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
});

WorkspaceFileDialog.displayName = "WorkspaceFileDialog";
