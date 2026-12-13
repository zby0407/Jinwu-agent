"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Layers,
  RotateCw,
  Search,
  Star,
  Sun,
  Telescope,
  X,
  Zap,
} from "@/components/kubai-icons";
import {
  MIN_SM_DATE,
  formatChineseDate,
  lookupSolarMonitorRegion,
  parseFlexibleDate,
  shiftYmd,
  ymdToIso,
  type RegionLookupMatch,
  type SolarTimeZone,
  type SolarViewMode,
} from "@/lib/solarMonitor";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;

function monthOfYmd(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

function buildMonthCells(ym: string): (string | null)[] {
  const first = new Date(Date.parse(`${ym}-01T00:00:00Z`));
  const nextMonth = shiftMonth(ym, 1);
  const days = new Date(Date.parse(`${nextMonth}-01T00:00:00Z`) - DAY_MS).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  const compactPrefix = ym.replace("-", "");
  for (let d = 1; d <= days; d += 1) {
    cells.push(`${compactPrefix}${String(d).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function DateCalendarPopover({
  date,
  today,
  onSelect,
  onClose,
}: {
  date: string;
  today: string;
  onSelect: (ymd: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(monthOfYmd(date));
  const [draft, setDraft] = useState(ymdToIso(date));
  const [error, setError] = useState<string | null>(null);
  const cells = useMemo(() => buildMonthCells(month), [month]);

  useEffect(() => {
    setMonth(monthOfYmd(date));
    setDraft(ymdToIso(date));
    setError(null);
  }, [date]);

  const minMonth = monthOfYmd(MIN_SM_DATE);
  const maxMonth = monthOfYmd(shiftYmd(today, 7));

  const submitDraft = () => {
    const parsed = parseFlexibleDate(draft);
    if (!parsed) {
      setError("请输入有效日期，如 20240510 或 2024-05-10");
      return;
    }
    if (parsed < MIN_SM_DATE) {
      setError("档案起始日期为 1996-01-01");
      return;
    }
    setError(null);
    onSelect(parsed);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label="选择观测日期"
      className="sm-chassis sm-popover left-0 w-[286px] select-none"
    >
      <form
        className="mb-2.5 flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          submitDraft();
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(null);
          }}
          placeholder="YYYYMMDD 或 YYYY-MM-DD"
          aria-label="直接输入观测日期"
          className="sm-input min-w-0 flex-1 px-2.5 font-mono"
        />
        <button type="submit" className="sm-key sm-key-primary px-2.5 text-xs">
          跳转
        </button>
      </form>
      {error && <p className="mb-2 text-[11px] text-red-600 dark:text-red-400">{error}</p>}

      <div className="mb-1.5 flex items-center justify-between gap-1">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="上一年"
            title="上一年"
            disabled={shiftMonth(month, -12) < minMonth}
            onClick={() => setMonth(shiftMonth(month, -12))}
            className="sm-stepper-btn px-1.5"
          >
            «
          </button>
          <button
            type="button"
            aria-label="上个月"
            title="上个月"
            disabled={month <= minMonth}
            onClick={() => setMonth(shiftMonth(month, -1))}
            className="sm-stepper-btn px-1.5"
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <span className="font-mono text-xs font-semibold text-foreground">{month}</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="下个月"
            title="下个月"
            disabled={month >= maxMonth}
            onClick={() => setMonth(shiftMonth(month, 1))}
            className="sm-stepper-btn px-1.5"
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="下一年"
            title="下一年"
            disabled={shiftMonth(month, 12) > maxMonth}
            onClick={() => setMonth(shiftMonth(month, 12))}
            className="sm-stepper-btn px-1.5"
          >
            »
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center">
        {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
          <span key={w} className="py-1 text-[11px] font-medium text-muted-foreground">
            {w}
          </span>
        ))}
        {cells.map((cell, idx) =>
          cell === null ? (
            <span key={`pad-${idx}`} />
          ) : (
            <button
              key={cell}
              type="button"
              disabled={cell < MIN_SM_DATE || cell > shiftYmd(today, 7)}
              onClick={() => {
                onSelect(cell);
                onClose();
              }}
              className={cn(
                "rounded-md py-1 font-mono text-xs transition",
                "hover:bg-accent hover:text-accent-foreground disabled:opacity-30",
                cell === date && "sm-key-primary font-semibold",
                cell === today && cell !== date && "ring-1 ring-sky-500/50 font-semibold text-sky-700 dark:text-sky-300"
              )}
            >
              {Number(cell.slice(6, 8))}
            </button>
          )
        )}
      </div>
      <div className="mt-2.5 flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
        <span>支持 1996 年至今历史回溯</span>
        <button
          type="button"
          onClick={() => {
            onSelect(today);
            onClose();
          }}
          className="font-medium text-sky-700 hover:underline dark:text-sky-300"
        >
          回到今日
        </button>
      </div>
    </div>
  );
}

const MODE_ITEMS: { id: SolarViewMode; label: string; icon: typeof Layers }[] = [
  { id: "index", label: "多波段总览", icon: Layers },
  { id: "full_disk", label: "全日面检视", icon: Telescope },
  { id: "forecast", label: "耀斑预报", icon: Zap },
  { id: "chimera", label: "日冕洞分割", icon: CircleDot },
  { id: "collections", label: "收藏与数据集", icon: BookMarked },
];

export function SolarMonitorHeader({
  date,
  today,
  mode,
  zone,
  region,
  isValidating,
  collectionCount = 0,
  dailyBookmarked = false,
  onModeChange,
  onDateChange,
  onToday,
  onZoneChange,
  onSelectRegionLookup,
  onRefresh,
  onOpenHelp,
  onToggleDailyBookmark,
}: {
  date: string;
  today: string;
  mode: SolarViewMode;
  zone: SolarTimeZone;
  region: string | null;
  isValidating: boolean;
  collectionCount?: number;
  dailyBookmarked?: boolean;
  onModeChange: (mode: SolarViewMode) => void;
  onDateChange: (ymd: string) => void;
  onToday: () => void;
  onZoneChange: (zone: SolarTimeZone) => void;
  onSelectRegionLookup: (match: RegionLookupMatch) => void;
  onRefresh: () => void;
  onOpenHelp: () => void;
  onToggleDailyBookmark?: () => void;
}) {
  const [calOpen, setCalOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [matches, setMatches] = useState<RegionLookupMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchNotFound, setSearchNotFound] = useState(false);

  const calWrapRef = useRef<HTMLDivElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (ev: MouseEvent) => {
      if (calWrapRef.current && !calWrapRef.current.contains(ev.target as Node)) {
        setCalOpen(false);
      }
      if (searchWrapRef.current && !searchWrapRef.current.contains(ev.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchNotFound(false);
      try {
        const res = await lookupSolarMonitorRegion(searchText);
        if (!active) return;
        setMatches(res.matches);
        setSearchNotFound(Boolean(searchText.trim()) && res.matches.length === 0);
      } catch {
        if (active) setMatches([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchText, searchOpen]);

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchText.trim();
    if (!trimmed) return;
    setSearching(true);
    setSearchNotFound(false);
    try {
      const res = await lookupSolarMonitorRegion(trimmed);
      const target = res.exact ?? res.matches[0];
      if (target) {
        onSelectRegionLookup(target);
        setSearchOpen(false);
        setSearchText("");
      } else {
        setMatches([]);
        setSearchNotFound(true);
        setSearchOpen(true);
      }
    } catch {
      setSearchNotFound(true);
    } finally {
      setSearching(false);
    }
  };

  const isFuture = date > today;
  const activeMode = mode === "region" ? "index" : mode;

  return (
    <header className="sm-chassis sm-header">
      <div className="sm-header-top">
        <div className="sm-header-brand">
          <span className="sm-brand-badge" aria-hidden="true">
            <Sun className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[15.5px] font-bold tracking-tight text-foreground">
                太阳活动监测
              </h2>
              <span className="rounded-md border border-border/80 bg-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground">
                SolarMonitor
              </span>
              {region && (
                <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  AR {region}
                </span>
              )}
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="太阳活动视图模式"
            className="sm-well sm-segmented"
          >
            {MODE_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeMode === id}
                onClick={() => onModeChange(id)}
                className="sm-segmented-btn"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
                {id === "collections" && collectionCount > 0 && (
                  <span className="sm-dock-count">{collectionCount}</span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="时间显示基准"
            className="sm-well sm-segmented"
          >
            <button
              type="button"
              aria-selected={zone === "UTC"}
              onClick={() => onZoneChange("UTC")}
              className="sm-segmented-btn px-2.5 text-[11.5px]"
            >
              UTC
            </button>
            <button
              type="button"
              aria-selected={zone === "Asia/Shanghai"}
              onClick={() => onZoneChange("Asia/Shanghai")}
              className="sm-segmented-btn px-2.5 text-[11.5px]"
            >
              北京时间
            </button>
          </div>

          {onToggleDailyBookmark && (
            <button
              type="button"
              onClick={onToggleDailyBookmark}
              aria-pressed={dailyBookmarked}
              aria-label={dailyBookmarked ? "已收藏当日" : "收藏当日"}
              title={dailyBookmarked ? `取消收藏 ${date} 当日观测快照` : `收藏 ${date} 当日观测快照`}
              className={cn(
                "sm-key px-2.5",
                dailyBookmarked && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              )}
            >
              <Star
                className={cn("size-3.5", dailyBookmarked && "fill-amber-400 text-amber-500")}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{dailyBookmarked ? "已收藏当日" : "收藏当日"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={isValidating}
            aria-label="刷新当日太阳监测数据"
            title="刷新当日监测数据"
            className="sm-key px-2.5"
          >
            <RotateCw
              className={cn("size-3.5", isValidating && "animate-spin")}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">刷新</span>
          </button>

          <button
            type="button"
            onClick={onOpenHelp}
            aria-label="查看太阳活动监测使用说明与术语"
            title="术语与使用说明"
            className="sm-key px-2.5"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">说明</span>
          </button>
        </div>
      </div>

      <div className="sm-header-bar">
        <div className="sm-date-cluster">
          <div className="sm-well sm-stepper-group" role="group" aria-label="向过去回溯">
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, -27))}
              disabled={shiftYmd(date, -27) < MIN_SM_DATE}
              title="前一个太阳卡林顿自转周（-27 天）"
              className="sm-stepper-btn"
            >
              « 自转周
            </button>
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, -7))}
              disabled={shiftYmd(date, -7) < MIN_SM_DATE}
              title="前一周（-7 天）"
              className="sm-stepper-btn"
            >
              ‹ 周
            </button>
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, -1))}
              disabled={shiftYmd(date, -1) < MIN_SM_DATE}
              title="前一天（-1 天，快捷键 ,）"
              className="sm-stepper-btn"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              <span>前一日</span>
            </button>
          </div>

          <div ref={calWrapRef} className="relative">
            <button
              type="button"
              onClick={() => setCalOpen((v) => !v)}
              aria-expanded={calOpen}
              aria-haspopup="dialog"
              className={cn(
                "sm-date-readout",
                isFuture && "text-red-600 dark:text-red-400"
              )}
              title="点击打开日历或输入历史日期"
            >
              <Calendar className="size-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{formatChineseDate(date)}</span>
              <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground">
                {date}
              </span>
            </button>
            {calOpen && (
              <DateCalendarPopover
                date={date}
                today={today}
                onSelect={onDateChange}
                onClose={() => setCalOpen(false)}
              />
            )}
          </div>

          <div className="sm-well sm-stepper-group" role="group" aria-label="向未来步进">
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, 1))}
              disabled={shiftYmd(date, 1) > shiftYmd(today, 7)}
              title="后一天（+1 天，快捷键 .）"
              className="sm-stepper-btn"
            >
              <span>后一日</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, 7))}
              disabled={shiftYmd(date, 7) > shiftYmd(today, 7)}
              title="后一周（+7 天）"
              className="sm-stepper-btn"
            >
              周 ›
            </button>
            <button
              type="button"
              onClick={() => onDateChange(shiftYmd(date, 27))}
              disabled={shiftYmd(date, 27) > shiftYmd(today, 7)}
              title="后一个太阳卡林顿自转周（+27 天）"
              className="sm-stepper-btn"
            >
              自转周 »
            </button>
          </div>

          <button
            type="button"
            onClick={onToday}
            className={cn(
              "sm-key",
              date === today ? "opacity-65" : "sm-key-primary"
            )}
            title={`跳转至今日观测（${today} UTC）`}
          >
            今日
          </button>
        </div>

        <div ref={searchWrapRef} className="relative w-full sm:w-auto sm:min-w-[264px]">
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchText}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="NOAA 编号检索，如 13664"
                aria-label="NOAA 活动区编号检索"
                className="sm-input w-full pl-8 pr-7 font-mono"
              />
              {searchText && (
                <button
                  type="button"
                  aria-label="清空检索"
                  onClick={() => {
                    setSearchText("");
                    setSearchNotFound(false);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <button type="submit" className="sm-key px-2.5 text-xs">
              检索
            </button>
          </form>

          {searchOpen && (
            <div
              role="listbox"
              aria-label="NOAA 活动区匹配结果"
              className="sm-chassis sm-popover right-0 w-full min-w-[260px] p-1.5"
            >
              <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
                <span>{searchText.trim() ? "历史 NOAA 活动区索引" : "近期观测活动区"}</span>
                {searching && <span>检索中…</span>}
              </div>
              {searchNotFound ? (
                <p className="px-2 py-2.5 text-xs text-muted-foreground">
                  未在 SolarMonitor 索引中找到 NOAA {searchText.trim()}。
                </p>
              ) : matches.length === 0 ? (
                <p className="px-2 py-2.5 text-xs text-muted-foreground">
                  {searching ? "正在查询 1996 年至今活动区目录…" : "输入 4 位或 5 位 NOAA 活动区编号"}
                </p>
              ) : (
                <ul className="max-h-60 overflow-y-auto">
                  {matches.map((item) => (
                    <li key={`${item.region}-${item.last_date}`}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectRegionLookup(item);
                          setSearchOpen(false);
                          setSearchText("");
                        }}
                        className="sm-dock-item font-mono"
                      >
                        <span className="font-semibold text-foreground">NOAA {item.region}</span>
                        <span className="text-[11px] text-muted-foreground">
                          末次观测 {ymdToIso(item.last_date)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
