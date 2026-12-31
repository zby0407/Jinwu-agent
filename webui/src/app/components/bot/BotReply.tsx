"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "@/components/kubai-icons";
import type { BotTaskReply } from "@/lib/botTaskReplies";
import { splitTaskLinks } from "@/lib/taskLink";
import { ChatBubble } from "../ChatBubble";
import { TaskLink, TaskReferenceProvider } from "../tasks/TaskLink";

export function BotReply({ id, reply, text, streaming, children }: {
  id: string;
  reply?: BotTaskReply;
  text: string;
  streaming: boolean;
  children: ReactNode;
}) {
  const quote = reply?.quote;
  const branches = reply?.branches ?? [];
  const refs = quote ? [quote, ...branches] : branches;
  // Preserve access to every dispatched task even if the model omits a code.
  // Wait for the end of streaming so the links don't shift between deltas.
  const mentioned = new Set(!streaming && branches.length ? splitTaskLinks(text).map(part => part.code) : []);
  const missing = streaming ? [] : branches.filter(b => b.code !== quote?.code && !mentioned.has(b.code));

  return (
    <TaskReferenceProvider value={refs}>
      {quote && (
        <div className="bot-reply-quote" data-testid="bot-task-quote">
          <TaskLink code={quote.code}>
            <span>{reply?.swarmCode && `${reply.swarmCode} · `}{quote.code}</span>
            {quote.title && <span className="truncate">{quote.title}</span>}
            <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
          </TaskLink>
        </div>
      )}
      <ChatBubble id={id} actionable={!streaming}>
        {children}
        {missing.length > 0 && (
          <div className="bot-reply-links" role="group" aria-label="相关任务">
            {missing.map(ref => (
              <TaskLink key={ref.code} code={ref.code}>
                <span>{ref.code}</span>
                {ref.title && <span className="truncate">{ref.title}</span>}
              </TaskLink>
            ))}
          </div>
        )}
      </ChatBubble>
    </TaskReferenceProvider>
  );
}
