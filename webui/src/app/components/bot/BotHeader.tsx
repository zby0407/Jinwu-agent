"use client";

import { useState } from "react";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Ellipsis } from "@/components/kubai-icons";
import { botStatusLabels, type BotInfo } from "@/lib/bot";

const statusCopy: Record<keyof typeof botStatusLabels, string> = {
  idle: "可以帮你组织会话、跟进任务",
  busy: "正在处理会话与任务",
  interrupted: "等待你确认一步操作",
  error: "连接异常，稍后会重试",
};

export function BotHeader({ info, railOpen, resuming, deleting, onShowRail, onResume, onDelete }: {
  info: BotInfo | null;
  railOpen: boolean;
  resuming: boolean;
  deleting: boolean;
  onShowRail: () => void;
  onResume: () => void;
  onDelete: () => Promise<void> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const status = info?.status ?? "idle";
  const paused = info?.paused === true;
  return <header className="bot-head" aria-label="金乌 bot">
    <div className="bot-identity">
      <Image src="/jw-logo.jpg" alt="" width={30} height={30} className="bot-avatar" priority />
      <div className="bot-identity-text">
        <h1>金乌 bot</h1>
        <p data-status={paused ? "paused" : status}>{paused ? "已暂停，发送消息或点恢复继续跟进" : statusCopy[status]}</p>
      </div>
    </div>
    <div className="bot-head-status">
      {paused ? <button type="button" className="bot-resume" onClick={onResume} disabled={resuming}>{resuming ? "恢复中…" : "恢复"}</button>
        : <span className="bot-status" data-status={status}><span className="bot-status-dot" aria-hidden="true" />{botStatusLabels[status]}</span>}
      {!railOpen && <button type="button" className="bot-text-button" onClick={onShowRail}>交付与任务</button>}
      {info?.has_conversation && !paused && <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="task-icon-button bot-head-more" aria-label="更多金乌 bot 操作"><Ellipsis size={16} /></button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="task-menu">
            <DropdownMenu.Item className="task-menu-item" data-danger onSelect={() => setConfirming(true)}>删除 bot 会话</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>}
    </div>
    {paused && <p className="bot-paused-note" role="status">你删除了 bot 会话，后台跟进已暂停。恢复不会立即调用模型，会在下一条任务动态或你的消息后继续。</p>}
    <Dialog open={confirming} onOpenChange={open => { if (!open && !deleting) setConfirming(false); }}>
      <DialogContent className="task-dialog sm:max-w-md" aria-describedby={undefined}>
        <DialogTitle>删除金乌 bot 会话</DialogTitle>
        <DialogDescription>删除后历史消息不再保留，后台跟进会暂停。发送一条新消息或点「恢复」可以继续使用同一入口，但不会找回旧消息。</DialogDescription>
        <div className="task-dialog-actions">
          <button type="button" className="task-button" disabled={deleting} onClick={() => setConfirming(false)}>取消</button>
          <button type="button" className="task-button task-button-primary" disabled={deleting} onClick={async () => { await onDelete(); setConfirming(false); }}>{deleting ? "删除中…" : "删除"}</button>
        </div>
      </DialogContent>
    </Dialog>
  </header>;
}
