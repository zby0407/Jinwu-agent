"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { ReadOnlyMarkdown } from "../MarkdownSidebar";
import { MarkdownSidebar } from "@/app/hooks/useMarkdownSidebar";
import { isMarkdownFile } from "@/lib/fileLink";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, CircleAlert, Download, Eye, FileText, Plus, ChartBar, Search, Trash } from "@/components/kubai-icons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { TaskActor, TaskArtifact, TaskArtifactInput, TaskClient, TaskConversation, TaskPriority, TaskResult, TaskStatus, TaskSwarmBranch, TaskSwarmComparisonRow } from "@/lib/tasks";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import type { WorkspaceEntry } from "@/app/api/workspace/route";

export const statusNames: Record<TaskStatus, string> = {
  backlog: "Backlog", todo: "Todo", in_progress: "In progress", in_review: "In review", done: "Done", canceled: "Canceled",
};
export const priorityNames: Record<TaskPriority, string> = { urgent: "紧急", high: "高", normal: "普通", low: "低" };

export function StatusMark({ status }: { status: TaskStatus }) {
  return <span className="task-status-mark" data-status={status} aria-label={statusNames[status]} />;
}

export function PriorityMark({ priority }: { priority: TaskPriority }) {
  const Icon = { urgent: CircleAlert, high: ArrowUp, normal: ChartBar, low: ArrowDown }[priority];
  return <span className="task-priority" data-priority={priority} title={`${priorityNames[priority]}优先级`}><Icon size={14} aria-hidden="true" /><span className="sr-only">{priorityNames[priority]}优先级</span></span>;
}

export function TaskTime({ value }: { value: string }) {
  return <time dateTime={value} title={new Date(value).toLocaleString("zh-CN")}>{new Date(value).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })}</time>;
}

