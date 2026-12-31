"use client";

import Image from "next/image";
import { useLayoutEffect, useRef } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  History,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SquarePen,
  Trash2,
} from "@/components/kubai-icons";
import type { BotConversationSummary, BotInfo } from "@/lib/bot";

function formatConversationTime(epochSeconds: number | null): string {
  if (!epochSeconds) return "";
  const date = new Date(epochSeconds * 1000);
  const diffSec = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

export function BotHeader({
  info,
  activeThreadId,
  conversations,
  conversationsLoading,
  railOpen,
  railLabel,
  resuming,
  mutatingConversation,
  onToggleRail,
  onResume,
  onOpenHistory,
  onSelectConversation,
  onNewConversation,
  onActivateConversation,
  onBackToCurrent,
  onDeleteConversation,
}: {
  info: BotInfo | null;
  activeThreadId: string | null;
  conversations: BotConversationSummary[];
  conversationsLoading: boolean;
  railOpen: boolean;
  railLabel: string;
  resuming: boolean;
  mutatingConversation: boolean;
  onToggleRail: () => void;
  onResume: () => void;
  onOpenHistory: () => void;
  onSelectConversation: (threadId: string) => void;
  onNewConversation: () => Promise<void> | void;
  onActivateConversation: (threadId: string) => Promise<void> | void;
  onBackToCurrent: () => void;
  onDeleteConversation: (threadId: string) => Promise<void> | void;
}) {
  const paused = info?.paused === true;
  const busy = info?.status === "busy";
  const currentThreadId = info?.thread_id ?? null;
  const viewingArchived = Boolean(activeThreadId && currentThreadId && activeThreadId !== currentThreadId);
  const activeArchived = viewingArchived
    ? conversations.find((item) => item.thread_id === activeThreadId) ?? null
    : null;
  const headerRef = useRef<HTMLElement>(null);

  // Notices can wrap. Keep the first message clear of the entire floating header.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const chat = header?.parentElement;
    if (!header || !chat) return;
    const measure = () => chat.style.setProperty("--bot-head-height", `${header.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header, { box: "border-box" });
    return () => {
      observer.disconnect();
      chat.style.removeProperty("--bot-head-height");
    };
  }, []);

  return (
    <header ref={headerRef} className="bot-head" aria-label="金乌 bot">
      <div className="bot-head-left">
        <DropdownMenu.Root modal={false} onOpenChange={(open) => { if (open) onOpenHistory(); }}>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className="task-icon-button bot-head-action"
              aria-label="bot 历史对话记录"
              title="历史对话记录"
            >
              <History size={18} />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={6} className="task-menu bot-history-menu">
              <div className="bot-history-menu-head">
                <span className="bot-history-menu-title">历史对话</span>
                <DropdownMenu.Item
                  className="bot-history-menu-new"
                  disabled={mutatingConversation || busy}
                  onSelect={() => { void onNewConversation(); }}
                >
                  <Plus size={12} aria-hidden="true" />
                  <span>新建对话</span>
                </DropdownMenu.Item>
              </div>
              <div className="bot-history-menu-list">
                {conversationsLoading && conversations.length === 0 ? (
                  <div className="bot-history-empty" role="status">
                    <Loader2 size={14} className="bot-spin" aria-hidden="true" />
                    <span>正在加载历史对话…</span>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="bot-history-empty">
                    <span>暂无历史对话记录</span>
                  </div>
                ) : (
                  conversations.map((item) => {
                    const selected = item.thread_id === (activeThreadId ?? currentThreadId);
                    const timeLabel = formatConversationTime(item.updated_at ?? item.archived_at ?? item.created_at);
                    return (
                      <div
                        key={item.thread_id}
                        className="bot-history-item-row"
                        data-selected={selected ? "true" : undefined}
                      >
                        <DropdownMenu.Item
                          className="bot-history-item"
                          onSelect={() => onSelectConversation(item.thread_id)}
                        >
                          <span className="bot-history-item-top">
                            <span className="bot-history-item-title">{item.title}</span>
                            {item.is_current && <span className="bot-history-current-badge">当前</span>}
                          </span>
                          <span className="bot-history-item-meta">
                            <span className="bot-history-item-preview">
                              {item.preview || `${item.message_count} 条消息`}
                            </span>
                            {timeLabel && <span className="bot-history-item-time">{timeLabel}</span>}
                          </span>
                        </DropdownMenu.Item>
                        {!item.is_current && (
                          <button
                            type="button"
                            className="bot-history-item-delete"
                            aria-label={`删除历史对话 ${item.title}`}
                            title="删除历史对话"
                            disabled={mutatingConversation}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              void onDeleteConversation(item.thread_id);
                            }}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <button
          type="button"
          className="task-icon-button bot-head-action"
          aria-label="新建对话"
          title="新建对话"
          disabled={mutatingConversation || busy}
          onClick={() => { void onNewConversation(); }}
        >
          <SquarePen size={17} />
        </button>
      </div>
      <h1><Image src="/jw-logo.jpg" alt="金乌 bot" width={40} height={40} className="bot-avatar" priority /></h1>
      <div className="bot-head-right">
        <button
          type="button"
          className="task-icon-button bot-head-action bot-head-rail-toggle"
          aria-label={railLabel}
          title={railLabel}
          aria-expanded={railOpen}
          onClick={onToggleRail}
        >
          {railOpen ? <PanelRightClose size={19} /> : <PanelRightOpen size={19} />}
        </button>
      </div>
      {viewingArchived && activeThreadId ? (
        <div className="bot-notice bot-history-banner" role="status">
          <span>正在查看历史对话{activeArchived?.title ? ` · ${activeArchived.title}` : ""}</span>
          <div className="bot-history-banner-actions">
            <button
              type="button"
              className="bot-resume"
              disabled={mutatingConversation || busy}
              onClick={() => { void onActivateConversation(activeThreadId); }}
            >
              {mutatingConversation ? "切换中…" : "继续此对话"}
            </button>
            <button type="button" className="bot-text-button" onClick={onBackToCurrent}>
              回到当前对话
            </button>
          </div>
        </div>
      ) : paused ? (
        <div className="bot-notice" role="status">
          <p>你删除了 bot 会话，后台跟进已暂停。恢复不会立即调用模型，会在下一条任务动态或你的消息后继续。</p>
          <button type="button" className="bot-resume" onClick={onResume} disabled={resuming}>{resuming ? "恢复中…" : "恢复"}</button>
        </div>
      ) : info?.status === "error" && (
        <p className="bot-notice" role="alert">连接异常，稍后会重试</p>
      )}
    </header>
  );
}
