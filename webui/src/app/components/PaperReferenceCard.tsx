import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  X,
} from "@/components/kubai-icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { DailyPaper } from "@/lib/dailyPapers";
import { safeExternalUrl } from "@/lib/solarMonitor";

export function PaperReferenceCard({
  paper,
  onRemove,
}: {
  paper: DailyPaper;
  onRemove?: () => void;
}) {
  const title = paper.title_zh || paper.title;
  const source =
    paper.journal ||
    (paper.arxiv_id && `arXiv:${paper.arxiv_id}`) ||
    paper.doi ||
    paper.source_id;
  const year =
    paper.published?.slice(0, 4) ||
    (typeof paper.year === "number" ? paper.year : null);
  const url = safeExternalUrl(paper.url) || safeExternalUrl(paper.pdf_url);
  return (
    <div
      role="group"
      aria-label="论文引用"
      className="flex w-fit min-w-0 max-w-full items-center gap-1 rounded-xl border border-sky-600/20 bg-background/90 p-1 text-foreground dark:border-sky-300/20"
    >
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            aria-label={`查看论文：${title}`}
            className="flex min-w-0 max-w-lg items-center gap-2.5 rounded-lg p-1 text-left transition-colors hover:bg-sky-500/5"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-300">
              <BookOpen
                className="size-[18px]"
                aria-hidden="true"
              />
            </span>
            <span className="min-w-0">
              <span className="line-clamp-2 text-[13px] font-medium leading-[18px] [overflow-wrap:anywhere]">
                {title}
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                <span className="text-sky-700 dark:text-sky-300">论文</span>
                {year && ` · ${year}`}
                {source && ` · ${source}`}
              </span>
            </span>
            <ChevronRight
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </button>
        </DialogTrigger>
        <DialogContent className="grid-cols-1 gap-3 p-5 [overflow-wrap:anywhere] sm:max-w-xl">
          <DialogTitle className="pr-6 text-base leading-snug">
            {title}
          </DialogTitle>
          <DialogDescription
            className="space-y-1 text-xs leading-relaxed"
            asChild
          >
            <div>
              {paper.title_zh && <div>{paper.title}</div>}
              <div>{paper.authors.join(", ")}</div>
              <div>
                {[source, paper.published || year].filter(Boolean).join(" · ")}
              </div>
            </div>
          </DialogDescription>
          <p className="whitespace-pre-wrap border-t pt-3 text-sm leading-relaxed">
            {paper.abstract || "暂无摘要"}
          </p>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline"
            >
              查看原文{" "}
              <ExternalLink
                className="size-3.5"
                aria-hidden="true"
              />
            </a>
          )}
        </DialogContent>
      </Dialog>
      {onRemove && (
        <button
          type="button"
          aria-label="移除论文引用"
          title="移除论文引用"
          onClick={onRemove}
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X
            className="size-4"
            aria-hidden="true"
          />
        </button>
      )}
    </div>
  );
}
