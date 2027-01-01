"use client";

import { memo, useId, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft, Check, ChevronDown, CompassDrawing, Download, FileCode, FileSpreadsheet,
  Image as ImageIcon, MessageSquare, Package, Paperclip, Pencil, X,
} from "kubai-icons-react/line";
import { MarkdownSidebar, SidebarTabSlots } from "@/app/hooks/useMarkdownSidebar";
import { SelectionActionMenu } from "../SelectionActionMenu";
import { ArtifactComments, type SendComments } from "./ArtifactComments";
import { ArtifactNotePopover } from "./ArtifactNotePopover";
import type { ReviewNote } from "./artifactReview";
import { useArtifactComments } from "./useArtifactComments";
import { getConfig } from "@/lib/config";
import {
  refLabel, sameRef, type ArtifactFile, type ChatArtifact, type Revision, type Reference,
} from "@/lib/chatArtifacts";
import "./artifacts.css";

type Props = {
  item: Reference;
  doc: ChatArtifact;
  selected?: Reference;
  sent?: ReviewNote[];
  initialNoteId?: string;
  graphic?: React.ReactNode;
  onView: (item: Reference) => void;
  onSave: (id: string, revision: Revision) => void;
  onAdopt: (item: Reference) => void;
  onAsk?: (item: Reference) => void;
  onSendComments?: SendComments;
  onDismiss: () => void;
};

async function readFile(file: ArtifactFile, signal?: AbortSignal) {
  if (file.content !== undefined) return new Blob([file.content], { type: file.type + ";charset=utf-8" });
  if (file.url?.startsWith("/api/workspace/file?")) {
    const response = await fetch(file.url, { signal, cache: "no-store" });
    if (!response.ok) throw new Error("工作区文件暂时无法读取");
    return response.blob();
  }
  const config = getConfig();
  if (!config || !file.url) throw new Error("无法连接工作区");
  const headers: Record<string, string> = {};
  if (config.langsmithApiKey) headers["X-Api-Key"] = config.langsmithApiKey;
  const response = await fetch(config.deploymentUrl.replace(/\/+$/, "") + file.url, {
    headers, signal, cache: "no-store",
  });
  if (!response.ok) throw new Error("附件暂时无法读取");
  return response.blob();
}

function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Only auto-preview small, immutable task snapshots. Workspace references may
// change over time, so leave those as explicit downloads.
function useReport(file?: ArtifactFile) {
  const [loaded, setLoaded] = useState<{ url: string; text?: string }>();
  const url = file?.url;
  useEffect(() => {
    if (!file || !url) return;
    const controller = new AbortController();
    readFile(file, controller.signal).then(blob => blob.text()).then(text => {
      if (!controller.signal.aborted) setLoaded({ url, text });
    }).catch(() => {
      if (!controller.signal.aborted) setLoaded({ url });
    });
    return () => controller.abort();
  }, [file, url]);
  return url ? loaded?.url === url ? loaded.text : null : undefined;
}

// A comment keystroke should not reparse the report or disturb its live ranges.
const Document = memo(function Document({ body }: { body: string }) {
  return <div className="art-markdown">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml allowedElements={[
      "p", "strong", "em", "del", "ul", "ol", "li", "blockquote", "h1", "h2", "h3",
      "h4", "h5", "h6", "table", "thead", "tbody", "th", "td", "tr", "pre", "code", "br", "hr",
    ]} unwrapDisallowed>{body}</Markdown>
  </div>;
});

