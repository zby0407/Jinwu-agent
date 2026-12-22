"use client";

import React, { useMemo } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { ArrowRight, Bell, CircleAlert, CircleCheck as CheckCircle2, Download, FileText, Inbox, X } from "@/components/kubai-icons";
import {
  cronRunFileUrl,
  fetchCronMessages,
  fetchCronRunFileText,
  needsAttention,
  type CronMessage,
} from "@/lib/cronMessages";
import { formatCompactTime, formatFullTime } from "@/lib/time";

const TEXT_PREVIEWABLE = /\.(md|markdown|txt|json|csv|log|py|ts|tsx|js|html?)$/i;

export type MessageFilter = "all" | "deliverables" | "error";

function messageLabel(message: CronMessage) {
  if (message.status === "resolved") return "已结束";
  if (message.status === "blocked") return "待处理";
  if (message.trigger === "reminder") return "提醒";
  if (message.trigger === "task") return "任务完成";
  if (message.trigger === "goal") return "目标完成";
  if (message.trigger === "agent") return needsAttention(message) ? "运行失败" : "本轮完成";
  if (["upload", "kb_upload"].includes(message.trigger)) return needsAttention(message) ? "入库异常" : "已入库";
  return needsAttention(message) ? "定时异常" : "定时完成";
}

function sourceLabel(message: CronMessage) {
  if (message.taskId) return "查看任务";
  if (message.threadId) return "打开会话";
  if (message.trigger === "reminder") return "前往 bot";
  if (["upload", "kb_upload"].includes(message.trigger)) return "知识库";
  return "定时任务";
}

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
    revalidateOnFocus: true,
    errorRetryInterval: 5000,
    refreshInterval: 5000,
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

function MessageRow({
  message,
  onOpenSource,
  onPreview,
}: {
  message: CronMessage;
  onOpenSource: (message: CronMessage) => void;
  onPreview: (runId: string, name: string) => void;
}) {
  const ok = !needsAttention(message);
  const reminder = message.trigger === "reminder";
  const time = message.completedAt ? new Date(message.completedAt) : null;
  const name = reminder ? message.feedback : message.jobName;

  return (
    <li className="inbox-message" data-status={ok ? "ok" : "error"}>
      <div className="inbox-message-head">
        <span className="inbox-message-icon" aria-hidden="true">
          {reminder ? (
            <Bell className="size-3.5 text-[var(--wb-teal)]" />
          ) : ok ? (
            <CheckCircle2 className="size-3.5 text-[var(--color-success,#15803d)]" />
          ) : (
            <CircleAlert className="size-3.5 text-[var(--color-error,#b91c1c)]" />
          )}
        </span>
        <span className="inbox-message-label">{messageLabel(message)}</span>
        {time && <time className="inbox-message-time font-mono" dateTime={message.completedAt ?? undefined} title={formatFullTime(time)}>
          {formatCompactTime(time)}
        </time>}
        <button type="button" className="workbench-inbox-strip-all" onClick={() => onOpenSource(message)}>
          {sourceLabel(message)} <ArrowRight className="size-3" aria-hidden="true" />
        </button>
      </div>
      <p className="inbox-message-name">{name}</p>
      {!reminder && hasInformativeFeedback(message) && (
        <p className="inbox-message-feedback" title={message.feedback}>{message.feedback}</p>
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
  const featured = messages[0];
  if (!featured) return null;

  const ok = !needsAttention(featured);
  const reminder = featured.trigger === "reminder";
  const name = reminder ? featured.feedback : featured.jobName;
  const firstFile = featured.deliverables[0];
  const time = featured.completedAt ? formatCompactTime(new Date(featured.completedAt)) : "";

  return (
    <div className="workbench-inbox-strip" aria-label="最新消息">
      <div className="workbench-inbox-strip-main" aria-live="polite">
        <span className="workbench-inbox-dot" data-status={ok ? "ok" : "error"} aria-hidden="true" />
        <span className="workbench-inbox-strip-label">{messageLabel(featured)}</span>
        <span className="workbench-inbox-strip-name" title={name}>{name}</span>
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
        ) : !reminder && hasInformativeFeedback(featured) ? (
          <span className="workbench-inbox-strip-text" title={featured.feedback}>
            {firstLine(featured.feedback)}
          </span>
        ) : null}
        {time && <span className="workbench-inbox-strip-time font-mono">{time}</span>}
      </div>
      <button type="button" className="workbench-inbox-strip-all" onClick={onOpenAll}>
        全部消息 <ArrowRight className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}

export function WorkbenchMessages({
  enabled,
  onOpenSource,
  messages,
  error,
  filter = "all",
  onPreview,
}: {
  enabled: boolean;
  onOpenSource: (message: CronMessage) => void;
  messages?: CronMessage[];
  error?: unknown;
  filter?: MessageFilter;
  onPreview: (runId: string, name: string) => void;
}) {
  const filtered = useMemo(() => {
    const list = messages ?? [];
    if (filter === "deliverables") return list.filter(item => item.deliverables.length > 0);
    if (filter === "error") return list.filter(needsAttention);
    return list;
  }, [filter, messages]);

  let status = "正在加载消息…";
  if (!enabled) status = "后端未连接";
  else if (error) status = "无法加载消息";
  else if (messages) status = filter === "all" ? "暂无消息" : "该筛选下暂无消息";

  return (
    <div className="workbench-inbox-panel">
      {filtered.length > 0 ? (
        <ul className="inbox-message-list">
          {filtered.map(message => (
            <MessageRow key={message.runId} message={message} onOpenSource={onOpenSource} onPreview={onPreview} />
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
