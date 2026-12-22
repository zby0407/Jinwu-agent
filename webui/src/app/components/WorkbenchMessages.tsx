"use client";

import React, { useMemo } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { ArrowRight, CircleAlert, CircleCheck as CheckCircle2, Download, FileText, Inbox, X } from "@/components/kubai-icons";
import {
  cronRunFileUrl,
  fetchCronMessages,
  fetchCronRunFileText,
  type CronMessage,
} from "@/lib/cronMessages";
import { formatCompactTime } from "@/lib/time";

const TEXT_PREVIEWABLE = /\.(md|markdown|txt|json|csv|log|py|ts|tsx|js|html?)$/i;

export type MessageFilter = "all" | "deliverables" | "error";

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function firstLine(feedback: string): string {
  const line = feedback.trim().split("\n")[0] ?? "";
  return line.length > 140 ? `${line.slice(0, 137)}…` : line;
}

function hasInformativeFeedback(message: CronMessage): boolean {
  const trimmed = message.feedback?.trim() ?? "";
  if (!trimmed) return false;
  if (trimmed === "完成" || trimmed === "已完成") return false;
  return true;
}

export function useWorkbenchMessages(enabled: boolean) {
  return useSWR(enabled ? "/api/cron/messages" : null, fetchCronMessages, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    refreshInterval: 60000,
  });
}

