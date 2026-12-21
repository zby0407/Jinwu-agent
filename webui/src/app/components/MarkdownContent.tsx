"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeRaw from "rehype-raw";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { cn } from "@/lib/utils";
import { CodeBlock } from "./CodeBlock";
import { MermaidDiagram } from "./MermaidDiagram";
import { GenuiFence, isGenuiLanguageTag } from "./GenuiFence";
import {
  detectFileLink,
  resolveWorkspaceLink,
  dispatchFileLink,
  isMarkdownFile,
  type FileLink,
  FILE_LINK_HREF_PREFIX,
  rehypePathLinks,
} from "@/lib/fileLink";
import {
  detectTaskLink,
  dispatchTaskLink,
  parseTaskLinkHref,
  rehypeTaskLinks,
} from "@/lib/taskLink";
import { resolveWorkspaceImage } from "@/lib/workspaceImage";
import { FileOriginContext } from "@/app/hooks/useMarkdownSidebar";
import {
  collectAssistantImagesInContainer,
  useChatFeedback,
} from "@/app/components/ChatFeedbackContext";

interface MarkdownContentProps {
  content: string;
  /** Workspace path of a previewed document; chat messages omit this. */
  workspaceDocumentPath?: string;
  projectFileUrl?: (path: string) => string;
  className?: string;
  /** When true, defer expensive renders (e.g. mermaid) until streaming ends. */
  isStreaming?: boolean;
  /** Let wide tables participate in an ancestor's horizontal scrolling. */
  allowHorizontalOverflow?: boolean;
  /** Owning session for durable GenUI interaction state (threadId). */
  genuiSessionId?: string;
  /** Stable fence slot identity for GenUI state keys (message id + index). */
  genuiFenceKey?: string | number;
}

const FileLinkLabelContext = React.createContext(false);

const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    src: [...(defaultSchema.protocols?.src || []), "file", "sandbox", "data", "blob"],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [
      ...(defaultSchema.attributes?.code || []),
      ["className", "math-inline", "math-display"],
    ],
  },
};

function MarkdownImage({
  src,
  alt,
  threadId,
}: {
  src?: string;
  alt?: string;
  threadId?: string;
}) {
  const feedback = useChatFeedback();
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    setFailed(false);
  }, [src, threadId]);
  const resolved = resolveWorkspaceImage(src, threadId);
  if (!resolved || failed) {
    return <span className="opacity-70">[图片无法加载]</span>;
  }
  const workspacePath = resolved.workspacePath;
  const openImage = () => {
    if (feedback) {
      const container =
        imgRef.current?.closest<HTMLElement>("[data-jw-chat-scroll-root]") ??
        imgRef.current?.ownerDocument?.body ??
        null;
      const gallery = collectAssistantImagesInContainer(container);
      feedback.openLightbox(
        {
          src: resolved.src,
          alt: alt || undefined,
          workspacePath,
          external: resolved.external,
          messageId: imgRef.current?.closest<HTMLElement>("[data-message-id]")
            ?.dataset.messageId,
        },
        gallery
      );
      return;
    }
    if (workspacePath) {
      dispatchFileLink({
        kind: "workspace",
        display: workspacePath,
        path: workspacePath,
      });
    }
  };
  const interactive = Boolean(feedback || workspacePath);
  return (
    <img
      ref={imgRef}
      src={resolved.src}
      alt={alt ?? ""}
      loading="lazy"
      data-jw-lightbox-src={resolved.src}
      data-jw-lightbox-workspace-path={workspacePath ?? ""}
      data-jw-lightbox-external={resolved.external ? "1" : "0"}
      onError={() => setFailed(true)}
      onClick={interactive ? openImage : undefined}
      onKeyDown={(event) => {
        if (!interactive) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openImage();
        }
      }}
      tabIndex={interactive ? 0 : undefined}
      role={interactive ? "button" : undefined}
      title={
        feedback
          ? `点击放大查看或批注${workspacePath ? ` (${workspacePath})` : ""}`
          : workspacePath
            ? `打开 ${workspacePath}`
            : (alt ?? workspacePath)
      }
      className={cn(
        "mx-auto my-2 block h-auto max-w-full rounded-md border border-border",
        interactive &&
          "cursor-zoom-in transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
    />
  );
}