export function relativeTime(value: string) {
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)} 天前`;
  return new Date(value).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export function actorName(actor: TaskActor) {
  return { user: "你", agent: "Agent", bot: "金乌 bot", research: "研究会话", system: "系统" }[actor.kind];
}

export function TaskMarkdown({ content }: { content: string }) {
  return <MarkdownContent content={content} className="task-markdown text-sm" />;
}

export function CollapsibleTaskMarkdown({
  content,
  maxHeight = 220,
  defaultExpanded = false,
}: {
  content: string;
  maxHeight?: number;
  defaultExpanded?: boolean;
}) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [overflows, setOverflows] = useState(false);
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      setOverflows(el.scrollHeight > maxHeight + 28);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [content, maxHeight]);

  const collapsed = overflows && !expanded;

  return (
    <div className="task-collapsible">
      <div
        className="task-collapsible-body"
        data-collapsed={collapsed ? "true" : "false"}
        style={collapsed ? { maxHeight } : undefined}
      >
        <div ref={innerRef}>
          <TaskMarkdown content={content} />
        </div>
        {collapsed && <div className="task-collapsible-fade" aria-hidden="true" />}
      </div>
      {overflows && (
        <button
          type="button"
          className="task-collapsible-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(current => !current)}
        >
          {expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          <span>{expanded ? "收起内容" : "展开全部"}</span>
        </button>
      )}
    </div>
  );
}

const branchStates: Record<string, string> = {
  pending: "待派发", starting: "启动中", running: "运行中", done: "已完成", finished_open: "待交付",
  failed: "失败", interrupted: "已中断", canceled: "已取消", superseded: "已失效", unknown: "状态未知",
};

export function SwarmBranches({ branches = [], comparisons = [], onSelectTask, hideKeys }: {
  branches?: TaskSwarmBranch[]; comparisons?: TaskSwarmComparisonRow[]; onSelectTask?: (id: string) => void; hideKeys?: boolean;
}) {
  // The report can order branches differently or cover only part of the task list.
  const rows = [
    ...comparisons.map(result => ({ result, branch: branches.find(b => b.branch_key === result.branch_key) })),
    ...branches.filter(b => !comparisons.some(row => row.branch_key === b.branch_key)).map(branch => ({ branch, result: null })),
  ];
  if (!rows.length) return null;
  return <ul className="task-swarm-branches" aria-label="验证分支">
    {rows.map(({ branch, result }, index) => <li key={`${result?.branch_key ?? branch?.branch_key}-${index}`}>
      {branch ? <button type="button" disabled={!branch.task_id || !onSelectTask} onClick={() => branch.task_id && onSelectTask?.(branch.task_id)}>
        {!hideKeys && <span className="task-code" title={branch.branch_key}>{branch.branch_key}</span>}
        <span>{branch.task_code && <span className="task-code">{branch.task_code} · </span>}{branch.title}</span>
        <span data-state={branch.branch_state}>{branchStates[branch.branch_state] ?? branch.branch_state}</span>
      </button> : <code>{result?.branch_key}</code>}
      {result && <dl className="task-swarm-comparison">
        <dt>{result.verdict ? "判定" : "结果"}</dt>
        <dd className="task-swarm-verdict"><span data-outcome={result.outcome}>{result.outcome}</span>{result.verdict && <strong>{result.verdict}</strong>}</dd>
        {result.key_metrics && <><dt>核心指标</dt><dd>{result.key_metrics}</dd></>}
        {result.vs_baseline && <><dt>相对基线</dt><dd>{result.vs_baseline}</dd></>}
        {result.statistical_note && <><dt>统计说明</dt><dd>{result.statistical_note}</dd></>}
      </dl>}
    </li>)}
  </ul>;
}

export function ArtifactFields({ value, onChange, conversations, defaultThread, showAdd = true }: {
  value: TaskArtifactInput[]; onChange: (value: TaskArtifactInput[]) => void;
  conversations: TaskConversation[]; defaultThread?: string | null; showAdd?: boolean;
}) {
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [files, setFiles] = useState<WorkspaceEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [fileError, setFileError] = useState("");
  const [fileQuery, setFileQuery] = useState("");
  const pickerThread = pickerIndex === null ? null : value[pickerIndex]?.thread_id || null;

  useEffect(() => {
    if (!pickerThread) {
      setFiles([]);
      setTruncated(false);
      setLoadingFiles(false);
      setFileError("");
      return;
    }
    const controller = new AbortController();
    setFiles([]);
    setTruncated(false);
    setLoadingFiles(true);
    setFileError("");
    const query = new URLSearchParams({ recursive: "1", threadId: pickerThread });
    void fetch(`/api/workspace?${query}`, { signal: controller.signal })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(body?.error || "无法加载会话文件。");
        setFiles((body?.entries ?? []).filter((entry: WorkspaceEntry) => entry.type === "file"));
        setTruncated(Boolean(body?.truncated));
      })
      .catch(cause => {
        if (!controller.signal.aborted) {
          setFiles([]);
          setTruncated(false);
          setFileError(cause instanceof Error ? cause.message : "无法加载会话文件。");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoadingFiles(false); });
    return () => controller.abort();
  }, [pickerThread]);

  function update(index: number, field: keyof TaskArtifactInput, text: string) {
    if (field === "thread_id") {
      setFiles([]);
      setTruncated(false);
      setFileError("");
      setFileQuery("");
      setLoadingFiles(Boolean(text));
    }
    onChange(value.map((artifact, position) => position === index ? { ...artifact, [field]: text, ...(field === "thread_id" ? { path: "" } : {}) } : artifact));
  }
  const matchingFiles = files.filter(file => `${file.path} ${file.name}`.toLocaleLowerCase().includes(fileQuery.trim().toLocaleLowerCase()));
  return <div className="task-artifact-fields">
    {value.map((artifact, index) => <fieldset className="task-attachment-input" key={index}>
      <legend>产物 {index + 1}</legend>
      <label>来源会话<select required value={artifact.thread_id} onChange={event => update(index, "thread_id", event.target.value)}>
        <option value="">选择会话</option>
        {conversations.map(thread => <option key={thread.thread_id} value={thread.thread_id}>{thread.title}</option>)}
        {artifact.thread_id && !conversations.some(thread => thread.thread_id === artifact.thread_id) && <option value={artifact.thread_id}>{artifact.thread_id}</option>}
      </select></label>
      <label>文件相对路径<input required value={artifact.path} placeholder="deliverables/report.md" onChange={event => update(index, "path", event.target.value)} /></label>
      <div className="task-file-picker-trigger"><button type="button" className="task-text-button" disabled={!artifact.thread_id} aria-expanded={pickerIndex === index} onClick={() => { setPickerIndex(current => current === index ? null : index); setFileQuery(""); }}><Search size={14} />{pickerIndex === index ? "收起文件选择" : "选择已有文件"}</button></div>
      {pickerIndex === index && <div className="task-file-picker" aria-label="会话文件">
        <label className="task-search"><Search size={14} /><input type="search" aria-label="搜索会话文件" placeholder="搜索文件名或路径…" value={fileQuery} onChange={event => setFileQuery(event.target.value)} /></label>
        {loadingFiles ? <p role="status" className="task-hint">正在读取会话文件…</p> : fileError ? <p role="alert" className="task-error">{fileError}</p> : matchingFiles.length ? <div className="task-file-picker-list">{matchingFiles.map(file => <button type="button" key={file.path} onClick={() => { update(index, "path", file.path); setPickerIndex(null); }}><FileText size={14} /><span>{file.path}</span><small>{Math.max(1, Math.round(file.size / 1024))} KB</small></button>)}</div> : <p className="task-hint">{files.length ? "没有匹配的文件。" : "此会话工作区中没有可附加的文件。"}</p>}
        {truncated && <p className="task-hint">文件较多，仅显示前 2000 个结果。</p>}
      </div>}
      <label>显示名称<input maxLength={240} value={artifact.label ?? ""} placeholder="使用文件名" onChange={event => update(index, "label", event.target.value)} /></label>
      <button type="button" className="task-icon-button" aria-label={`移除产物 ${index + 1}`} onClick={() => { setPickerIndex(null); onChange(value.filter((_, position) => position !== index)); }}><Trash size={15} /></button>
    </fieldset>)}
    {showAdd && value.length < 50 && <button type="button" className="task-text-button" onClick={() => onChange([...value, { thread_id: defaultThread ?? "", path: "" }])}><Plus size={14} />附加会话文件</button>}
    {value.length > 0 && <p className="task-hint">填写会话工作目录内的文件路径，提交后保存产物快照。</p>}
  </div>;
}

const textArtifact = /\.(md|markdown|txt|csv|tsv|json|jsonl|log|ya?ml|toml|xml|py|r|jl|m|tex|bib|rst|ini|cfg|sh)$/i;

export function ArtifactList({ artifacts, client }: { artifacts: TaskArtifact[]; client: TaskClient }) {
  const sidebar = useContext(MarkdownSidebar);
  const [preview, setPreview] = useState<{ artifact: TaskArtifact; text?: string; url?: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (urlRef.current) URL.revokeObjectURL(urlRef.current); };
  }, []);

  async function open(artifact: TaskArtifact, download: boolean) {
    if (!download && sidebar && isMarkdownFile(artifact.filename, artifact.media_type)) {
      setError("");
      sidebar.open(close => <ReadOnlyMarkdown
        path={artifact.path}
        label={artifact.label}
        load={async () => (await client.artifact(artifact)).slice(0, 2_000_000).text()}
        truncated={artifact.size_bytes > 2_000_000}
        download={<button type="button" className="task-text-button" onClick={() => void open(artifact, true)}>下载</button>}
        onClose={close}
      />);
      return;
    }
    setBusy(artifact.id);
    setError("");
    try {
      const blob = await client.artifact(artifact);
      if (!mounted.current) return;
      if (download) {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = artifact.filename;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else if (artifact.media_type.startsWith("image/") && artifact.media_type !== "image/svg+xml") {
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = URL.createObjectURL(blob);
        setPreview({ artifact, url: urlRef.current });
      } else {
        const text = await blob.slice(0, 2_000_000).text();
        if (mounted.current) setPreview({ artifact, text });
      }
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "产物读取失败"); }
    finally { if (mounted.current) setBusy(null); }
  }

  return <>
    <div className="task-artifacts">{artifacts.map(artifact => {
      const canPreview = artifact.media_type.startsWith("text/") || artifact.media_type.startsWith("image/") || /json|javascript|xml/.test(artifact.media_type) || textArtifact.test(artifact.filename);
      return <div className="task-artifact" key={artifact.id}>
        <FileText size={18} className="shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1"><strong>{artifact.label}</strong><span>{artifact.filename} · {Math.max(1, Math.round(artifact.size_bytes / 1024))} KB</span></div>
        {canPreview && <button className="task-icon-button" type="button" disabled={busy === artifact.id} aria-label={`预览 ${artifact.label}`} onClick={() => void open(artifact, false)}><Eye size={16} /></button>}
        <button className="task-icon-button" type="button" disabled={busy === artifact.id} aria-label={`下载 ${artifact.label}`} onClick={() => void open(artifact, true)}><Download size={16} /></button>
      </div>;
    })}</div>
    {error && <p role="alert" className="task-error">{error}</p>}
    <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="sm:max-w-3xl" aria-describedby={undefined}>
        <DialogTitle>{preview?.artifact.label}</DialogTitle>
        {preview?.url ? <img src={preview.url} alt={preview.artifact.label} className="max-h-[65vh] max-w-full object-contain" /> : <pre className="task-file-preview">{preview?.text}</pre>}
        {preview && preview.artifact.size_bytes > 2_000_000 && !preview.url && <p className="task-hint">预览显示前 2 MB，下载可查看完整文件。</p>}
      </DialogContent>
    </Dialog>
  </>;
}

export function ResultCard({ result, client, historical = false }: { result: TaskResult; client: TaskClient; historical?: boolean }) {
  return <section className="task-result-card" aria-label={historical ? "历史结果" : "任务结果"}>
    <div className="task-result-heading"><span className="task-status-mark" data-status="done" /><h3>{historical ? "历史结果" : "交付结果"}</h3><span>{actorName(result.author)} · <time dateTime={result.created_at} title={new Date(result.created_at).toLocaleString("zh-CN")}>{relativeTime(result.created_at)}</time></span></div>
    {result.conclusion && <CollapsibleTaskMarkdown content={result.conclusion} maxHeight={240} />}
    <ArtifactList artifacts={result.artifacts} client={client} />
  </section>;
}
