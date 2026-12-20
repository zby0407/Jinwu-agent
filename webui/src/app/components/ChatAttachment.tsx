import { Database, File, FileText, Image, X } from "@/components/kubai-icons";
import { cn } from "@/lib/utils";

function attachmentIcon(name: string) {
  if (/\.(png|jpe?g|gif|svg|webp|bmp|tiff?)$/i.test(name)) return Image;
  if (/\.(csv|tsv|xlsx?|jsonl?|parquet)$/i.test(name)) return Database;
  if (/\.(pdf|docx?|md|txt|tex)$/i.test(name)) return FileText;
  return File;
}

export function ChatAttachment({ name, path, onRemove }: {
  name: string;
  path?: string;
  onRemove?: () => void;
}) {
  const Icon = attachmentIcon(name);
  const extension = name.match(/\.[a-z0-9]{1,10}$/i)?.[0];
  return (
    <span className={cn(
      "inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs text-foreground",
      onRemove ? "border border-border bg-muted" : "bg-foreground/5"
    )}>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <bdi className="flex min-w-0 max-w-48" title={path ?? name}>
        <span className="truncate">{extension ? name.slice(0, -extension.length) : name}</span>
        {extension && <span className="shrink-0">{extension}</span>}
      </bdi>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`从此消息中移除 ${name}`}
          title={`从此消息中移除 ${name}`}
          className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
