import { changed, original } from "./experiment";

// The visual encodes order, not numeric distance. Keep the exported SVG identical to the report.
export function chartSvg(narrow = false) {
  const width = narrow ? 326 : 606;
  const start = narrow ? 74 : 92;
  const spacing = (width - start - (narrow ? 24 : 36)) / 4;
  const cx = (i: number) => start + i * spacing;
  const center = cx(2);
  const ink = "#475569";
  const green = "#087766";
  const size = narrow ? 13 : 15;
  const rows = [original, changed].map((row, index) => {
    const y = index ? 95 : 42;
    return `
    <text x="${narrow ? 26 : 36}" y="${y + 5}" fill="${ink}" font-size="${size - 1}">${index ? "替换后" : "替换前"}</text>
    <path d="M${cx(0)} ${y} H${cx(4)}" fill="none" stroke="#d5dce3" stroke-width="1.3"/>
    ${row.values.map((v, i) => {
      const middle = i === 2;
      const edited = i === 4 && index === 1;
      return `<circle cx="${cx(i)}" cy="${y}" r="${narrow ? 16 : 18}" fill="${middle ? green : edited ? "#fff2df" : "white"}" stroke="${middle ? green : edited ? "#edc38e" : "#d7dee6"}"/>
      <text x="${cx(i)}" y="${y + 5}" font-weight="${middle || edited ? 650 : 500}" font-size="${size}" fill="${middle ? "#fff" : edited ? "#a65a0a" : "#394556"}">${v}</text>`;
    }).join("")}`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 124" width="${width}" height="124" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',Arial,sans-serif" text-anchor="middle">
    <title>替换前后的中位数均为 6</title>
    <rect width="${width}" height="124" rx="10" fill="#f7f9fa"/>
    <rect x="${center - 24}" y="3" width="48" height="117" rx="21" fill="#e0f2ed"/>
    <text x="${center}" y="17" fill="${green}" font-size="${narrow ? 11 : 12}" font-weight="600">中位数</text>
    <path d="M${center} 44 V92" stroke="#85c6b8" stroke-dasharray="3 3"/>
    <path d="M${cx(4)} 64 v9 m-3 -3 l3 3 3 -3" stroke="#c58743" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    ${rows}
  </svg>`;
}
