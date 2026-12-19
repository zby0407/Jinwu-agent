"use client";

import React, { useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy } from "@/components/kubai-icons";
import { copyText } from "@/lib/clipboard";
import {
  diffstatBlocks,
  splitDisplayPath,
  summarizeDiffFiles,
  type DiffChangeStatus,
  type ParsedDiffFile,
  type ParsedDiffLine,
} from "@/lib/traceDiff";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const LARGE_DIFF_THRESHOLD = 250;
const INITIAL_VISIBLE_LINES = 200;

function statusBadgeStyle(status: DiffChangeStatus): {
  label: string;
  title: string;
  cls: string;
} {
  switch (status) {
    case "A":
      return {
        label: "A",
        title: "新增文件",
        cls: "border-[#1a7f37]/40 bg-[#dafbe1] text-[#1a7f37] dark:border-[#3fb950]/45 dark:bg-[#2ea043]/25 dark:text-[#3fb950]",
      };
    case "D":
      return {
        label: "D",
        title: "删除文件",
        cls: "border-[#cf222e]/40 bg-[#ffebe9] text-[#cf222e] dark:border-[#f85149]/45 dark:bg-[#f85149]/25 dark:text-[#f85149]",
      };
    case "R":
      return {
        label: "R",
        title: "重命名 / 移动",
        cls: "border-[#9a6700]/40 bg-[#fff8c5] text-[#9a6700] dark:border-[#d29922]/45 dark:bg-[#d29922]/25 dark:text-[#e3b341]",
      };
    default:
      return {
        label: "M",
        title: "修改文件",
        cls: "border-[#0969da]/35 bg-[#ddf4ff] text-[#0969da] dark:border-[#58a6ff]/40 dark:bg-[#388bfd]/20 dark:text-[#58a6ff]",
      };
  }
}

export function DiffStatPills({
  additions,
  deletions,
  showBlocks = false,
  className,
}: {
  additions: number;
  deletions: number;
  showBlocks?: boolean;
  className?: string;
}) {
  if (additions === 0 && deletions === 0 && !showBlocks) return null;
  const blocks = showBlocks ? diffstatBlocks(additions, deletions, 5) : [];

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] font-semibold tabular-nums leading-4",
        className
      )}
    >
      {additions > 0 && (
        <span className="text-[#1a7f37] dark:text-[#3fb950]">+{additions}</span>
      )}
      {deletions > 0 && (
        <span className="text-[#cf222e] dark:text-[#f85149]">−{deletions}</span>
      )}
      {showBlocks && (
        <span
          className="ml-0.5 inline-flex items-center gap-[2px]"
          aria-hidden="true"
        >
          {blocks.map((kind, idx) => (
            <span
              key={idx}
              className={cn(
                "size-[7px] rounded-[1.5px]",
                kind === "add" && "bg-[#1a7f37] dark:bg-[#3fb950]",
                kind === "del" && "bg-[#cf222e] dark:bg-[#f85149]",
                kind === "neutral" && "bg-[#d0d7de] dark:bg-[#30363d]"
              )}
            />
          ))}
        </span>
      )}
    </span>
  );
}

function renderCodeContent(line: ParsedDiffLine): React.ReactNode {
  if (!line.segments || line.segments.length === 0) {
    return line.text || " ";
  }
  const markCls =
    line.kind === "add"
      ? "rounded-[2px] bg-[#abf2bc] dark:bg-[#2ea043]/45"
      : "rounded-[2px] bg-[#ffc1c0] dark:bg-[#f85149]/45";
  return line.segments.map((seg, idx) =>
    seg.changed ? (
      <mark key={idx} className={cn("text-inherit", markCls)}>
        {seg.text}
      </mark>
    ) : (
      <React.Fragment key={idx}>{seg.text}</React.Fragment>
    )
  );
}

