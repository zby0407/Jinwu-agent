"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Compass, FolderOpen, LoaderCircle as Loader2, Pencil, Sparkles, User, type KubaiIconComponent as LucideIcon } from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { cn } from "@/lib/utils";

interface IdentityTabProps {
  listing: { entries: Array<{ path: string }> } | null;
  listingLoading: boolean;
}

interface ProfileEntry {
  path: string;
  label: string;
  description: string;
  Icon: LucideIcon;
}

const CORE_ENTRIES: ProfileEntry[] = [
  {
    path: "profile/USER_PROFILE.md",
    label: "用户",
    description: "关于研究者的长期背景信息",
    Icon: User,
  },
  {
    path: "profile/RESEARCH_TASTE.md",
    label: "研究偏好",
    description: "审美与方法论偏好",
    Icon: Compass,
  },
  {
    path: "profile/SOUL.md",
    label: "SOUL",
    description: "金乌的核心价值观与人格设定",
    Icon: Sparkles,
  },
];

function ProfileRow({
  entry,
  selected,
  onSelect,
}: {
  entry: ProfileEntry;
  selected: boolean;
  onSelect: (e: ProfileEntry) => void;
}) {
  const { Icon } = entry;

  return (
    <button
      type="button"
      onClick={() => onSelect(entry)}
      className={cn(
        "group flex w-full min-w-0 items-center gap-2 rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "border-[var(--brand)]/40 bg-accent"
          : "hover:border-[var(--brand)]/40 border-border bg-[var(--color-surface)] hover:bg-accent/60"
      )}
    >
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
          selected
            ? "bg-[var(--brand-solid)] text-[var(--brand-foreground)]"
            : "bg-muted text-[var(--brand)] group-hover:bg-background"
        )}
      >
        <Icon
          className="size-4"
          aria-hidden="true"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {entry.label}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {entry.description}
        </span>
      </span>
    </button>
  );
}

function ContentPanel({ entry }: { entry: ProfileEntry | null }) {
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    if (!entry) {
      setContent("");
      setDraft("");
      return;
    }
    const reqId = ++reqRef.current;
    setLoading(true);
    setEditing(false);
    setError(null);
    fetch(`/api/memory?path=${encodeURIComponent(entry.path)}`)
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as {
          content?: string;
          error?: string;
        };
        if (!r.ok) {
          throw new Error(d.error || "加载失败。" );
        }
        return d;
      })
      .then((d) => {
        if (reqRef.current !== reqId) return;
        setContent(d.content ?? "");
        setDraft(d.content ?? "");
      })
      .catch((e: unknown) => {
        if (reqRef.current !== reqId) return;
        setContent("");
        setDraft("");
        setError(e instanceof Error ? e.message : "加载失败。" );
      })
      .finally(() => {
        if (reqRef.current === reqId) setLoading(false);
      });
  }, [entry]);

  const save = async () => {
    if (!entry) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/memory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: entry.path, content: draft }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "保存失败。" );
      setContent(draft);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败。" );
    } finally {
      setSaving(false);
    }
  };

  if (!entry) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        请选择一项身份记忆
      </div>
    );
  }

  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
        <span className="text-sm font-medium">{entry.label}</span>
        <div className="flex items-center gap-1.5">
          {editing ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setDraft(content);
                }}
              >
                取消
              </Button>
              <Button
                size="sm"
                onClick={save}
                disabled={saving || draft === content}
              >
                {saving ? (
                  <>
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    正在保存
                  </>
                ) : (
                  "保存"
                )}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing(true)}
              disabled={loading}
            >
              <Pencil
                className="size-3.5"
                aria-hidden="true"
              />
              编辑原文
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="flex-shrink-0 px-4 py-2 text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2
              className="size-4 animate-spin"
              aria-hidden="true"
            />
            加载中…
          </div>
        ) : editing ? (
          <textarea
            aria-label={`编辑${entry.label}记忆`}
            className="size-full resize-none bg-background p-4 font-mono text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
          />
        ) : (
          <ScrollArea className="h-full">
            <div className="px-4 py-4">
              <MarkdownContent content={body} />
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

export function IdentityTab({ listing, listingLoading }: IdentityTabProps) {
  const [selected, setSelected] = useState<ProfileEntry | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const projectEntries: ProfileEntry[] = useMemo(
    () =>
      (listing?.entries ?? [])
        .filter(
          (e) =>
            e.path.startsWith("profile/projects/") && e.path.endsWith(".md")
        )
        .map((e) => {
          const segments = e.path.split("/");
          const id =
            segments.length >= 4
              ? `${segments[2]}/${segments.slice(3).join("/")}`
              : e.path;
          return {
            path: e.path,
            label: id.replace(/\/PROJECT_PROFILE\.md$/, ""),
            description: "项目档案",
            Icon: FolderOpen,
          };
        }),
    [listing?.entries]
  );

  const entries = useMemo(
    () => [...CORE_ENTRIES, ...projectEntries],
    [projectEntries]
  );

  useEffect(() => {
    if (listingLoading || entries.length === 0) return;
    if (!selected || !entries.some((entry) => entry.path === selected.path)) {
      setSelected(entries[0]);
    }
  }, [entries, listingLoading, selected]);

  const sidebar = (
    <ScrollArea className="h-full">
      <div className="p-3">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          身份档案
        </p>
        <div className="space-y-1.5">
          {CORE_ENTRIES.map((entry) => (
            <ProfileRow
              key={entry.path}
              entry={entry}
              selected={selected?.path === entry.path}
              onSelect={setSelected}
            />
          ))}
        </div>

        <p className="mb-2 mt-5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          项目档案
        </p>
        {listingLoading ? (
          <div className="flex h-10 items-center gap-2 text-xs text-muted-foreground">
            <Loader2
              className="size-3.5 animate-spin"
              aria-hidden="true"
            />
            正在加载项目…
          </div>
        ) : projectEntries.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            暂无项目档案。
          </p>
        ) : (
          <div className="space-y-1.5">
            {projectEntries.map((entry) => (
              <ProfileRow
                key={entry.path}
                entry={entry}
                selected={selected?.path === entry.path}
                onSelect={setSelected}
              />
            ))}
          </div>
        )}
      </div>
    </ScrollArea>
  );

  if (!isDesktop) {
    return (
      <div className="flex min-h-0 w-full flex-1 flex-col">
        <div className="max-h-[42svh] flex-shrink-0 overflow-hidden border-b border-border">
          {sidebar}
        </div>
        <div className="min-h-0 flex-1">
          <ContentPanel entry={selected} />
        </div>
      </div>
    );
  }

  return (
    <ResizablePanelGroup
      direction="horizontal"
      autoSaveId="jwmemory-identity"
      className="h-full"
    >
      <ResizablePanel
        defaultSize={35}
        minSize={22}
        maxSize={55}
      >
        {sidebar}
      </ResizablePanel>

      <ResizableHandle />

      <ResizablePanel
        defaultSize={65}
        minSize={45}
      >
        <ContentPanel entry={selected} />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
