"use client";

import { CircleDot, ExternalLink, PencilLine, Star, Sun, Zap } from "@/components/kubai-icons";
import {
  flareGradeFromLabel,
  formatIssueTime,
  haleBadgeTone,
  safeExternalUrl,
  type SolarActiveRegionRow,
  type SolarCoronalHoleRow,
  type SolarEventLink,
  type SolarMonitorManifest,
  type SolarTimeZone,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

function FlareEventChip({ item }: { item: SolarEventLink }) {
  const grade = flareGradeFromLabel(item.label);
  const href = safeExternalUrl(item.url);
  const day = item.yesterday ? "yesterday" : "today";
  const label = (
    <>
      {item.prefix && <span className="opacity-70">{item.prefix}</span>}
      <span>{item.label}</span>
      {item.suffix && <span className="opacity-70">{item.suffix}</span>}
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-day={day}
        data-grade={grade ?? undefined}
        title={`在 SolarSoft 查看 ${item.label} 耀斑详情（${item.yesterday ? "昨日" : "今日"}）`}
        className="sm-flare-chip"
      >
        {label}
      </a>
    );
  }
  return (
    <span data-day={day} data-grade={grade ?? undefined} className="sm-flare-chip">
      {label}
    </span>
  );
}

function DualValue({ today, yesterday }: { today: string; yesterday: string }) {
  const hasToday = Boolean(today && today.trim());
  const hasYesterday = Boolean(yesterday && yesterday.trim());
  if (!hasToday && !hasYesterday) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className="font-mono">
      <span className={hasToday ? "font-semibold text-foreground" : "text-muted-foreground"}>
        {hasToday ? today : "—"}
      </span>
      <span className="mx-1 text-muted-foreground/60">/</span>
      <span className="text-muted-foreground">{hasYesterday ? yesterday : "—"}</span>
    </span>
  );
}

