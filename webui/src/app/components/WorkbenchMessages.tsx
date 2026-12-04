"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { CheckCircle2, CircleAlert, Download, FileText, X } from "lucide-react";
import {
  cronRunFileUrl,
  fetchCronMessages,
  fetchCronRunFileText,
  type CronMessage,
} from "@/lib/cronMessages";
import { formatCompactTime } from "@/lib/time";

const TEXT_PREVIEWABLE = /\.(md|markdown|txt|json|csv|log|py|ts|tsx|js|html?)$/i;

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function firstLine(feedback: string): string {
  const line = feedback.trim().split("\n")[0] ?? "";
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
}

function DeliverablePreview({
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
  onPreview,
}: {
  message: CronMessage;
  onPreview: (runId: string, name: string) => void;
}) {
  const ok = message.status === "completed";
  return (
    <li className="inbox-message">
      <div className="inbox-message-head">
        {ok ? (
          <CheckCircle2 className="size-3.5 shrink-0 text-[var(--success,#16a34a)]" aria-label="已完成" />
        ) : (
          <CircleAlert className="size-3.5 shrink-0 text-[var(--danger,#dc2626)]" aria-label="失败" />
        )}
        <span className="inbox-message-name" title={message.jobName}>{message.jobName}</span>
        <span className="inbox-message-time">
          {message.completedAt ? formatCompactTime(new Date(message.completedAt)) : ""}
        </span>
      </div>
      {message.feedback && (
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
            <span className="inbox-file-more">+{message.deliverables.length - 4}</span>
          )}
        </div>
      )}
    </li>
  );
}

export function WorkbenchMessages({ enabled }: { enabled: boolean }) {
  const { data, error } = useSWR(enabled ? "/api/cron/messages" : null, fetchCronMessages, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    refreshInterval: 60000,
  });
  const [preview, setPreview] = useState<{ runId: string; name: string } | null>(null);

  let status = "正在加载消息…";
  if (!enabled) status = "后端未连接";
  else if (error) status = "无法加载消息";
  else if (data) status = "暂无消息";

  return (
    <section className="workbench-inbox" aria-labelledby="inbox-title">
      <div className="workbench-thread-head">
        <h3 id="inbox-title">消息</h3>
      </div>
      {data && data.length > 0 ? (
        <ul className="inbox-message-list">
          {data.map(message => (
            <MessageRow key={message.runId} message={message} onPreview={(runId, name) => setPreview({ runId, name })} />
          ))}
        </ul>
      ) : (
        <p className="inbox-empty" role="status">{status}</p>
      )}
      {preview && (
        <DeliverablePreview runId={preview.runId} name={preview.name} onClose={() => setPreview(null)} />
      )}
    </section>
  );
}
