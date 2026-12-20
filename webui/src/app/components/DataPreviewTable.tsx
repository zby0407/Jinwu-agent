import { Fragment } from "react";
import { cn } from "@/lib/utils";

function formatCell(value: unknown): string {
  if (value == null) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function DataPreviewTable({
  columns,
  rows,
  label,
  offset = 0,
  tailStart,
  className,
  alignNumbers = false,
}: {
  columns: string[];
  rows: unknown[][];
  label: string;
  offset?: number;
  tailStart?: { index: number; omitted: number };
  className?: string;
  alignNumbers?: boolean;
}) {
  if (rows.length === 0) {
    return <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">暂无数据记录。</p>;
  }

  const numeric = alignNumbers ? columns.map((_, i) => rows.some(row => typeof row[i] === "number")) : [];
  return (
    <div
      role="region"
      aria-label={`${label}滚动区`}
      tabIndex={0}
      className={cn("max-h-80 min-w-0 overflow-auto rounded-md border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring", className)}
    >
      <table aria-label={label} className="w-full border-separate border-spacing-0 text-left text-xs">
        <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
          <tr>
            <th scope="col" className="whitespace-nowrap border-b border-r border-border px-3 py-2 font-medium">行号</th>
            {columns.map((column, index) => (
              <th key={index} scope="col" className={cn("whitespace-nowrap border-b border-r border-border px-3 py-2 font-medium last:border-r-0", numeric[index] && "text-right")}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="bg-card">
          {rows.map((row, index) => {
            const number = offset + index + 1 + (tailStart && index >= tailStart.index ? tailStart.omitted : 0);
            return (
              <Fragment key={number}>
                {tailStart && index === tailStart.index && (
                  <tr>
                    <td colSpan={columns.length + 1} className="border-b border-border bg-muted px-3 py-1.5 text-center text-muted-foreground">
                      中间省略 {tailStart.omitted.toLocaleString("zh-CN")} 行
                    </td>
                  </tr>
                )}
                <tr className="even:bg-muted/50 hover:bg-accent/60">
                  <th scope="row" className="whitespace-nowrap border-b border-r border-border/70 px-3 py-1.5 text-right font-normal tabular-nums text-muted-foreground">
                    {number}
                  </th>
                  {columns.map((_, columnIndex) => {
                    const cell = row[columnIndex];
                    return (
                      <td
                        key={columnIndex}
                        className={cn("whitespace-pre border-b border-r border-border/70 px-3 py-1.5 last:border-r-0", (numeric[columnIndex] || typeof cell === "number") && "text-right tabular-nums", cell == null && "text-muted-foreground")}
                      >
                        {formatCell(cell)}
                      </td>
                    );
                  })}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