export function DeliverablePreview({
  runId,
  name,
  onClose,
}: {
  runId: string;
  name: string;
  onClose: () => void;
}) {
  const previewable = TEXT_PREVIEWABLE.test(name);
  const { data, error, isLoading } = useSWR(
    previewable ? `cron-run-file:${runId}:${name}` : null,
    () => fetchCronRunFileText(runId, name),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  return createPortal(
    <div className="deliverable-dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="deliverable-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`交付物预览：${name}`}
        onClick={event => event.stopPropagation()}
      >
        <div className="deliverable-dialog-head">
          <span className="deliverable-dialog-title" title={name}>
            <FileText className="size-4 shrink-0" aria-hidden="true" />
            {name.split("/").pop()}
          </span>
          <div className="deliverable-dialog-actions">
            <a
              className="deliverable-dialog-download"
              href={cronRunFileUrl(runId, name, true)}
              download
              aria-label="下载文件"
            >
              <Download className="size-4" aria-hidden="true" />
            </a>
            <button type="button" onClick={onClose} aria-label="关闭预览" className="deliverable-dialog-close">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="deliverable-dialog-body">
          {!previewable ? (
            <p className="deliverable-dialog-hint">此文件类型不支持内联预览，请下载查看。</p>
          ) : isLoading ? (
            <p className="deliverable-dialog-hint">正在加载…</p>
          ) : error ? (
            <p className="deliverable-dialog-hint">无法加载文件内容。</p>
          ) : (
            <pre className="deliverable-dialog-content">{data}</pre>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function MessageRow(props: React.ComponentProps<typeof ScheduledMessageRow>) {
  const { message } = props;
  if (message.trigger !== "daily-papers") return <ScheduledMessageRow {...props} />;
  const ok = message.status === "completed";
  const record = message.runId.slice("daily-papers:".length);
  return (
    <li className="inbox-message" data-status={ok ? "ok" : "error"}>
      <div className="inbox-message-head">
        <span className="inbox-message-name">{message.jobName}</span>
        {!ok && <span className="research-status" data-state="error">异常</span>}
        <time className="inbox-message-time font-mono">
          {message.completedAt && formatCompactTime(new Date(message.completedAt))}
        </time>
        <a className="workbench-inbox-strip-all" href={`/?view=papers&paperRecord=${encodeURIComponent(record)}`}>
          查看推送 <ArrowRight className="size-3" aria-hidden="true" />
        </a>
      </div>
      {message.feedback && <p className="inbox-message-feedback">{message.feedback}</p>}
    </li>
  );
}

function ScheduledMessageRow({
  message,
  onPreview,
}: {
  message: CronMessage;
  onPreview: (runId: string, name: string) => void;
}) {
  const ok = message.status === "completed";
  const showFeedback = hasInformativeFeedback(message);

  return (
    <li className="inbox-message" data-status={ok ? "ok" : "error"}>
      <div className="inbox-message-head">
        <span className="inbox-message-icon" aria-hidden="true">
          {ok ? (
            <CheckCircle2 className="size-3.5 text-[var(--color-success,#15803d)]" />
          ) : (
            <CircleAlert className="size-3.5 text-[var(--color-error,#b91c1c)]" />
          )}
        </span>
        <span className="inbox-message-name" title={message.jobName}>{message.jobName}</span>
        {!ok && <span className="research-status" data-state="error">异常</span>}
        <time className="inbox-message-time font-mono">
          {message.completedAt ? formatCompactTime(new Date(message.completedAt)) : ""}
        </time>
      </div>
      {showFeedback && (
        <p className="inbox-message-feedback" title={message.feedback}>{firstLine(message.feedback)}</p>
      )}
      {message.deliverables.length > 0 && (
        <div className="inbox-message-files">
          {message.deliverables.slice(0, 4).map(file => (
            <button
              key={file.name}
              type="button"
              className="inbox-file-chip"
              title={`${file.name}（${formatBytes(file.size)}）`}
              onClick={() => onPreview(message.runId, file.name)}
            >
              <FileText className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{file.name.split("/").pop()}</span>
            </button>
          ))}
          {message.deliverables.length > 4 && (
            <span className="inbox-file-more font-mono">+{message.deliverables.length - 4}</span>
          )}
        </div>
      )}
    </li>
  );
}

export function WorkbenchMessageBanner({
  messages,
  onOpenAll,
  onPreview,
}: {
  messages: CronMessage[];
  onOpenAll: () => void;
  onPreview: (runId: string, name: string) => void;
}) {
  const featured = useMemo(
    () => messages.find(item => item.deliverables.length > 0) ?? messages[0],
    [messages],
  );
  if (!featured) return null;

  const ok = featured.status === "completed";
  const firstFile = featured.deliverables[0];
  const time = featured.completedAt ? formatCompactTime(new Date(featured.completedAt)) : "";

  return (
    <div className="workbench-inbox-strip" aria-label="最新定时任务消息">
      <div className="workbench-inbox-strip-main">
        <span className="workbench-inbox-dot" data-status={ok ? "ok" : "error"} aria-hidden="true" />
        <span className="workbench-inbox-strip-label">定时交付</span>
        <span className="workbench-inbox-strip-name" title={featured.jobName}>{featured.jobName}</span>
        {firstFile ? (
          <button
            type="button"
            className="inbox-file-chip is-compact"
            title={`${firstFile.name}（${formatBytes(firstFile.size)}）`}
            onClick={() => onPreview(featured.runId, firstFile.name)}
          >
            <FileText className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{firstFile.name.split("/").pop()}</span>
          </button>
        ) : hasInformativeFeedback(featured) ? (
          <span className="workbench-inbox-strip-text" title={featured.feedback}>
            {firstLine(featured.feedback)}
          </span>
        ) : null}
        {time && <span className="workbench-inbox-strip-time font-mono">{time}</span>}
      </div>
      <button type="button" className="workbench-inbox-strip-all" onClick={onOpenAll}>
        全部 {messages.length} 条 <ArrowRight className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}

export function WorkbenchMessages({
  enabled,
  messages,
  error,
  filter = "all",
  onPreview,
}: {
  enabled: boolean;
  messages?: CronMessage[];
  error?: unknown;
  filter?: MessageFilter;
  onPreview: (runId: string, name: string) => void;
}) {
  const filtered = useMemo(() => {
    const list = messages ?? [];
    if (filter === "deliverables") return list.filter(item => item.deliverables.length > 0);
    if (filter === "error") return list.filter(item => item.status !== "completed");
    return list;
  }, [filter, messages]);

  let status = "正在加载消息…";
  if (!enabled) status = "后端未连接";
  else if (error) status = "无法加载消息";
  else if (messages) status = filter === "all" ? "暂无定时任务消息" : "该筛选下暂无消息";

  return (
    <div className="workbench-inbox-panel">
      {filtered.length > 0 ? (
        <ul className="inbox-message-list">
          {filtered.map(message => (
            <MessageRow key={message.runId} message={message} onPreview={onPreview} />
          ))}
        </ul>
      ) : (
        <div className="workbench-list-status">
          <span className="workbench-empty-icon"><Inbox className="size-5" aria-hidden="true" /></span>
          <p role="status">{status}</p>
        </div>
      )}
    </div>
  );
}