export function DiffLinesTable({
  lines,
  maxHeightClass = "max-h-[420px]",
}: {
  lines: ParsedDiffLine[];
  maxHeightClass?: string;
}) {
  const [expandedAllLines, setExpandedAllLines] = useState(false);
  const shouldTruncate = !expandedAllLines && lines.length > LARGE_DIFF_THRESHOLD;
  const visibleLines = shouldTruncate ? lines.slice(0, INITIAL_VISIBLE_LINES) : lines;
  const hiddenCount = lines.length - visibleLines.length;

  if (lines.length === 0) {
    return (
      <div className="px-3 py-2.5 text-[12px] text-[#57606a] dark:text-[#8b949e]">
        无文本差异内容。
      </div>
    );
  }

  return (
    <div className={cn("overflow-auto bg-white dark:bg-[#0d1117]", maxHeightClass)}>
      <table className="w-full min-w-max border-collapse font-mono text-[12px] leading-[1.55]">
        <tbody>
          {visibleLines.map((line, idx) => {
            if (line.kind === "hunk") {
              return (
                <tr
                  key={idx}
                  className="bg-[#ddf4ff] text-[#0969da] dark:bg-[#388bfd]/15 dark:text-[#79c0ff]"
                >
                  <td
                    colSpan={2}
                    className="select-none bg-[#b6e3ff]/70 px-2 py-0.5 text-center text-[11px] text-[#57606a] dark:bg-[#388bfd]/22 dark:text-[#8b949e]"
                    aria-hidden="true"
                  >
                    ⋯
                  </td>
                  <td className="select-none px-1 py-0.5" aria-hidden="true" />
                  <td className="whitespace-pre py-0.5 pr-3 text-[11.5px]">
                    {line.text}
                  </td>
                </tr>
              );
            }

            if (line.kind === "meta") {
              return (
                <tr
                  key={idx}
                  className="bg-[#f6f8fa] text-[#57606a] dark:bg-[#161b22] dark:text-[#8b949e]"
                >
                  <td colSpan={3} className="select-none px-2 py-0.5" />
                  <td className="whitespace-pre py-0.5 pr-3 text-[11px] italic">
                    {line.text}
                  </td>
                </tr>
              );
            }

            const isAdd = line.kind === "add";
            const isDel = line.kind === "del";

            return (
              <tr
                key={idx}
                className={cn(
                  isAdd &&
                    "bg-[#dafbe1] text-[#1f2328] dark:bg-[#2ea043]/20 dark:text-[#e6edf3]",
                  isDel &&
                    "bg-[#ffebe9] text-[#1f2328] dark:bg-[#f85149]/20 dark:text-[#e6edf3]",
                  !isAdd &&
                    !isDel &&
                    "bg-white text-[#1f2328]/85 dark:bg-[#0d1117] dark:text-[#c9d1d9]"
                )}
              >
                <td
                  className={cn(
                    "w-[1%] min-w-[38px] select-none px-2 text-right align-top text-[11px] tabular-nums",
                    isAdd &&
                      "bg-[#ccffd8] text-[#1a7f37]/80 shadow-[inset_3px_0_0_#1a7f37] dark:bg-[#2ea043]/30 dark:text-[#3fb950]/85 dark:shadow-[inset_3px_0_0_#3fb950]",
                    isDel &&
                      "bg-[#ffd7d5] text-[#cf222e]/80 shadow-[inset_3px_0_0_#cf222e] dark:bg-[#f85149]/30 dark:text-[#f85149]/85 dark:shadow-[inset_3px_0_0_#f85149]",
                    !isAdd &&
                      !isDel &&
                      "bg-[#f6f8fa] text-[#6e7781] dark:bg-[#0d1117] dark:text-[#6e7681]"
                  )}
                >
                  {line.oldLine ?? ""}
                </td>
                <td
                  className={cn(
                    "w-[1%] min-w-[38px] select-none border-r border-[#d0d7de]/70 px-2 text-right align-top text-[11px] tabular-nums dark:border-[#30363d]/80",
                    isAdd &&
                      "bg-[#ccffd8] text-[#1a7f37]/80 dark:bg-[#2ea043]/30 dark:text-[#3fb950]/85",
                    isDel &&
                      "bg-[#ffd7d5] text-[#cf222e]/80 dark:bg-[#f85149]/30 dark:text-[#f85149]/85",
                    !isAdd &&
                      !isDel &&
                      "bg-[#f6f8fa] text-[#6e7781] dark:bg-[#0d1117] dark:text-[#6e7681]"
                  )}
                >
                  {line.newLine ?? ""}
                </td>
                <td
                  className={cn(
                    "w-[20px] select-none px-1 text-center align-top font-semibold",
                    isAdd && "text-[#1a7f37] dark:text-[#3fb950]",
                    isDel && "text-[#cf222e] dark:text-[#f85149]"
                  )}
                  aria-hidden="true"
                >
                  {isAdd ? "+" : isDel ? "-" : " "}
                </td>
                <td className="whitespace-pre pr-3 align-top">
                  {renderCodeContent(line)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {shouldTruncate && (
        <div className="border-t border-[#d0d7de] bg-[#f6f8fa] px-3 py-1.5 text-center dark:border-[#30363d] dark:bg-[#161b22]">
          <button
            type="button"
            onClick={() => setExpandedAllLines(true)}
            className="text-[11.5px] font-medium text-[#0969da] hover:underline dark:text-[#58a6ff]"
          >
            展开其余 {hiddenCount} 行差异
          </button>
        </div>
      )}
    </div>
  );
}

function DiffFileCard({
  file,
  open,
  onToggle,
  maxHeightClass,
}: {
  file: ParsedDiffFile;
  open: boolean;
  onToggle: () => void;
  maxHeightClass: string;
}) {
  const [copied, setCopied] = useState(false);
  const badge = statusBadgeStyle(file.status);
  const { dir, name } = splitDisplayPath(file.path);

  const handleCopy = async (event: React.MouseEvent) => {
    event.stopPropagation();
    const ok = await copyText(file.raw || file.path);
    if (ok) {
      setCopied(true);
      toast.success("已复制 Diff");
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error("复制失败");
    }
  };

  return (
    <div
      data-testid="trace-diff-file"
      data-diff-status={file.status}
      className="overflow-hidden rounded-md border border-[#d0d7de] bg-white dark:border-[#30363d] dark:bg-[#0d1117]"
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "flex cursor-pointer items-center gap-2 bg-[#f6f8fa] px-2.5 py-1.5 text-left transition-colors hover:bg-[#eef1f4] dark:bg-[#161b22] dark:hover:bg-[#1f242c]",
          open && "border-b border-[#d0d7de] dark:border-[#30363d]"
        )}
      >
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-[#57606a] dark:text-[#8b949e]" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-[#57606a] dark:text-[#8b949e]" aria-hidden="true" />
        )}
        <span
          title={badge.title}
          className={cn(
            "inline-flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border font-mono text-[10px] font-bold leading-none",
            badge.cls
          )}
        >
          {badge.label}
        </span>
        <span
          className="min-w-0 flex-1 truncate font-mono text-[12px] leading-5"
          title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        >
          {file.oldPath && (
            <>
              <span className="text-[#57606a] dark:text-[#8b949e]">
                {file.oldPath}
              </span>
              <span className="mx-1 text-[#57606a] dark:text-[#8b949e]">→</span>
            </>
          )}
          {dir && (
            <span className="text-[#57606a] dark:text-[#8b949e]">{dir}</span>
          )}
          <span className="font-semibold text-[#1f2328] dark:text-[#e6edf3]">
            {name}
          </span>
        </span>
        <DiffStatPills
          additions={file.additions}
          deletions={file.deletions}
          showBlocks
        />
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`复制 ${file.path} Diff`}
          title="复制 Diff"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded border border-transparent text-[#57606a] transition-colors hover:border-[#d0d7de] hover:bg-white hover:text-[#1f2328] dark:text-[#8b949e] dark:hover:border-[#30363d] dark:hover:bg-[#0d1117] dark:hover:text-[#e6edf3]"
        >
          {copied ? (
            <Check className="size-3 text-[#1a7f37] dark:text-[#3fb950]" aria-hidden="true" />
          ) : (
            <Copy className="size-3" aria-hidden="true" />
          )}
        </button>
      </div>
      {open && <DiffLinesTable lines={file.lines} maxHeightClass={maxHeightClass} />}
    </div>
  );
}

export function TraceDiffViewer({
  files,
  defaultExpandAll = true,
  maxHeightClass = "max-h-[420px]",
  className,
}: {
  files: ParsedDiffFile[];
  defaultExpandAll?: boolean;
  maxHeightClass?: string;
  className?: string;
}) {
  const [openMap, setOpenMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const file of files) {
      initial[file.path] = defaultExpandAll;
    }
    return initial;
  });

  if (files.length === 0) return null;

  const stats = summarizeDiffFiles(files);
  const allOpen = files.every((file) => openMap[file.path] ?? defaultExpandAll);

  const toggleAll = () => {
    const next: Record<string, boolean> = {};
    for (const file of files) {
      next[file.path] = !allOpen;
    }
    setOpenMap(next);
  };

  return (
    <div className={cn("space-y-2", className)} data-testid="trace-diff-viewer">
      {files.length > 1 && (
        <div className="flex items-center justify-between gap-2 px-0.5 text-[11.5px] text-[#57606a] dark:text-[#8b949e]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#1f2328] dark:text-[#e6edf3]">
              {stats.filesChanged} 个文件变更
            </span>
            <DiffStatPills
              additions={stats.additions}
              deletions={stats.deletions}
              showBlocks
            />
          </div>
          <button
            type="button"
            onClick={toggleAll}
            className="text-[11px] font-medium text-[#0969da] hover:underline dark:text-[#58a6ff]"
          >
            {allOpen ? "全部收起" : "全部展开"}
          </button>
        </div>
      )}
      {files.map((file) => (
        <DiffFileCard
          key={file.path}
          file={file}
          open={openMap[file.path] ?? defaultExpandAll}
          onToggle={() =>
            setOpenMap((prev) => ({
              ...prev,
              [file.path]: !(prev[file.path] ?? defaultExpandAll),
            }))
          }
          maxHeightClass={maxHeightClass}
        />
      ))}
    </div>
  );
}
