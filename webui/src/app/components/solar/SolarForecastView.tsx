"use client";

import { useState } from "react";
import { ArrowLeft, BookOpen, ExternalLink, Eye, EyeOff, Zap, ZoomIn } from "@/components/kubai-icons";
import { SolarMagnifierPlate } from "@/app/components/solar/SolarMagnifierPlate";
import {
  assetUrl,
  thumbUrlForType,
  type SolarForecastRow,
  type SolarMonitorManifest,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

function probCellTone(raw: string | undefined, grade: "c" | "m" | "x"): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return "text-muted-foreground";
  if (grade === "x") {
    if (num >= 20) return "bg-fuchsia-500/20 text-fuchsia-700 dark:text-fuchsia-300";
    if (num >= 5) return "bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300";
    return "text-foreground";
  }
  if (grade === "m") {
    if (num >= 40) return "bg-red-500/20 text-red-700 dark:text-red-300";
    if (num >= 15) return "bg-red-500/12 text-red-700 dark:text-red-300";
    if (num >= 5) return "bg-amber-500/12 text-amber-800 dark:text-amber-300";
    return "text-foreground";
  }
  if (num >= 60) return "bg-emerald-500/18 text-emerald-800 dark:text-emerald-300";
  if (num >= 25) return "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300";
  return "text-foreground";
}

function normalizeProbTriple(arr: string[] | undefined): [string, string, string] {
  if (!arr || arr.length === 0) return ["—", "—", "—"];
  if (arr.length < 3) return ["N/A", arr[0] || "—", arr[1] || "—"];
  return [arr[0] || "—", arr[1] || "—", arr[2] || "—"];
}

