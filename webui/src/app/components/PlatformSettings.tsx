import type { ReactNode } from "react";
import { Blocks, Bot, Brain, CalendarClock, ChartBar, FolderOpen, Orbit, Wrench } from "@/components/kubai-icons";

const sections = [
  { id: "models", label: "模型管理", icon: Orbit },
  { id: "subagents", label: "子 Agent", icon: Bot },
  { id: "projects", label: "项目管理", icon: FolderOpen },
  { id: "tools", label: "连接", icon: Wrench },
  { id: "skills", label: "技能", icon: Blocks },
  { id: "memory", label: "金乌记忆", icon: Brain },
  { id: "schedule", label: "定时任务", icon: CalendarClock },
  { id: "usage", label: "用量统计", icon: ChartBar },
] as const;

export function resolveSettingsSection(view: string | null) {
  if (view === "settings") return "models";
  if (view === "workflow") return "schedule";
  return sections.find(section => section.id === view)?.id;
}

export function PlatformSettings({ active, onSelect, children }: {
  active: (typeof sections)[number]["id"];
  onSelect: (section: string) => void;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby="platform-settings-title" className="flex h-full min-h-0 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 md:px-5">
        <h2 id="platform-settings-title" className="text-base font-semibold">设置</h2>
        <select
          aria-label="设置分类"
          className="rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground md:hidden"
          value={active}
          onChange={event => onSelect(event.currentTarget.value)}
        >
          {sections.map(section => <option key={section.id} value={section.id}>{section.label}</option>)}
        </select>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="设置分类" className="hidden w-36 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-2.5 md:flex lg:w-44">
          {sections.map(section => (
            <button
              key={section.id}
              type="button"
              className="platform-navigation-button platform-blue-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-current={section.id === active ? "page" : undefined}
              onClick={() => onSelect(section.id)}
            >
              <section.icon className="size-4 shrink-0" aria-hidden="true" />
              <span>{section.label}</span>
            </button>
          ))}
        </nav>
        <div className="min-h-0 min-w-0 flex-1">{children}</div>
      </div>
    </section>
  );
}
