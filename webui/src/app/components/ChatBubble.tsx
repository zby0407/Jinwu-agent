"use client";

import { useContext, type ReactNode } from "react";
import { BotBubbleRef, useBotBubbleMotion } from "./bot/useBotBubbleMotion";
import "./chat-bubble.css";

export function ChatBubbleMotion({ children }: { children: ReactNode }) {
  const enter = useBotBubbleMotion();
  return <BotBubbleRef.Provider value={enter}>{children}</BotBubbleRef.Provider>;
}

export function ChatBubble({ id, children, live, actionable, group }: {
  id: string;
  children: ReactNode;
  live?: boolean;
  actionable?: boolean;
  group?: boolean;
}) {
  const bubbleRef = useContext(BotBubbleRef);
  return (
    <div
      ref={bubbleRef}
      data-bubble-id={id}
      tabIndex={actionable ? -1 : undefined}
      data-testid={group ? "group-chat-bubble" : "bot-agent-bubble"}
      role={live ? "status" : undefined}
      className="bot-incoming w-fit min-w-0 text-foreground [overflow-wrap:anywhere]"
    >
      {children}
    </div>
  );
}

export function TypingDots() {
  return (
    <span aria-hidden="true" className="mr-0.5 flex gap-[3px]">
      {[0, 1, 2].map(i => <span key={i} className="size-[5px] rounded-full bg-current motion-safe:animate-pulse" style={{ animationDelay: `${i * 150}ms` }} />)}
    </span>
  );
}