export function SolarForecastView({
  date,
  manifest,
  zoomOn,
  onToggleZoom,
  onSelectRegionProb,
  onSelectRegion,
  onBackToGrid,
}: {
  date: string;
  manifest: SolarMonitorManifest;
  zoomOn: boolean;
  onToggleZoom: () => void;
  onSelectRegionProb: (region: string, type: string) => void;
  onSelectRegion: (region: string) => void;
  onBackToGrid: () => void;
}) {
  const [zoomAmount, setZoomAmount] = useState(3.2);
  const [showHotspots, setShowHotspots] = useState(true);
  const [showMethod, setShowMethod] = useState(false);

  const isModernFps = date >= "20150831";
  const prType = manifest.pr.shmi_maglc
    ? "shmi_maglc"
    : manifest.pr.gong_maglc
      ? "gong_maglc"
      : null;
  const prFile = prType ? manifest.pr[prType] : null;
  const prSrc = prType && prFile ? assetUrl(date, "pngs", prType.slice(0, 4), prFile) : null;
  const hotspots = prType ? manifest.imagemaps[prType] ?? [] : [];

  const forecastRows: SolarForecastRow[] = Array.isArray(manifest.forecast)
    ? manifest.forecast
    : [];
  const mcByRegion = new Map(
    (manifest.ar_summary ?? []).map((r) => [r.number, r.mcintosh])
  );

  return (
    <section className="sm-chassis sm-stage" aria-label="耀斑概率预报系统">
      <div className="sm-stage-head">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button type="button" onClick={onBackToGrid} className="sm-key text-xs">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            返回总览
          </button>
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
              <Zap className="size-4 text-orange-500" aria-hidden="true" />
              <span>耀斑概率预报系统（Flare Prediction System）</span>
            </h3>
            <p className="text-[11.5px] text-muted-foreground">
              未来 24 小时 C / M / X 级耀斑发生概率 · 对比 MCEVOL（演化泊松）、MCSTAT（静态泊松）与 NOAA 官方预报
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isModernFps && prSrc && (
            <>
              <button
                type="button"
                aria-pressed={zoomOn}
                onClick={onToggleZoom}
                className="sm-key text-xs"
              >
                <ZoomIn className="size-3.5" aria-hidden="true" />
                <span>{zoomOn ? `放大镜 ${zoomAmount.toFixed(1)}×` : "放大镜"}</span>
              </button>
              {hotspots.length > 0 && (
                <button
                  type="button"
                  aria-pressed={showHotspots}
                  onClick={() => setShowHotspots((v) => !v)}
                  className="sm-key text-xs"
                >
                  {showHotspots ? (
                    <Eye className="size-3.5" aria-hidden="true" />
                  ) : (
                    <EyeOff className="size-3.5" aria-hidden="true" />
                  )}
                  <span>活动区热区</span>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            aria-pressed={showMethod}
            onClick={() => setShowMethod((v) => !v)}
            className="sm-key text-xs"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span>模型算法与文献</span>
          </button>
        </div>
      </div>

      {isModernFps && (
        <div className="mb-4">
          <SolarMagnifierPlate
            src={prSrc}
            placeholderSrc={prType ? thumbUrlForType(date, manifest, prType) : null}
            alt="全日面耀斑概率叠加磁图"
            zoomOn={zoomOn}
            zoomAmount={zoomAmount}
            onZoomAmountChange={setZoomAmount}
            hotspots={hotspots}
            showHotspots={showHotspots}
            onClickHotspot={(regionNum) =>
              onSelectRegionProb(regionNum, prType ?? "shmi_maglc")
            }
            emptyTitle="当日暂无耀斑概率叠加全日面磁图"
            emptySub="下方概率预报表格仍展示当日可用的活动区预报记录。"
          />
          {prSrc && hotspots.length > 0 && (
            <p className="mt-2 text-center text-[11.5px] text-muted-foreground">
              点击磁图上的活动区热区可进入该活动区的耀斑概率特写图
            </p>
          )}
        </div>
      )}

      <div className="sm-chassis sm-table-wrap mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
          <h4 className="text-xs font-semibold text-foreground">
            {isModernFps
              ? "活动区 24 小时耀斑概率对比表（单位：%）"
              : "历史耀斑概率预报表（MCSTAT / NOAA，单位：%）"}
          </h4>
          <span className="font-mono text-[11px] text-muted-foreground">
            {forecastRows.length > 0 ? `${forecastRows.length} 个活动区` : "当日无预报"}
          </span>
        </div>

        <div className="overflow-x-auto">
          {isModernFps ? (
            <table className="sm-table">
              <thead>
                <tr>
                  <th rowSpan={2}>NOAA 编号</th>
                  <th rowSpan={2} title="今日 / 昨日 McIntosh 黑子群分类">
                    McIntosh 分类
                  </th>
                  <th colSpan={3} className="border-l border-border/60 text-center text-emerald-700 dark:text-emerald-400">
                    C 级耀斑概率 (%)
                  </th>
                  <th colSpan={3} className="border-l border-border/60 text-center text-sky-700 dark:text-sky-400">
                    M 级耀斑概率 (%)
                  </th>
                  <th colSpan={3} className="border-l border-border/60 text-center text-red-700 dark:text-red-400">
                    X 级耀斑概率 (%)
                  </th>
                </tr>
                <tr>
                  {(["c", "m", "x"] as const).flatMap((grade) => [
                    <th
                      key={`${grade}-evol`}
                      title="McIntosh 24h 演化泊松模型 (McCloskey et al. 2016)"
                      className="border-l border-border/60 text-center font-mono text-[10.5px]"
                    >
                      MCEVOL
                    </th>,
                    <th
                      key={`${grade}-stat`}
                      title="McIntosh 静态泊松模型 (Gallagher et al. 2002; Bloomfield et al. 2012)"
                      className="text-center font-mono text-[10.5px]"
                    >
                      MCSTAT
                    </th>,
                    <th
                      key={`${grade}-noaa`}
                      title="NOAA SWPC 官方业务预报"
                      className="text-center font-mono text-[10.5px]"
                    >
                      NOAA
                    </th>,
                  ])}
                </tr>
              </thead>
              <tbody>
                {forecastRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-6 text-center text-xs text-muted-foreground">
                      当日未检索到活动区耀斑概率预报记录（No Prediction Found）。
                    </td>
                  </tr>
                ) : (
                  forecastRows.map((row) => {
                    const mc = mcByRegion.get(row.region);
                    const cVals = normalizeProbTriple(row.c);
                    const mVals = normalizeProbTriple(row.m);
                    const xVals = normalizeProbTriple(row.x);
                    return (
                      <tr key={row.region}>
                        <td>
                          <button
                            type="button"
                            onClick={() => onSelectRegion(row.region)}
                            className="sm-ar-pill"
                          >
                            {row.region}
                          </button>
                        </td>
                        <td className="font-mono text-xs">
                          {mc ? (
                            <>
                              <span>{mc[0] || "—"}</span>
                              <span className="text-muted-foreground">/{mc[1] || "—"}</span>
                            </>
                          ) : (
                            row.mcintosh || "—"
                          )}
                        </td>
                        {cVals.map((val, i) => (
                          <td
                            key={`c-${i}`}
                            className={cn("text-center", i === 0 && "border-l border-border/50")}
                          >
                            <span className={cn("sm-prob-cell", probCellTone(val, "c"))}>{val}</span>
                          </td>
                        ))}
                        {mVals.map((val, i) => (
                          <td
                            key={`m-${i}`}
                            className={cn("text-center", i === 0 && "border-l border-border/50")}
                          >
                            <span className={cn("sm-prob-cell", probCellTone(val, "m"))}>{val}</span>
                          </td>
                        ))}
                        {xVals.map((val, i) => (
                          <td
                            key={`x-${i}`}
                            className={cn("text-center", i === 0 && "border-l border-border/50")}
                          >
                            <span className={cn("sm-prob-cell", probCellTone(val, "x"))}>{val}</span>
                          </td>
                        ))}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="sm-table">
              <thead>
                <tr>
                  <th>NOAA 编号</th>
                  <th>McIntosh 分类</th>
                  <th>C 级概率 (MCSTAT / NOAA)</th>
                  <th>M 级概率 (MCSTAT / NOAA)</th>
                  <th>X 级概率 (MCSTAT / NOAA)</th>
                </tr>
              </thead>
              <tbody>
                {forecastRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                      当日无历史耀斑预报记录。
                    </td>
                  </tr>
                ) : (
                  forecastRows.map((row) => {
                    const raw = row.raw ?? [row.region, row.mcintosh ?? "—", "—", "—", "—"];
                    return (
                      <tr key={row.region}>
                        <td>
                          <button
                            type="button"
                            onClick={() => onSelectRegion(raw[0])}
                            className="sm-ar-pill"
                          >
                            {raw[0]}
                          </button>
                        </td>
                        <td className="font-mono">{raw[1]}</td>
                        <td className="font-mono">{raw[2]}</td>
                        <td className="font-mono">{raw[3]}</td>
                        <td className="font-mono">{raw[4]}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {showMethod && (
        <div className="sm-well space-y-2.5 p-4 text-xs leading-6 text-muted-foreground">
          <h4 className="text-xs font-bold text-foreground">
            SolarMonitor 耀斑预报方法说明与参考文献
          </h4>
          <p>
            SolarMonitor 耀斑预报系统基于 NOAA 空间天气预报中心（SWPC）的历史黑子群数据，采用泊松统计公式{" "}
            <code className="rounded bg-background/80 px-1 py-0.5 font-mono text-[11px] text-foreground">
              P(≥1次耀斑) = 1 - exp(-λ)
            </code>{" "}
            估算未来 24 小时发生至少一次 C、M 或 X 级耀斑的概率，并同时提供 NOAA 官方业务预报作横向对照：
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong className="text-foreground">MCSTAT（静态 McIntosh 泊松模型）</strong>：基于 1969–1976 与
              1988–1996 两个时段历史数据，利用当日单时刻 McIntosh 黑子群分类查表计算泊松耀斑发生率。参考文献：
              Gallagher, Moon &amp; Wang (2002, <em>Solar Physics</em> 209, 171)；Bloomfield et al. (2012,{" "}
              <em>ApJL</em> 747, L41)。
            </li>
            <li>
              <strong className="text-foreground">MCEVOL（24 小时演化泊松模型）</strong>：基于 1988–2008 年数据，结合黑子群在过去 24 小时内的 McIntosh 形态演化转移计算泊松概率。参考文献：McCloskey, Gallagher &amp; Bloomfield (2016, <em>Solar Physics</em> 291, 1711)。
            </li>
            <li>
              <strong className="text-foreground">标注说明</strong>：表格中的{" "}
              <code className="font-mono">...</code> 表示该 McIntosh 分类或演化路径在历史统计样本期中未出现；实时浏览且早于 22:00 UT 时，NOAA 预报有效至当日 22:00 UT，22:00 UT 之后及历史日期则有效至次日 22:00 UT。
            </li>
          </ul>
          <div className="flex flex-wrap gap-3 pt-1">
            <a
              href="https://services.swpc.noaa.gov/text/3-day-forecast.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
            >
              NOAA 3 日空间天气预报原文 <ExternalLink className="size-3" />
            </a>
            <a
              href="https://link.springer.com/article/10.1007/s11207-016-0933-y"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
            >
              McCloskey et al. (2016) <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
