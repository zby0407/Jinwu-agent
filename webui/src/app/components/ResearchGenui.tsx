"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { Activity, ChevronDown, Compass, Copy, Flask, GitBranch, History } from "@/components/kubai-icons";
import { copyText } from "@/lib/clipboard";
import {
  hypothesisLabels,
  parseResearchGenui,
  researchAnnotationText,
  researchLabels,
  type ReplayResearch,
  type ResearchAnnotation,
} from "@/lib/researchGenui";
import { cn } from "@/lib/utils";
import { CodeBlock } from "./CodeBlock";

const styles = {
  diagnosis: { Icon: Activity, color: "text-sky-700 dark:text-sky-300", label: "观察依据" },
  hypotheses: { Icon: GitBranch, color: "text-violet-700 dark:text-violet-300", label: "如何区分" },
  lineage: { Icon: History, color: "text-amber-800 dark:text-amber-300", label: "适用边界" },
  decision: { Icon: Compass, color: "text-teal-700 dark:text-teal-300", label: "判断标准" },
};

type ResearchGenuiProps = { raw: string; isStreaming: boolean } | { replay: ReplayResearch };

export function ResearchGenui(props: ResearchGenuiProps) {
  if ("replay" in props) return <ResearchCard data={props.replay} />;
  const { raw, isStreaming } = props;
  const data = parseResearchGenui(raw);
  if (!data) {
    if (isStreaming) {
      return (
        <div role="status" className="not-prose flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          <Flask className="size-4 animate-pulse" aria-hidden="true" />
          正在整理科研标注…
        </div>
      );
    }
    return <CodeBlock language="json" value={raw} />;
  }
  return <ResearchCard data={data} />;
}

function ResearchCard({ data }: { data: ResearchAnnotation | ReplayResearch }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const replay = "receipt" in data ? data : null;

  return (
    <section
      aria-label="科研标注"
      className="not-prose overflow-hidden rounded-xl border border-border bg-card text-sm leading-relaxed text-card-foreground"
    >
      <div className="flex items-center gap-1 border-b border-border/70 bg-muted/35 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Flask className="size-4 shrink-0" aria-hidden="true" />
            科研标注
          </span>
          <span className={cn(
            "rounded-md px-1.5 py-0.5 text-xs font-medium",
            !replay ? "bg-muted text-muted-foreground"
              : replay.source === "仅流程验证"
                ? "bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : "bg-sky-500/10 text-sky-700 dark:text-sky-300"
          )}>
            {replay?.source ?? "AI 判断"}
          </span>
          <span className="text-xs text-muted-foreground">{data.scope}</span>
        </div>
        <button
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? "收起依据" : "展开依据"}
          <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
        </button>
      </div>
      <dl id={id} className="divide-y divide-border/65 px-3.5">
        {data.groups.map(({ key, notes }) => {
          const { Icon, color, label } = styles[key];
          return (
            <div key={key} className="grid gap-1.5 py-3 sm:grid-cols-[6.75rem_minmax(0,1fr)] sm:gap-3">
              <dt className={cn("flex items-center gap-1.5 self-start text-[13px] font-medium leading-[1.65]", color)}>
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {researchLabels[key]}
              </dt>
              <dd className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
                {notes.map(({ summary, detail, status, evidence }, index) => (
                  <div key={index}>
                    {status && (
                      <span className="mr-2 inline-flex items-center gap-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">
                        <span className={cn("font-mono", color)}>{String.fromCharCode(65 + index)}</span>
                        <span>{hypothesisLabels[status]}</span>
                      </span>
                    )}
                    {summary}
                    {expanded && (
                      <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                        {label}：{detail}
                        {evidence && (
                          <div className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap border-l-2 border-border pl-2 font-mono text-xs leading-5">
                            依据：{evidence}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
      {replay && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-3.5 py-2 text-xs text-muted-foreground">
          <span title={`SHA-256：${replay.receipt}`}>
            回执 <span className="font-mono">{replay.receipt.slice(0, 12)}</span>
          </span>
          <span>非独立验证</span>
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={async () => {
              if (await copyText(researchAnnotationText(replay))) toast.success("科研标注已复制");
              else toast.error("无法复制到剪贴板。");
            }}
          >
            <Copy aria-hidden="true" className="size-3.5" />
            复制标注
          </button>
        </div>
      )}
    </section>
  );
}
