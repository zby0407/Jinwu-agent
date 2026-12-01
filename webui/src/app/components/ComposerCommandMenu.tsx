"use client";

import React from "react";
import { cn } from "@/lib/utils";

export type ComposerMenuItem = {
  id: string;
  label: string;
  description: string;
  group: string;
  disabled?: boolean;
  hint?: string;
};

export function ComposerCommandMenu({
  items,
  activeIndex,
  onActiveIndexChange,
  onSelect,
}: {
  items: ComposerMenuItem[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: ComposerMenuItem) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="absolute bottom-full left-2 right-2 z-50 mb-2 rounded-2xl border border-white/50 bg-background/90 px-3 py-2 text-sm text-muted-foreground shadow-2xl backdrop-blur-2xl dark:border-white/10">
        没有匹配的命令
      </div>
    );
  }

  let lastGroup = "";
  return (
    <div
      role="listbox"
      aria-label="命令建议"
      className="absolute bottom-full left-2 right-2 z-50 mb-2 max-h-80 overflow-y-auto rounded-2xl border border-white/50 bg-background/90 p-1.5 shadow-2xl shadow-black/10 backdrop-blur-2xl dark:border-white/10 dark:shadow-black/40"
    >
      {items.map((item, index) => {
        const groupHeader = item.group !== lastGroup ? item.group : null;
        lastGroup = item.group;
        return (
          <React.Fragment key={`${item.group}-${item.id}`}>
            {groupHeader && (
              <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                {groupHeader}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              disabled={item.disabled}
              onMouseEnter={() => onActiveIndexChange(index)}
              onClick={() => onSelect(item)}
              className={cn(
                "grid w-full grid-cols-[minmax(7rem,auto)_1fr] items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors",
                index === activeIndex && "bg-accent/80",
                item.disabled ? "cursor-not-allowed opacity-45" : "hover:bg-accent/80"
              )}
            >
              <span className="font-mono text-sm text-foreground">{item.label}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm text-muted-foreground">{item.description}</span>
                {item.hint && <span className="mt-0.5 block text-xs text-muted-foreground/80">{item.hint}</span>}
              </span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}
