"use client";

import { useState, type ComponentType } from "react";
import { KeyRound, Orbit, Sliders as SlidersHorizontal } from "@/components/kubai-icons";
import { ModelSettings } from "@/app/components/ModelSettings";
import { ResearchModeSettings } from "@/app/components/ResearchModeSettings";
import { AutoCompactSettings } from "@/app/components/AutoCompactSettings";
import { ScientificDataInterfaces } from "@/app/components/ScientificDataInterfaces";
import { cn } from "@/lib/utils";
import { useCollapseAgentActions } from "@/lib/uiSettings";

type SettingsSection = "models" | "interfaces" | "preferences";

const sections: Array<{
  id: SettingsSection;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: "models", label: "模型与 API", description: "云端、兼容接口与本地模型", icon: Orbit },
  { id: "interfaces", label: "识别 API", description: "PDF、图表识别与数据源发现服务", icon: KeyRound },
  { id: "preferences", label: "会话偏好", description: "会话界面与科研模式偏好", icon: SlidersHorizontal },
];


function InterfacePreferences() {
  const { value, setValue } = useCollapseAgentActions();
  return (
    <div className="max-w-2xl rounded-xl border border-border bg-background p-4">
      <label className="flex items-start gap-3 text-sm leading-6 text-foreground">
        <input
          type="checkbox"
          checked={value}
          onChange={(event) => setValue(event.target.checked)}
          aria-label="默认折叠 Agent 操作"
          className="mt-1.5 size-4 rounded border-input accent-sky-700"
        />
        <span>
          <span className="block font-medium text-foreground">默认折叠 Agent 操作</span>
          <span className="mt-1 block text-xs leading-5 text-muted-foreground">
            工具调用序列在运行期间和完成后保持折叠，审批控件仍会显示。
          </span>
        </span>
      </label>
    </div>
  );
}

export function ModelManagement() {
  const [section, setSection] = useState<SettingsSection>("models");
  const active = sections.find((item) => item.id === section) ?? sections[0];

  return (
    <div className="min-h-full bg-background text-foreground">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-7 sm:py-7">
        <div role="tablist" aria-label="模型管理分类" className="mb-5 flex flex-wrap gap-2">
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={section === item.id}
              onClick={() => setSection(item.id)}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm transition",
                section === item.id
                  ? "border-primary/40 bg-accent font-medium text-[var(--brand)] shadow-sm"
                  : "border-border bg-card text-muted-foreground hover:border-input hover:text-foreground"
              )}
            >
              <item.icon className="size-4" aria-hidden="true" />
              {item.label}
            </button>
          ))}
        </div>

        {section === "models" ? (
          <ModelSettings embedded />
        ) : (
          <section aria-label={active.label} className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
            <div className="mb-4 border-b border-border pb-3">
              <h3 className="text-lg font-semibold tracking-tight">{active.label}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{active.description}</p>
            </div>
            {section === "interfaces" && <ScientificDataInterfaces />}
            {section === "preferences" && (
              <div className="flex flex-col gap-4">
                <InterfacePreferences />
                <ResearchModeSettings />
                <div className="max-w-2xl rounded-xl border border-border bg-background p-4 empty:hidden">
                  <AutoCompactSettings />
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
