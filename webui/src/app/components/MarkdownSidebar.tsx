"use client";

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Button } from "@/components/ui/button";

export function SidebarBody({ children }: { children: ReactNode }) {
  const preview = useContext(MarkdownSidebar)?.preview;
  return <>
    <div className={preview ? "hidden" : "contents"}>{children}</div>
    {preview && <div key={preview.id} data-markdown-preview className="min-h-0 flex-1">{preview.content}</div>}
  </>;
}

export function ReadOnlyMarkdown({ path, label, load, download, truncated, onClose, render }: {
  path: string;
  label?: string;
  load: () => Promise<string>;
  download?: ReactNode;
  truncated?: boolean;
  onClose: () => void;
  render?: (content: string) => ReactNode;
}) {
  const [data, setData] = useState<string>();
  const [error, setError] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    section.current?.focus({ preventScroll: true });
    let cancelled = false;
    load().then(text => { if (!cancelled) setData(text); }, () => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [load]);
  return <section
    aria-label={`文件预览 ${path}`}
    tabIndex={-1}
    ref={section}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    }}
    className="flex h-full min-h-0 flex-col p-3 outline-none"
  >
    <header className="flex items-center gap-2 border-b border-border pb-2 text-sm">
      <Button size="sm" variant="ghost" onClick={onClose} aria-label="关闭预览">返回</Button>
      <span className="min-w-0 flex-1 truncate font-medium" title={path}>{label || path}</span>
      {download}
    </header>
    {label && <p className="mt-2 break-all px-2 text-xs text-muted-foreground">{path}</p>}
    {truncated && <p className="p-2 text-xs text-muted-foreground">预览显示前 2 MB，下载可查看完整文件。</p>}
    <div className="prose min-h-0 max-w-none flex-1 overflow-auto break-words p-2 text-[15px] leading-relaxed text-inherit [&_h1]:mb-3 [&_h1]:text-[1.25em] [&_h2]:text-[1.15em]">
      {error ? <p role="alert">无法加载文件内容。</p> : data === undefined ? "正在加载…" : !data ? "文件为空" : render ? render(data) :
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) => href && /^https?:\/\//i.test(href)
            ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
            : <span>{children}</span>,
        }}>{data}</ReactMarkdown>}
    </div>
  </section>;
}