export default function ArtifactReader({
  item, doc, selected, sent, initialNoteId, graphic, onView, onSave, onAdopt, onAsk, onSendComments, onDismiss,
}: Props) {
  const titleId = useId();
  const sidebar = useContext(MarkdownSidebar);
  const slots = useContext(SidebarTabSlots);
  const [hosts, setHosts] = useState<{ label: HTMLElement; version: HTMLElement; actions: HTMLElement }>();
  useLayoutEffect(() => {
    if (!slots) return;
    const { label, version, actions } = slots;
    if (label.current && version.current && actions.current) {
      setHosts({ label: label.current, version: version.current, actions: actions.current });
    }
  }, [slots]);
  const confirmLeave = sidebar?.confirmLeave;
  const [target, setTarget] = useState(initialNoteId ? { id: initialNoteId } : null);
  const documentArea = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<Revision | null>(null);
  const [preview, setPreview] = useState(false);
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const [back, setBack] = useState<Reference | null>(null);
  const [failed, setFailed] = useState<string>();
  const plan = doc.kind === "plan";
  const versions = doc.versions;
  const current = versions[item.version - 1];
  const attachments = current.files ?? [];
  const reportFile = !plan ? attachments.find(file =>
    file.size && file.size <= 2 * 1024 * 1024 && /\.md$/i.test(file.name) && file.url?.startsWith("/api/tasks/")
  ) : undefined;
  const report = useReport(reportFile);
  const body = report || current.body;
  const sources = current.sources ?? [];
  async function download(file: ArtifactFile) {
    setFailed(undefined);
    try {
      saveBlob(file.name, await readFile(file));
    } catch {
      setFailed(file.name);
    }
  }
  const adopted = sameRef(selected, item);
  const ready = !editing && report !== null;
  const comments = useArtifactComments(scroll, sent, ready, adopted);
  const changed = editing && (editing.body !== current.body || editing.title !== current.title);
  const reviewing = Boolean(comments.draft || comments.notes.length || (ready && (sent?.length || target)));
  const dirty = changed || comments.dirty;
  const canSave = changed && editing.title.trim() && editing.body.trim();
  const kind = plan ? "方案" : "结果";

  useEffect(() => {
    const el = dialog.current;
    if (!el) {
      panel.current?.focus({ preventScroll: true });
      return;
    }
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    if (!dirty || !confirmLeave) return;
    confirmLeave.current = action => setDiscard(() => action);
    return () => { confirmLeave.current = null; };
  }, [dirty, confirmLeave]);

  useEffect(() => {
    if (item.showFiles) {
      scroll.current?.querySelector(".art-files")?.scrollIntoView({ block: "end" });
    } else {
      scroll.current?.scrollTo(0, 0);
    }
  }, [item, preview, report]);

  // The same tab can already be open on another revision or a source plan.
  // Jumping within this page should preserve every pending comment.
  useLayoutEffect(() => {
    if (!slots) return;
    slots.reveal.current = ({ id, version, noteId }) => {
      const navigate = () => {
        if (!editing && sameRef(item, { id, version })) {
          if (comments.draft?.text.trim()) comments.save();
          else comments.edit(null);
          comments.setExpanded(false);
        } else {
          comments.clear();
          setEditing(null);
          setPreview(false);
          setBack(null);
          onView({ id, version });
        }
        setTarget({ id: noteId });
      };
      if (changed || (comments.dirty && !sameRef(item, { id, version }))) setDiscard(() => navigate);
      else navigate();
    };
    return () => { slots.reveal.current = null; };
  });

  function leaveDocument(action: () => void) {
    if (comments.dirty) setDiscard(() => action);
    else {
      comments.clear();
      action();
    }
  }

  function closeOrCancel() {
    if (discard) return setDiscard(null);
    if (!editing) return leaveDocument(onDismiss);
    const cancel = () => {
      setEditing(null);
      setPreview(false);
    };
    if (changed) setDiscard(() => cancel);
    else cancel();
  }

  function exportDocument() {
    const content = [
      "# " + current.title,
      [kind, refLabel(item), current.author].join(" · "),
      ...sources.map(source => "依据 " + refLabel(source)),
      current.summary, body,
      attachments.length ? "### 附件\n\n" + attachments.map(file => "- " + file.name).join("\n") : "",
    ].filter(Boolean).join("\n\n");
    saveBlob(item.id + "-v" + item.version + ".md", new Blob([content], { type: "text/markdown;charset=utf-8" }));
  }

  const showPicker = !editing && versions.length > 1 && sidebar?.preview?.slots === slots;
  const versionPicker = (
    <label className="art-picker">
      v{item.version}
      {!editing && versions.length > 1 && <>
        <ChevronDown trigger="none" size={12} />
        <select aria-label={kind + "版本"} value={item.version}
          onChange={e => {
            const version = Number(e.target.value);
            leaveDocument(() => onView({ id: item.id, version }));
          }}>
          {versions.map((_, i) => (
            <option key={i} value={i + 1}>v{i + 1}{i === versions.length - 1 ? " · 最新" : ""}
              {sameRef(selected, { id: item.id, version: i + 1 }) ? " · 已采纳" : ""}
            </option>
          )).reverse()}
        </select>
      </>}
    </label>
  );
  const goBack = back && !editing && (
    <button type="button" className="art-icon" aria-label="返回结果" title="返回结果" onClick={() => leaveDocument(() => {
      onView(back);
      setBack(null);
    })}><ArrowLeft trigger="none" size={17} /></button>
  );
  const downloadButton = !editing && (
    <button type="button" className="art-icon" disabled={report === null} title="下载 Markdown" aria-label="下载 Markdown"
      onClick={exportDocument}><Download trigger="none" size={17} /></button>
  );
  const sheet = (
    <div className="art-sheet">
      {slots ? hosts && <>
        {createPortal(<span title={current.title}>{kind} {item.id}<span className={showPicker ? "sr-only" : "side-revision"}> v{item.version}</span></span>, hosts.label)}
        {showPicker && createPortal(versionPicker, hosts.version)}
        {sidebar?.preview?.slots === slots && createPortal(<>{goBack}{downloadButton}</>, hosts.actions)}
      </> : (
        <header className="art-bar">
          {goBack}
          <span className={plan ? "art-kind plan" : "art-kind result"}>
            {plan ? <CompassDrawing trigger="none" size={18} /> : <Package trigger="none" size={18} />}
            {kind}
          </span>
          <span className="art-id">{item.id}</span>
          {!editing && versionPicker}
          <span className="art-grow" />
          {downloadButton}
          {!sidebar && <button className="art-icon" aria-label={editing ? "退出编辑" : "关闭文档"}
            onClick={closeOrCancel}><X size={20} /></button>}
        </header>
      )}
      <div className="art-doc" ref={documentArea} tabIndex={-1}>
        {reviewing && <>
          {/* Turbopack's CSS parser does not yet recognize the Highlight API. */}
          <style>{"::highlight(jw-artifact-comments) { background-color: rgb(248 183 45 / 20%); text-decoration: underline #db9a22; }"}</style>
          {!discard && (!slots || sidebar?.preview?.slots === slots) &&
            <ArtifactNotePopover comments={comments} scroll={scroll} target={ready ? target : null} onReveal={setTarget} />}
        </>}
        {onSendComments && !editing && !discard && (
          <SelectionActionMenu containerRef={documentArea} onAnnotate={comments.add} />
        )}
        <div data-markdown-scroll className="art-scroll" ref={scroll} tabIndex={0}>
          <article className="art-paper" data-jw-artifact-selectable={!editing || undefined}>
            {editing ? (
              <>
                <h2 id={titleId} className="art-edit-title">修改方案</h2>
                <input aria-label="方案标题" className="art-title-input" value={editing.title}
                  onChange={e => setEditing({ ...editing, title: e.target.value })} maxLength={80} />
                <div className="art-mode">
                  <button aria-pressed={!preview} onClick={() => setPreview(false)}>Markdown</button>
                  <button aria-pressed={preview} onClick={() => setPreview(true)}>预览</button>
                </div>
                {preview ? <Document body={editing.body} /> :
                  <textarea aria-label="方案正文" className="art-edit" value={editing.body}
                    onChange={e => setEditing({ ...editing, body: e.target.value })} />}
              </>
            ) : (
              <>
                <h2 id={titleId}>{current.title}</h2>
                <div className="art-byline">
                  <span>{current.author}</span>
                  {doc.code && <><span>·</span><span>{doc.code}</span></>}
                  {sources.map(source => (
                    <button key={source.id} className="art-link" onClick={() => leaveDocument(() => { setBack(item); onView(source); })}>
                      依据 {refLabel(source)}
                    </button>
                  ))}
                  {adopted && <span className="art-approved"><Check trigger="none" size={14} /> 已采纳</span>}
                </div>
                {current.summary && current.summary !== body && <p className="art-conclusion">{current.summary}</p>}
                {graphic}
                {report === null && <p role="status">正在读取报告…</p>}
                {reportFile && report === undefined && <p role="status">报告暂时无法读取，以下为会话原文。</p>}
                {report !== null && <Document body={body} />}
                {attachments.length > 0 && (
                  <section className="art-files" aria-label="附件">
                    <h3>附件 <span>{attachments.length}</span></h3>
                    {attachments.map((file, index) => {
                      const Glyph = file.type === "text/csv" ? FileSpreadsheet : file.type.startsWith("image/") ? ImageIcon : FileCode;
                      return <button key={file.name + index} onClick={() => download(file)} aria-label={"下载 " + file.name}>
                        <Glyph trigger="none" size={17} />{file.name}<span className="art-grow" /><Download trigger="none" size={16} />
                      </button>;
                    })}
                    {failed && <p role="alert">{failed} 下载失败，请重试。</p>}
                  </section>
                )}
              </>
            )}
          </article>
        </div>
      </div>
      {(discard || plan || attachments.length > 0 || comments.notes.length > 0 || onAsk) && <footer className="art-actions">
        {discard ? (
          <>
            <small role="alert">{comments.dirty ? "放弃未发送的批注？" : "放弃未保存的修改？"}</small>
            <span className="art-grow" />
            <button className="art-btn" onClick={() => setDiscard(null)}>继续编辑</button>
            <button className="art-btn primary" onClick={() => { setDiscard(null); comments.clear(); discard(); }}>放弃</button>
          </>
        ) : onSendComments && comments.notes.length > 0 ? (
          <ArtifactComments comments={comments} doc={doc} item={item} onSend={onSendComments} />
        ) : editing && plan ? (
          <>
            <button className="art-btn" onClick={closeOrCancel}>取消</button>
            <span className="art-grow" />
            <button className="art-btn primary" disabled={!canSave} onClick={() => {
              onSave(doc.id, { title: editing.title.trim(), body: editing.body.trim(), author: "你" });
              setEditing(null);
              setPreview(false);
            }}>保存为 v{versions.length + 1}</button>
          </>
        ) : plan ? (
          <>
            <button className="art-btn" disabled={!!comments.draft} onClick={() => setEditing(current)}>
              <Pencil trigger="none" size={15} />修改方案
            </button>
            <span className="art-grow" />
            <button className="art-btn primary" disabled={adopted || !!comments.draft} onClick={() => onAdopt(item)}>
              <Check trigger="none" size={16} />{adopted ? "已采纳" : "采纳此方案"}
            </button>
          </>
        ) : (
          <>
            {attachments.length > 0 && <button className="art-btn" onClick={() => scroll.current?.querySelector(".art-files")?.scrollIntoView({ block: "end" })}>
              <Paperclip trigger="none" size={15} />附件 · {attachments.length}
            </button>}
            <span className="art-grow" />
            {onSendComments && !comments.draft && <small className="art-hint">选中文字可批注</small>}
            {!sidebar && onAsk && <button className="art-btn primary" onClick={() => onAsk(item)}>
              <MessageSquare trigger="none" size={16} />追问结果
            </button>}
          </>
        )}
      </footer>}
    </div>
  );

  if (sidebar) {
    return (
      <section ref={panel} tabIndex={-1} aria-label={kind + "预览 " + item.id}
        className="art-ui art-panel"
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
            !event.currentTarget.contains(event.target as Node)) return;
          event.preventDefault();
          event.stopPropagation();
          if (documentArea.current?.querySelector("[data-jw-selection-popover]")) return;
          if (comments.draft && !discard) comments.edit(null);
          else if (comments.expanded && !discard) comments.setExpanded(false);
          else closeOrCancel();
        }}>
        {sheet}
      </section>
    );
  }

  return (
    <dialog
      ref={dialog} className="art-dialog" aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); closeOrCancel(); }}
      onClick={e => { if (e.target === e.currentTarget && !editing) onDismiss(); }}
    >
      {sheet}
    </dialog>
  );
}
