"use client";

import React from "react";
import { cn } from "@/lib/utils";
import type { ObjectMention } from "@/lib/researchMessage";
import type { useComposerMentions } from "@/app/hooks/useComposerMentions";
import { MentionIcon } from "./ObjectMentions";

export type ComposerMenuItem = {
  id: string;
  label: string;
  description: string;
  group: string;
  disabled?: boolean;
  hint?: string;
  mention?: ObjectMention;
};

export function ComposerCommandMenu({
  items,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  placement = "above",
  mentions,
}: {
  items: ComposerMenuItem[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: ComposerMenuItem) => void;
  placement?: "above" | "below";
  mentions?: ReturnType<typeof useComposerMentions>;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  const activeId = items[activeIndex]?.id;
  React.useEffect(() => {
    // Scrolling ancestors here can displace the entire chat when results arrive.
    const viewport = list.current;
    const row = viewport?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!viewport || !row) return;
    if (activeIndex === 0) viewport.scrollTop = 0;
    else if (row.offsetTop < viewport.scrollTop) viewport.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = row.offsetTop + row.offsetHeight - viewport.clientHeight;
    }
  }, [activeIndex, activeId, mentions?.category]);

  return (
    <div
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "absolute left-2 right-2 z-50 flex max-h-[min(46dvh,22rem)] flex-col overflow-hidden rounded-2xl border border-border bg-background/95 shadow-xl shadow-black/10 backdrop-blur-2xl dark:shadow-black/40",
        placement === "above" ? "bottom-full mb-2" : "top-full mt-2 max-h-[min(40dvh,20rem)]"
      )}
    >
      {mentions && (
        <div
          role="group"
          aria-label="引用类型"
          className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-border/70 p-1.5"
        >
          {mentions.categories.map((category) => (
            <button
              key={category}
              type="button"
              aria-pressed={mentions.category === category}
              onClick={() => {
                mentions.setFilter(category);
                onActiveIndexChange(0);
                if (list.current) list.current.scrollTop = 0;
              }}
              className="aria-pressed:bg-[var(--brand)]/10 @md:px-3 shrink-0 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent aria-pressed:text-[var(--brand)]"
            >
              {category}
            </button>
          ))}
        </div>
      )}
      <div
        ref={list}
        role="listbox"
        aria-label="命令建议"
        className="relative min-h-0 overflow-y-auto overscroll-contain p-1.5"
      >
        {items.map((item, index) => (
          <React.Fragment key={item.id}>
            {(!mentions || mentions.category === "全部") && item.group !== items[index - 1]?.group && (
              <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">{item.group}</div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              disabled={item.disabled}
              onPointerMove={() => onActiveIndexChange(index)}
              onClick={() => onSelect(item)}
              className={cn(
                "grid w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors",
                item.mention
                  ? "grid-cols-[auto_minmax(0,1fr)]"
                  : "grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)]",
                index === activeIndex && "bg-accent/80",
                item.disabled ? "cursor-not-allowed opacity-45" : "hover:bg-accent/80"
              )}
            >
              {item.mention ? (
                <span className="bg-[var(--brand)]/8 mt-0.5 flex size-8 items-center justify-center rounded-lg text-[var(--brand)]">
                  <MentionIcon kind={item.mention.kind} />
                </span>
              ) : (
                <span
                  className="max-w-[min(45vw,15rem)] truncate font-mono text-sm text-foreground"
                  title={item.label}
                >
                  {item.label}
                </span>
              )}
              <span className="min-w-0">
                {item.mention && (
                  <span
                    title={item.label}
                    className="block truncate text-sm font-medium text-foreground"
                  >
                    {item.label}
                  </span>
                )}
                <span
                  className={cn("block truncate text-muted-foreground", item.mention ? "text-xs" : "text-sm")}
                >
                  {item.description}
                </span>
                {item.hint && (
                  <span className="mt-0.5 block text-xs text-muted-foreground/80">{item.hint}</span>
                )}
              </span>
            </button>
          </React.Fragment>
        ))}
        {!items.length && (
          <div
            role="status"
            className="px-3 py-3 text-sm text-muted-foreground"
          >
            {mentions?.status ?? "没有匹配的命令"}
          </div>
        )}
      </div>
    </div>
  );
}
