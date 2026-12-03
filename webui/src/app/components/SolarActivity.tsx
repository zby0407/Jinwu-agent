"use client";

import { useState } from "react";
import { SolarCycle } from "@/app/components/SolarCycle";
import { SolarLive } from "@/app/components/SolarLive";
import type { LiveSolarTarget } from "@/lib/solarLive";

export type SolarTab = "live" | "cycle";
const solarTabs: SolarTab[] = ["live", "cycle"];
const tabs = [{ id: "live", text: "实时观测" }, { id: "cycle", text: "太阳活动周" }] as const;

export function SolarActivity({ tab, onTab, liveTarget, onSelectLive }: {
  tab: SolarTab;
  onTab: (tab: SolarTab) => void;
  liveTarget: LiveSolarTarget;
  onSelectLive: (target: LiveSolarTarget) => void;
}) {
  const [zone, setZone] = useState("Asia/Shanghai");
  return <main className="research-page h-full overflow-y-auto">
    <div className="solar-shell">
      <header className="solar-topbar">
        <div className="solar-topbar-left">
          <h2 className="solar-topbar-title">太阳活动</h2>
          <div role="tablist" aria-label="太阳活动" className="solar-segmented">
            {tabs.map(({ id, text }) => (
              <button key={id} type="button" role="tab" id={`solar-tab-${id}`} aria-controls={`solar-panel-${id}`} aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1} onClick={() => onTab(id)}
                onKeyDown={(event) => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                  event.preventDefault();
                  const index = solarTabs.indexOf(id);
                  const next = event.key === "Home" ? solarTabs[0] : event.key === "End" ? solarTabs[solarTabs.length - 1]
                    : solarTabs[(index + (event.key === "ArrowRight" ? 1 : solarTabs.length - 1)) % solarTabs.length];
                  onTab(next);
                  document.getElementById(`solar-tab-${next}`)?.focus();
                }}
                className="solar-segmented-btn">
                {text}
              </button>
            ))}
          </div>
        </div>
        {tab === "live" && <label className="solar-zone-picker">
          <span>显示时区</span>
          <select value={zone} onChange={(event) => setZone(event.target.value)}>
            <option value="Asia/Shanghai">北京时间</option><option value="UTC">UTC</option>
          </select>
        </label>}
      </header>
      <div id="solar-panel-live" role="tabpanel" aria-labelledby="solar-tab-live" hidden={tab !== "live"}>
        {tab === "live" && <SolarLive zone={zone} target={liveTarget} onSelect={onSelectLive} />}
      </div>
      <div id="solar-panel-cycle" role="tabpanel" aria-labelledby="solar-tab-cycle" hidden={tab !== "cycle"}>
        {tab === "cycle" && <SolarCycle />}
      </div>
    </div>
  </main>;
}
