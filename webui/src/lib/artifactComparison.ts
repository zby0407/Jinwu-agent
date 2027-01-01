// Preview a small, explicitly labelled before/after comparison. Never infer
// numbers from narrative prose, deltas, or unrelated columns.
export type MetricPair = { label: string; before: string; after: string };

const clean = (value: string) => value.trim().replace(/[*\x60]/g, "").trim();
const numeric = (value: string) => /^\d{1,12}(?:\.\d{1,8})?$/.test(value);
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(clean);

export function comparisonPairs(body: string): MetricPair[] {
  const lines = body.replace(/[\x60]{3}[\s\S]*?[\x60]{3}/g, "").split("\n");
  for (let i = 0; i < lines.length - 2; i++) {
    if (!lines[i].includes("|") || !lines[i + 1].includes("---")) continue;
    const headers = cells(lines[i]);
    const label = headers.findIndex(h => /^(指标|统计量|项目|metric)$/i.test(h));
    const before = headers.findIndex(h => /^(变化|修改|替换|调整|变更|实验)前$|^before$/i.test(h));
    const after = headers.findIndex(h => /^(变化|修改|替换|调整|变更|实验)后$|^after$/i.test(h));
    if (Math.min(label, before, after) < 0) continue;
    const pairs: MetricPair[] = [];
    for (let j = i + 2; j < lines.length && lines[j].includes("|"); j++) {
      const row = cells(lines[j]);
      if (row.length !== headers.length || !row[label] || !numeric(row[before]) || !numeric(row[after])) return [];
      pairs.push({ label: row[label], before: row[before], after: row[after] });
      if (pairs.length > 4) return [];
    }
    return pairs;
  }
  const values = new Map<string, { before?: string; after?: string }>();
  for (const line of lines) {
    const match = /^[-+•]?\s*(?:变化|修改|替换|调整|变更)(前|后)([^：:]{1,20})[：:]\s*(\S+)$/.exec(clean(line));
    if (!match || !numeric(match[3])) continue;
    const label = match[2].trim();
    const kind = match[1] === "前" ? "before" : "after";
    const row = values.get(label) ?? {};
    if (row[kind] || !label) return [];
    row[kind] = match[3];
    values.set(label, row);
  }
  if (values.size > 4) return [];
  return [...values].flatMap(([label, { before, after }]) => before && after ? [{ label, before, after }] : []);
}
