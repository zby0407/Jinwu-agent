export function formatTime(date: Date, now = new Date()): string {
  if (!Number.isFinite(date.getTime())) return "—";

  const diff = now.getTime() - date.getTime();
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));

  if (days <= 0) {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }
  if (days === 1) return "昨天";
  if (days < 7) {
    return new Intl.DateTimeFormat("zh-CN", { weekday: "long" }).format(date);
  }
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function formatFullTime(date: Date): string {
  if (!Number.isFinite(date.getTime())) return "未知时间";

  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(date);
}

/** Compact relative timestamp for dense lists: "今天 14:20" / "昨天 22:35" /
 *  "12月1日 17:45" within the current year, full date beyond it. */
export function formatCompactTime(date: Date, now = new Date()): string {
  if (!Number.isFinite(date.getTime())) return "未知时间";

  const time = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);

  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (dayDiff <= 0) return `今天 ${time}`;
  if (dayDiff === 1) return `昨天 ${time}`;
  if (date.getFullYear() === now.getFullYear()) {
    const md = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date);
    return `${md} ${time}`;
  }
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric" }).format(date);
}