export const MarkdownContent = React.memo<MarkdownContentProps>(
  ({
    content,
    workspaceDocumentPath,
    projectFileUrl,
    className = "",
    isStreaming = false,
    allowHorizontalOverflow = false,
    genuiSessionId,
    genuiFenceKey,
  }) => {
    const origin = React.useContext(FileOriginContext);
    const openFile = (link: FileLink) => dispatchFileLink({ ...link, origin });
    return (
      <div
        className={cn(
          "prose min-w-0 max-w-full overflow-hidden break-words text-[15px] leading-[1.78] tracking-[0.005em] text-inherit [&_h1:first-child]:mt-0 [&_h1]:mb-3.5 [&_h1]:mt-6 [&_h1]:text-[1.25em] [&_h1]:font-semibold [&_h1]:leading-snug [&_h2:first-child]:mt-0 [&_h2]:mb-3 [&_h2]:mt-5 [&_h2]:text-[1.125em] [&_h2]:font-semibold [&_h2]:leading-snug [&_h3:first-child]:mt-0 [&_h3]:mb-2.5 [&_h3]:mt-4 [&_h3]:text-[1.03em] [&_h3]:font-semibold [&_h3]:leading-snug [&_h4:first-child]:mt-0 [&_h4]:mb-2 [&_h4]:mt-4 [&_h4]:font-semibold [&_h5:first-child]:mt-0 [&_h5]:mb-2 [&_h5]:mt-3.5 [&_h5]:font-semibold [&_h6:first-child]:mt-0 [&_h6]:mb-2 [&_h6]:mt-3.5 [&_h6]:font-semibold [&_p:last-child]:mb-0 [&_p]:mb-3.5 [&_hr]:my-5 [&_hr]:border-border/70",
          allowHorizontalOverflow && "overflow-visible",
          className
        )}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[
            rehypeRaw,
            rehypePathLinks,
            rehypeTaskLinks,
            [rehypeSanitize, sanitizeSchema],
            [rehypeKatex, { throwOnError: false, strict: false }],
          ]}
          components={{
            code: function MarkdownCode({
              className,
              children,
              ...props
            }: {
              className?: string;
              children?: React.ReactNode;
            }) {
              const isLinkLabel = React.useContext(FileLinkLabelContext);
              const match = /language-([\w-]+)/.exec(className || "");
              const raw = String(children);
              // Fenced blocks always end with \n; inline code does not. Use
              // this to distinguish unlanguaged fenced blocks from inline code
              // so detectFileLink is only called for true inline code.
              const isBlock = raw.endsWith("\n");
              const code = raw.replace(/\n$/, "");
              // react-markdown v9 dropped the `inline` prop. Block code carries
              // a `language-*` className from the fenced ```lang form; inline
              // code does not. Treat absence of a language match as inline.
              if (isBlock && match && isGenuiLanguageTag(match[1])) {
                return (
                  <GenuiFence
                    raw={code}
                    isStreaming={isStreaming}
                    sessionId={genuiSessionId}
                    fenceKey={genuiFenceKey}
                  />
                );
              }
              if (match?.[1] === "mermaid") {
                return (
                  <MermaidDiagram
                    code={code}
                    isStreaming={isStreaming}
                  />
                );
              }
              if (match) {
                return (
                  <CodeBlock
                    language={match[1]}
                    value={code}
                  />
                );
              }
              const link = !projectFileUrl && !isBlock && !isLinkLabel ? detectFileLink(code) : null;
              if (link) {
                return (
                  <button
                    type="button"
                    onClick={() => openFile(link)}
                    title={`打开 ${link.display}`}
                    className="rounded-sm bg-[var(--color-surface)] px-1 py-0.5 font-mono text-[0.9em] text-primary underline underline-offset-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {link.display}
                  </button>
                );
              }
              const taskCode = !projectFileUrl && !isBlock && !isLinkLabel ? detectTaskLink(code) : null;
              if (taskCode) {
                return (
                  <button
                    type="button"
                    onClick={() => dispatchTaskLink(taskCode)}
                    title={`打开任务 ${taskCode}`}
                    className="mx-[0.08em] inline-flex items-baseline whitespace-nowrap rounded-[5px] border border-primary/30 bg-primary/[0.08] px-1.5 py-[0.08em] font-mono text-[0.86em] font-medium text-primary transition-colors hover:border-primary/60 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {code}
                  </button>
                );
              }
              return (
                <code
                  className="mx-[0.08em] rounded-[5px] border border-border/60 bg-muted/75 px-1.5 py-[0.12em] font-mono text-[0.86em] font-normal text-foreground dark:border-white/[0.08] dark:bg-white/[0.07]"
                  {...props}
                >
                  {children}
                </code>
              );
            },
            pre({ children }: { children?: React.ReactNode }) {
              return (
                <div className="my-4 max-w-full overflow-hidden last:mb-0">
                  {children}
                </div>
              );
            },
            img({ src, alt }: { src?: string | Blob; alt?: string }) {
              if (projectFileUrl && workspaceDocumentPath && typeof src === "string") {
                const image = resolveWorkspaceLink(src, workspaceDocumentPath);
                return image?.kind === "workspace"
                  ? <img src={projectFileUrl(image.path)} alt={alt ?? ""} className="max-w-full" />
                  : <span>{alt}</span>;
              }
              // Workspace image artifacts: the model embeds produced figures
              // with markdown image syntax and a workspace-relative path
              // (e.g. deliverables/roc.png) or an absolute run path. Serve the
              // bytes through the workspace file API so they render inline.
              return (
                <MarkdownImage
                  src={typeof src === "string" ? src : undefined}
                  alt={alt}
                  threadId={genuiSessionId ?? undefined}
                />
              );
            },
            a({
              href,
              children,
            }: {
              href?: string;
              children?: React.ReactNode;
            }) {
              // Bare-text path matches surfaced by rehypePathLinks — clickable
              // file link, no code box (kept for backticked input via the code
              // handler above).
              if (href && href.startsWith(FILE_LINK_HREF_PREFIX)) {
                const encoded = href.slice(FILE_LINK_HREF_PREFIX.length);
                let raw: string;
                try {
                  raw = decodeURIComponent(encoded);
                } catch {
                  raw = encoded;
                }
                const link = detectFileLink(raw);
                if (!link || projectFileUrl) {
                  return <span><FileLinkLabelContext.Provider value={true}>{children}</FileLinkLabelContext.Provider></span>;
                }
                return (
                  <button
                    type="button"
                    onClick={() => openFile(link)}
                    title={`打开 ${link.display}`}
                    className="text-primary underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <FileLinkLabelContext.Provider value={true}>{children}</FileLinkLabelContext.Provider>
                  </button>
                );
              }
              const taskCode = parseTaskLinkHref(href);
              if (taskCode && !projectFileUrl) {
                return (
                  <button
                    type="button"
                    onClick={() => dispatchTaskLink(taskCode)}
                    title={`打开任务 ${taskCode}`}
                    className="-mx-0.5 inline-flex items-baseline whitespace-nowrap rounded px-1 font-medium text-primary underline decoration-primary/45 underline-offset-2 transition-colors hover:bg-primary/10 hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <FileLinkLabelContext.Provider value={true}>{children}</FileLinkLabelContext.Provider>
                  </button>
                );
              }
              const relativeFile = href ? resolveWorkspaceLink(href, workspaceDocumentPath ?? "") : null;
              if (relativeFile && (workspaceDocumentPath || isMarkdownFile(relativeFile.path))) {
                if (projectFileUrl && (!isMarkdownFile(relativeFile.path) || relativeFile.kind !== "workspace")) {
                  return <a href={projectFileUrl(relativeFile.path)} download>{children}</a>;
                }
                return (
                  <button
                    type="button"
                    onClick={() => openFile(relativeFile)}
                    title={`打开 ${relativeFile.display}`}
                    className="text-primary underline underline-offset-2 hover:text-foreground"
                  >
                    <FileLinkLabelContext.Provider value={true}>{children}</FileLinkLabelContext.Provider>
                  </button>
                );
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary no-underline hover:underline"
                >
                  <FileLinkLabelContext.Provider value={true}>{children}</FileLinkLabelContext.Provider>
                </a>
              );
            },
            blockquote({ children }: { children?: React.ReactNode }) {
              return (
                <blockquote className="my-4 border-l-2 border-border pl-4 text-muted-foreground">
                  {children}
                </blockquote>
              );
            },
            ul({ children }: { children?: React.ReactNode }) {
              return (
                <ul className="my-3.5 list-disc pl-6 [&>li:last-child]:mb-0 [&>li]:mb-1.5 [&>li]:leading-[1.75]">
                  {children}
                </ul>
              );
            },
            ol({ children }: { children?: React.ReactNode }) {
              return (
                <ol className="my-3.5 list-decimal pl-6 [&>li:last-child]:mb-0 [&>li]:mb-1.5 [&>li]:leading-[1.75]">
                  {children}
                </ol>
              );
            },
            details({ children, ...props }: React.HTMLAttributes<HTMLElement>) {
              return (
                <details
                  {...props}
                  className="my-4 rounded-md border border-border bg-[var(--color-surface)] px-3 py-2 [&[open]>summary]:mb-2"
                >
                  {children}
                </details>
              );
            },
            summary({ children, ...props }: React.HTMLAttributes<HTMLElement>) {
              return (
                <summary
                  {...props}
                  className="cursor-pointer select-none font-medium text-[var(--color-text-primary)] hover:text-[var(--color-text-secondary)]"
                >
                  {children}
                </summary>
              );
            },
            table({ children }: { children?: React.ReactNode }) {
              return (
                <div
                  className={cn(
                    "my-4 overflow-x-auto",
                    allowHorizontalOverflow && "overflow-visible"
                  )}
                >
                  <table
                    className={cn(
                      "w-full border-collapse text-[13.5px] leading-6 [&_td]:border [&_td]:border-border/75 [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-border/75 [&_th]:bg-muted/50 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold",
                      allowHorizontalOverflow && "min-w-max"
                    )}
                  >
                    {children}
                  </table>
                </div>
              );
            },
          }}
        >
          {content}
        </ReactMarkdown>
      </div>
    );
  }
);

MarkdownContent.displayName = "MarkdownContent";
