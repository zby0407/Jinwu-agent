import { Plus } from "@/components/kubai-icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ModelAccount } from "@/lib/modelAccounts";
import { cn } from "@/lib/utils";

export function ModelAccountTabs({
  accounts,
  selected,
  name,
  defaultId,
  disabled,
  onChange,
  onName,
}: {
  accounts: ModelAccount[];
  selected: string;
  name: string;
  defaultId: string | null;
  disabled: boolean;
  onChange: (id: string) => void;
  onName: (name: string) => void;
}) {
  const tabClass =
    "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg px-3 py-2 text-muted-foreground hover:bg-accent/60 hover:text-foreground aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-foreground";
  return (
    <div className="grid min-w-0 gap-4">
      {accounts.length > 0 && (
        <div
          role="group"
          aria-label="接口账号"
          className="flex flex-wrap items-center gap-1 border-b border-border pb-3 text-sm"
        >
          {accounts.map((a) => (
            <button
              key={a.id}
              type="button"
              title={a.name}
              aria-pressed={a.id === selected}
              disabled={disabled}
              onClick={() => a.id !== selected && onChange(a.id)}
              className={tabClass}
            >
              <span className="truncate">{a.name}</span>
              {a.id === defaultId && (
                <span className="shrink-0 rounded bg-sky-100 px-1.5 text-[11px] font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                  默认
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            disabled={disabled}
            aria-pressed={selected === "new"}
            onClick={() => selected !== "new" && onChange("new")}
            className={cn(tabClass, "text-sky-700 dark:text-sky-300")}
          >
            <Plus
              className="size-3.5"
              aria-hidden="true"
            />{" "}
            添加账号
          </button>
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="model-account-name">账号名称</Label>
        <Input
          id="model-account-name"
          autoComplete="off"
          disabled={disabled}
          placeholder="例如：研究组接口"
          maxLength={40}
          value={name}
          onChange={(e) => onName(e.target.value)}
        />
      </div>
    </div>
  );
}
