"use client";

import { useState } from "react";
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
}> = [
  { id: "models", label: "模型与 API", description: "" },
  { id: "interfaces", label: "识别 API", description: "PDF、图表识别与数据源发现服务" },
  { id: "preferences", label: "会话偏好", description: "会话界面与科研模式偏好" },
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
      <div className="mx-auto max-w-[960px] px-4 pb-10 pt-2 sm:px-8 sm:pt-4">
        <div
          role="tablist"
          aria-label="模型管理分类"
          className="mb-7 flex gap-5 border-b border-border sm:gap-8"
        >
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={section === item.id}
              onClick={() => setSection(item.id)}
              className={cn(
                "-mb-px whitespace-nowrap border-b-2 py-3 text-[13px] transition sm:text-sm",
                section === item.id
                  ? "border-foreground font-semibold text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {section === "models" ? (
          <ModelSettings />
        ) : (
          <section aria-label={active.label}>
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
