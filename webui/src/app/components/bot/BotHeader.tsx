"use client";

import { useState } from "react";
import Image from "next/image";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Ellipsis } from "@/components/kubai-icons";
import { botStatusLabels, type BotInfo } from "@/lib/bot";

export function BotHeader({ info, railLabel, resuming, deleting, onToggleRail, onResume, onDelete }: {
  info: BotInfo | null;
  railLabel: string;
  resuming: boolean;
  deleting: boolean;
  onToggleRail: () => void;
  onResume: () => void;
  onDelete: () => Promise<void> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const paused = info?.paused === true;
  return <>
    <header className="bot-head" aria-label="金乌 bot">
      <h1><Image src="/jw-logo.jpg" alt="金乌 bot" width={34} height={34} className="bot-avatar" priority /></h1>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="task-icon-button bot-head-more" aria-label="更多金乌 bot 操作"><Ellipsis size={20} /></button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="task-menu">
            {info && <DropdownMenu.Label className="px-2 py-1.5 text-xs text-muted-foreground">
              金乌 bot · {paused ? "已暂停" : botStatusLabels[info.status]}
            </DropdownMenu.Label>}
            <DropdownMenu.Item className="task-menu-item" onSelect={onToggleRail}>{railLabel}</DropdownMenu.Item>
            {info?.has_conversation && !paused && (
              <DropdownMenu.Item className="task-menu-item" data-danger onSelect={() => setConfirming(true)}>删除 bot 会话</DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </header>
    {paused ? <div className="bot-notice" role="status">
      <p>你删除了 bot 会话，后台跟进已暂停。恢复不会立即调用模型，会在下一条任务动态或你的消息后继续。</p>
      <button type="button" className="bot-resume" onClick={onResume} disabled={resuming}>{resuming ? "恢复中…" : "恢复"}</button>
    </div> : info?.status === "error" && <p className="bot-notice" role="alert">连接异常，稍后会重试</p>}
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
  </>;
}
