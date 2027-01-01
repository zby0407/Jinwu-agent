import { Database, Folder, MessageSquare, X } from "@/components/kubai-icons";
import { mentionLabels, type ObjectMention } from "@/lib/researchMessage";
import { cn } from "@/lib/utils";

const icons = { thread: MessageSquare, project: Folder, dataset: Database };

export function MentionIcon({ kind }: Pick<ObjectMention, "kind">) {
  const Icon = icons[kind];
  return (
    <Icon
      aria-hidden="true"
      size={15}
      variant="outline"
      className="shrink-0"
    />
  );
}

export function ObjectMentions({
  items,
  onChange,
  className,
}: {
  items?: ObjectMention[];
  onChange?: (next: ObjectMention[]) => void;
  className?: string;
}) {
  if (!items?.length) return null;
  return (
    <ul
      aria-label="引用对象"
      className={cn(
        "flex min-w-0 flex-wrap gap-1.5",
        onChange && "max-h-[20dvh] overflow-y-auto overscroll-contain",
        className
      )}
    >
      {items.map(({ kind, id, title }, index) => (
        <li
          key={kind + ":" + id}
          title={mentionLabels[kind] + " · " + title + " (" + id + ")"}
          className={cn(
            "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs leading-5",
            onChange
              ? "bg-[var(--brand)]/8 ring-[var(--brand)]/15 text-foreground ring-1 ring-inset"
              : "bg-current/10"
          )}
        >
          <span className={cn(onChange && "text-[var(--brand)]")}>
            <MentionIcon kind={kind} />
          </span>
          <span className="shrink-0 opacity-75">{mentionLabels[kind]}</span>
          <span className="max-w-60 truncate font-medium">{title}</span>
          {onChange && (
            <button
              type="button"
              aria-label={`移除${mentionLabels[kind]}「${title}」`}
              onClick={() => onChange(items.filter((_, i) => i !== index))}
              className="hover:bg-current/10 -mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded-md opacity-70 hover:opacity-100"
            >
              <X
                aria-hidden="true"
                size={13}
              />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
