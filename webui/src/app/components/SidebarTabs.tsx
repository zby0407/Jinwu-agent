"use client";

import { useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { stripSwarmPrefix } from "@/lib/taskLink";
import { ArrowUpRight, ClipboardCheck, FileText, Globe, Maximize2, Minimize2, Plus, Search, X } from "@/components/kubai-icons";
import { MarkdownSidebar, SidebarTabSlots } from "../hooks/useMarkdownSidebar";
import { listProject, openProjectFile, useProjectFilesAnchor, visibleEntry } from "../hooks/useSidebarFiles";
import "./sidebar-tabs.css";

type Tool = { id: string; label: string; Icon: typeof FileText; count?: number; countLabel?: string };

function parseAddress(text: string) {
  if (!/^https?:\/\/|^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(text)) return;
  try {
    const url = new URL(/^https?:/i.test(text) ? text : "http://" + text);
    if (!url.username && !url.password) return url;
  } catch { /* Incomplete address. */ }
}

function StartPage({ tools }: { tools: Tool[] }) {
  const sidebar = useContext(MarkdownSidebar)!;
  const [query, setQuery] = useState("");
  const { anchor, threadId } = useProjectFilesAnchor();
  const { data, isLoading, error } = useSWR(anchor ? ["sidebar-files", anchor] : null,
    ([, id]) => listProject(id, "", true), { revalidateOnFocus: false, shouldRetryOnError: false });
  const text = query.trim().toLowerCase();
  const url = parseAddress(query.trim());
  const matches = tools.filter(tool => tool.label.toLowerCase().includes(text));
  const files = (data?.entries ?? [])
    .filter(entry => entry.type === "file" && visibleEntry(entry) && entry.path.toLowerCase().includes(text))
    .sort((a, b) => b.mtime - a.mtime).slice(0, text ? 40 : 3);
  function openAddress() {
    if (!url) return;
    const { href, host } = url;
    sidebar.open(() => <>
      <a className="side-url" href={href} target="_blank" rel="noopener noreferrer" title="在浏览器中打开">
        <span className="truncate">{href}</span><ArrowUpRight variant="outline" size={15} />
      </a>
      <iframe title={host} src={href} className="min-h-0 w-full flex-1 bg-white"
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-forms" />
    </>, { key: "url:" + href, title: host, kind: "web" });
  }
  return <div className="side-start">
    <div className="side-launcher">
      <form role="search" className="side-search" onSubmit={event => {
        event.preventDefault();
        if (!text) return;
        if (url) openAddress();
        else if (matches.length) sidebar.openTool(matches[0].id);
        else if (anchor && files.length) openProjectFile(sidebar, anchor, files[0], !threadId);
      }}>
        <Search variant="outline" size={17} aria-hidden />
        <input type="search" aria-label="搜索文件或输入 URL" placeholder="搜索文件或输入 URL"
          autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
      </form>
      {!!matches.length && <section>
        <h3>打开</h3>
        <div className="side-tiles">
          {matches.map(({ id, Icon, label, count }) => <button type="button" key={id} onClick={() => sidebar.openTool(id)}>
            <Icon variant="outline" size={18} aria-hidden />
            <span>{label}{!!count && <small>{count}</small>}</span>
          </button>)}
        </div>
      </section>}
      {url ? <button className="side-recent" type="button" onClick={openAddress}>
        <Globe variant="outline" size={17} /><span>打开网页<small>{url.href}</small></span>
      </button> : files.length && anchor ? <section>
        <h3>{text ? "文件" : "最近修改"}</h3>
        {files.map(entry => <button type="button" className="side-recent" key={JSON.stringify([entry.sourceRun, entry.path])}
          title={entry.path} onClick={() => openProjectFile(sidebar, anchor, entry, !threadId)}>
          <FileText variant="outline" size={16} aria-hidden />
          <span>{entry.name}<small>{[stripSwarmPrefix(entry.sourceLabel || ""), entry.path.slice(0, -entry.name.length).replace(/\/$/, "")].filter(Boolean).join(" · ") || "项目文件"}</small></span>
        </button>)}
        {text && (data?.truncated || data?.incomplete) && <p>仅显示部分项目文件</p>}
      </section> : text && !matches.length && <p role="status">{isLoading ? "正在搜索…" : error ? "无法加载项目文件" : "没有匹配的工具或文件"}</p>}
    </div>
  </div>;
}

export function SidebarTabs({ label, tools, open, expanded, onExpand, taskTitle, children }: {
  label: string;
  tools: Tool[];
  open: boolean;
  expanded: boolean;
  onExpand: (value: boolean) => void;
  taskTitle?: (id: string) => string | undefined;
  children: (key: string, active: boolean) => ReactNode;
}) {
  const sidebar = useContext(MarkdownSidebar)!;
  const { items, active, select, requestClose, openTool } = sidebar;
  const prefix = useId();
  const list = useRef<HTMLDivElement>(null);
  const [mountTools, setMountTools] = useState(open);
  if (open && !mountTools) setMountTools(true);
  useLayoutEffect(() => {
    if (!open) return;
    const tab = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    tab?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, open, items.length]);
  const ExpandIcon = expanded ? Minimize2 : Maximize2;
  const expandLabel = expanded ? "还原右侧栏" : "放大右侧栏";
  return <>
    <div className="side-bar">
      <div className="side-strip" ref={list} role="tablist" aria-label={label}
        onWheel={event => {
          const strip = event.currentTarget;
          if (strip.scrollWidth > strip.clientWidth && !event.deltaX) strip.scrollLeft += event.deltaY;
        }}>
        {items.map((item, index) => {
          const tool = tools.find(tool => tool.id === item.key);
          const selected = active === item.key;
          const title = tool?.label ?? (item.kind === "new" ? "新标签页" :
            item.kind === "tool" ? taskTitle?.(item.key.slice(5)) || "任务详情" : item.title);
          const Icon = tool?.Icon ?? (item.kind === "new" ? Plus : item.kind === "web" ? Globe :
            item.kind === "tool" ? ClipboardCheck : FileText);
          return <div className="side-tab" data-kind={item.kind} key={item.key} data-active={selected} role="presentation">
            <button type="button" role="tab" aria-selected={selected} title={item.slots ? undefined : title}
              id={prefix + "tab" + index} aria-controls={prefix + "pane" + index} tabIndex={selected ? 0 : -1}
              onClick={() => select(item.key)}
              onKeyDown={event => {
                const next = ({ ArrowLeft: (index + items.length - 1) % items.length, ArrowRight: (index + 1) % items.length,
                  Home: 0, End: items.length - 1 } as Record<string, number>)[event.key];
                if (event.key === "Delete") {
                  event.preventDefault();
                  requestClose(item.key);
                  requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus());
                }
                if (typeof next !== "number") return;
                event.preventDefault();
                select(items[next].key);
                list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
              }}>
              <Icon variant="outline" size={15} aria-hidden />
              {item.slots ? <span className="truncate" ref={item.slots.label} /> : <span className="truncate">{title}</span>}
              {!!tool?.count && <small aria-label={tool.countLabel}>{tool.count}</small>}
            </button>
            {item.slots && <span className="side-version" ref={item.slots.version} />}
            <button type="button" className="side-x" title="关闭标签页" aria-label={"关闭 " + title}
              aria-labelledby={item.slots ? prefix + "close" + index + " " + prefix + "tab" + index : undefined}
              onClick={() => requestClose(item.key)}>
              {item.slots && <span id={prefix + "close" + index} className="sr-only">关闭</span>}
              <X variant="outline" size={14} aria-hidden />
            </button>
          </div>;
        })}
      </div>
      {active !== "new" && <button type="button" aria-label="新建标签页" title="新建标签页" onClick={() => openTool("new")}><Plus variant="outline" size={17} /></button>}
      {items.map(item => item.slots && <div key={item.key} hidden={active !== item.key}
        className="side-actions" ref={item.slots.actions} />)}
      <button type="button" title={expandLabel} aria-label={expandLabel} onClick={() => onExpand(!expanded)}><ExpandIcon variant="outline" size={15} /></button>
    </div>
    {items.map((item, index) => {
      const selected = item.key === active;
      return <div key={item.key} role="tabpanel" id={prefix + "pane" + index} aria-labelledby={prefix + "tab" + index}
        hidden={!selected} className="side-pane" data-markdown-preview={selected && item.content ? "" : undefined}>
        <MarkdownSidebar.Provider value={{ ...sidebar, confirmLeave: item.confirmLeave }}>
          <SidebarTabSlots.Provider value={item.slots}>
            {item.kind === "new" ? open && selected && <StartPage tools={tools} /> :
              item.content ?? (mountTools && children(item.key, open && selected))}
          </SidebarTabSlots.Provider>
        </MarkdownSidebar.Provider>
      </div>;
    })}
  </>;
}