export function ActiveRegionTable({
  manifest,
  zone,
  selectedRegion,
  getRowBookmark,
  onSelectRegion,
  onToggleBookmark,
  onOpenAnnotation,
}: {
  manifest: SolarMonitorManifest;
  zone: SolarTimeZone;
  selectedRegion: string | null;
  getRowBookmark?: (regionNumber: string) => { bookmarked: boolean; annotationCount: number } | undefined;
  onSelectRegion: (regionNumber: string) => void;
  onToggleBookmark?: (row: SolarActiveRegionRow) => void;
  onOpenAnnotation?: (row: SolarActiveRegionRow) => void;
}) {
  const rows = manifest.ar_summary;
  const naEvents = manifest.na_events;
  const issueIssued = manifest.issue_time?.[0];
  const issueValid = manifest.issue_time?.[1];

  return (
    <section className="sm-chassis sm-table-wrap" aria-label="今日与昨日 NOAA 活动区总表">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Sun className="size-4 text-amber-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-foreground">
            今日 / <span className="font-medium text-muted-foreground">昨日</span> NOAA 活动区汇总表
          </h3>
          {rows && <span className="sm-dock-count">{rows.length} 个活动区</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="sm-flare-chip px-1.5 py-0" data-day="today">
              今日耀斑
            </span>
            <span>Class (HH:MM UT)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="sm-flare-chip px-1.5 py-0" data-day="yesterday">
              昨日耀斑
            </span>
            <span>斜杠后灰字为前一日数值</span>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="sm-table">
          <thead>
            <tr>
              <th title="NOAA 分配的唯一太阳活动区编号">NOAA 编号</th>
              <th title="日面经纬度（Heliographic）与日心角秒坐标（Heliocentric，距日心角秒）">
                最新位置（经纬 / 日心角秒）
              </th>
              <th title="Hale 磁分类，描述活动区磁场拓扑复杂度（α、β、βγ、βγδ）">
                Hale 磁分类
              </th>
              <th title="McIntosh 黑子群形态分类（Z-p-c 三字母代码）">McIntosh 分类</th>
              <th title="黑子群投影校正面积，单位为百万分之一太阳半球面积（μHem）">
                黑子面积 [μHem]
              </th>
              <th title="组成该活动区的黑子总个数">黑子数</th>
              <th title="与该活动区关联的近期 GOES X 射线耀斑（点击查看 SolarSoft 详情）">
                近期耀斑
              </th>
              <th title="收藏或添加科研批注">操作</th>
            </tr>
          </thead>
          <tbody>
            {!rows ? (
              <tr>
                <td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                  当日暂无 NOAA 活动区报告数据（No Data Available For This Day）。
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center text-xs text-muted-foreground">
                  当日日面无编号 NOAA 活动区。
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const tone = haleBadgeTone(row.hale[0] || row.hale[1]);
                const selected = selectedRegion === row.number;
                const bm = getRowBookmark?.(row.number);
                const bookmarked = bm?.bookmarked ?? false;
                const annotationCount = bm?.annotationCount ?? 0;
                return (
                  <tr key={row.number} data-selected={selected ? "true" : undefined}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onSelectRegion(row.number)}
                        className="sm-ar-pill"
                        title={`查看 NOAA ${row.number} 多波段观测`}
                      >
                        <span className="sm-hale-dot" data-tone={tone} aria-hidden="true" />
                        <span>{row.number}</span>
                      </button>
                    </td>
                    <td>
                      <div className="font-mono text-xs font-medium text-foreground">
                        {row.pos[0]}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {row.pos[1]}
                      </div>
                    </td>
                    <td>
                      <DualValue today={row.hale[0]} yesterday={row.hale[1]} />
                    </td>
                    <td>
                      <DualValue today={row.mcintosh[0]} yesterday={row.mcintosh[1]} />
                    </td>
                    <td>
                      <DualValue today={row.area[0]} yesterday={row.area[1]} />
                    </td>
                    <td>
                      <DualValue today={row.nspots[0]} yesterday={row.nspots[1]} />
                    </td>
                    <td>
                      {row.events === "-" || !Array.isArray(row.events) || row.events.length === 0 ? (
                        <span className="font-mono text-muted-foreground">—</span>
                      ) : (
                        <div className="flex max-w-[300px] flex-wrap gap-1">
                          {row.events.map((ev, idx) => (
                            <FlareEventChip key={`${row.number}-ev-${idx}`} item={ev} />
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        {onToggleBookmark && (
                          <button
                            type="button"
                            onClick={() => onToggleBookmark(row)}
                            aria-pressed={bookmarked}
                            aria-label={bookmarked ? `取消收藏 NOAA ${row.number}` : `收藏 NOAA ${row.number}`}
                            data-active={bookmarked ? "true" : undefined}
                            title={bookmarked ? `取消收藏 NOAA ${row.number}` : `收藏 NOAA ${row.number}`}
                            className="sm-icon-action"
                          >
                            <Star
                              className={cn("size-3", bookmarked && "fill-amber-400 text-amber-500")}
                              aria-hidden="true"
                            />
                          </button>
                        )}
                        {onOpenAnnotation && (
                          <button
                            type="button"
                            onClick={() => onOpenAnnotation(row)}
                            aria-label={`批注 NOAA ${row.number}`}
                            title={`批注 NOAA ${row.number}`}
                            className="sm-icon-action"
                          >
                            <PencilLine className="size-3" aria-hidden="true" />
                            {annotationCount > 0 && (
                              <span className="font-mono text-[10px]">{annotationCount}</span>
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 border-t border-border/70 bg-muted/25 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Zap className="size-3.5 text-orange-500" aria-hidden="true" />
          <strong className="font-semibold text-foreground">
            未归属当前编号活动区的爆发事件：
          </strong>
          {naEvents === null ? (
            <span className="text-muted-foreground">当日无数据</span>
          ) : naEvents === "none" || (Array.isArray(naEvents) && naEvents.length === 0) ? (
            <span className="text-muted-foreground">无</span>
          ) : (
            <div className="flex flex-wrap items-center gap-1">
              {naEvents.map((ev, idx) => (
                <FlareEventChip key={`na-${idx}`} item={ev} />
              ))}
            </div>
          )}
        </div>

        <p className="text-[11.5px] leading-5 text-muted-foreground">
          <strong className="text-foreground">注：</strong>
          表内数据基于 NOAA/USAF 活动区汇总报告（发布时刻：
          <span className="font-mono text-foreground">{formatIssueTime(issueIssued, zone)}</span>
          ；活动区较差自转外推有效时刻：
          <span className="font-mono text-foreground">{formatIssueTime(issueValid, zone)}</span>
          ）。斜杠后灰色项与浅蓝色耀斑标签表示前一日记录；若当日数值为空则表明该区域已无可见黑子或已转至西边缘外。
        </p>
      </div>
    </section>
  );
}

export function CoronalHoleTable({
  manifest,
  zone,
  getRowBookmark,
  onToggleBookmark,
  onOpenAnnotation,
}: {
  manifest: SolarMonitorManifest;
  zone: SolarTimeZone;
  getRowBookmark?: (holeNumber: string) => { bookmarked: boolean; annotationCount: number } | undefined;
  onToggleBookmark?: (row: SolarCoronalHoleRow) => void;
  onOpenAnnotation?: (row: SolarCoronalHoleRow) => void;
}) {
  const rows = manifest.ch_summary;
  const issueValid = manifest.issue_time?.[1];

  return (
    <section className="sm-chassis sm-table-wrap" aria-label="CHIMERA 日冕洞物理属性表">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
        <div className="flex items-center gap-2">
          <CircleDot className="size-4 text-sky-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-foreground">当日 CHIMERA 日冕洞物理属性表</h3>
          {rows && <span className="sm-dock-count">{rows.length} 个冕洞</span>}
        </div>
        <span className="font-mono text-[11px] text-muted-foreground">
          有效时刻：{formatIssueTime(issueValid, zone)}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="sm-table">
          <thead>
            <tr>
              <th title="CHIMERA 自动分配的日冕洞编号">CHIMERA 编号</th>
              <th title="日冕洞质心的日面经纬与日心角秒坐标">质心坐标（经纬 / 日心角秒）</th>
              <th title="日冕洞经度范围与经向宽度（°），用于预报高速太阳风到达时间">
                经度跨度与宽度 [°]
              </th>
              <th title="日冕洞面积占全日面面积的百分比">日面面积占比 [%]</th>
              <th title="日冕洞边界内平均视向磁场强度（Gauss）">平均磁场 &lt;B&gt; [G]</th>
              <th title="日冕洞边界内平均磁通量（Maxwell）">平均磁通量 &lt;Φ&gt; [Mx]</th>
              <th title="收藏或添加科研批注">操作</th>
            </tr>
          </thead>
          <tbody>
            {!rows || rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-xs text-muted-foreground">
                  当日暂无 CHIMERA 日冕洞物理参数表（可切换前一日或历史日期查看）。
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const bm = getRowBookmark?.(row.number);
                const bookmarked = bm?.bookmarked ?? false;
                const annotationCount = bm?.annotationCount ?? 0;
                return (
                <tr key={row.number}>
                  <td>
                    <span className="sm-ar-pill">CH {row.number}</span>
                  </td>
                  <td>
                    <div className="font-mono text-xs font-medium text-foreground">{row.cent}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      ({row.xcen}&quot;, {row.ycen}&quot;)
                    </div>
                  </td>
                  <td>
                    <div className="font-mono text-xs font-medium text-foreground">{row.ext}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      宽度 {row.width}°
                    </div>
                  </td>
                  <td className="font-mono font-semibold">{row.area}%</td>
                  <td className="font-mono">{row.mB}</td>
                  <td className="font-mono">{row.phi}</td>
                  <td>
                    <div className="flex items-center gap-1">
                      {onToggleBookmark && (
                        <button
                          type="button"
                          onClick={() => onToggleBookmark(row)}
                          aria-pressed={bookmarked}
                          aria-label={bookmarked ? `取消收藏 CH ${row.number}` : `收藏 CH ${row.number}`}
                          data-active={bookmarked ? "true" : undefined}
                          title={bookmarked ? `取消收藏 CH ${row.number}` : `收藏 CH ${row.number}`}
                          className="sm-icon-action"
                        >
                          <Star
                            className={cn("size-3", bookmarked && "fill-amber-400 text-amber-500")}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                      {onOpenAnnotation && (
                        <button
                          type="button"
                          onClick={() => onOpenAnnotation(row)}
                          aria-label={`批注 CH ${row.number}`}
                          title={`批注 CH ${row.number}`}
                          className="sm-icon-action"
                        >
                          <PencilLine className="size-3" aria-hidden="true" />
                          {annotationCount > 0 && (
                            <span className="font-mono text-[10px]">{annotationCount}</span>
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="space-y-1.5 border-t border-border/70 bg-muted/25 px-4 py-3 text-[11.5px] leading-5 text-muted-foreground">
        <p>
          <strong className="text-foreground">算法说明：</strong>
          SolarMonitor 的日冕洞自动分割由开源算法 CHIMERA（结合 SDO/AIA 171 / 193 / 211 Å 三波段强度比与
          HMI 磁场极性）完成。
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href="https://github.com/TCDSolar/CHIMERA"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
          >
            GitHub: TCDSolar/CHIMERA <ExternalLink className="size-3" />
          </a>
          <a
            href="https://arxiv.org/abs/1711.11476"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
          >
            方法论文 arXiv:1711.11476 <ExternalLink className="size-3" />
          </a>
          <a
            href="https://solarmonitor.org/data"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
          >
            SolarMonitor 完整历史数据目录 <ExternalLink className="size-3" />
          </a>
        </div>
      </div>
    </section>
  );
}
