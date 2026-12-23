"use client";

import Image from "next/image";
import { Bell, ClipboardList, MessageSquareText, Sparkles } from "@/components/kubai-icons";

const suggestions = [
  { icon: MessageSquareText, label: "梳理最近的会话", text: "帮我梳理最近的研究会话，看看有哪些还没有收尾。" },
  { icon: ClipboardList, label: "把目标变成任务", text: "我有一个新目标，帮我拆成任务并派到一个会话里：" },
  { icon: Sparkles, label: "跟进进行中的任务", text: "跟进所有进行中的任务，告诉我需要我决定的地方。" },
  { icon: Bell, label: "设置消息提醒", text: "明天下午三点提醒我检查观测数据" },
];

export function BotEmptyState({ onUsePrompt }: { onUsePrompt: (text: string) => void }) {
  return <div className="bot-intro" data-testid="bot-intro">
    <div className="bot-intro-mark"><Image src="/jw-logo.jpg" alt="" width={44} height={44} priority /></div>
    <h2>今天想让我组织什么？</h2>
    <p>我会把会话理清楚，把目标变成任务派给会话，并一直跟进到交付。你也可以直接告诉我该做什么。</p>
    <div className="bot-suggestions" aria-label="试试这样说">
      {suggestions.map(item => <button key={item.label} type="button" className="bot-suggestion" onClick={() => onUsePrompt(item.text)}>
        <item.icon size={15} aria-hidden="true" />
        <span>{item.label}</span>
      </button>)}
    </div>
  </div>;
}
