"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Compass,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  LoaderCircle as Loader2,
  Pencil,
  Plus,
  Sparkles,
  User,
  type KubaiIconComponent as LucideIcon,
} from "@/components/kubai-icons";
import { MarkdownContent } from "@/app/components/MarkdownContent";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { scopeColor, scopeLabel } from "@/lib/observationGraph";
import { cn } from "@/lib/utils";

export interface MemoryProjectClient {
  project_id: string;
  slug?: string;
  display_name: string;
  description?: string;
  project_root?: string;
  profile_path: string;
  is_jinwu_project: boolean;
  is_default?: boolean;
  profile_exists: boolean;
  is_empty_template: boolean;
  size?: number;
  mtime?: number;
  observation_count: number;
}

export interface MemoryBotClient {
  bot_id: string;
  display_name: string;
  profile_path: string;
  profile_exists: boolean;
  size?: number;
  mtime?: number;
  observation_count: number;
}

export interface MemoryListingClient {
  entries: Array<{
    path: string;
    size: number;
    mtime: number;
    editable: boolean;
  }>;
  projects?: MemoryProjectClient[];
  bots?: MemoryBotClient[];
}

interface IdentityTabProps {
  listing: MemoryListingClient | null;
  listingLoading: boolean;
  onSaved?: () => void;
}

interface ProfileEntry {
  path: string;
  label: string;
  description: string;
  layer: "bot" | "project" | "global";
  badge?: string;
  exists?: boolean;
  isEmptyTemplate?: boolean;
  starterTemplate: string;
  Icon: LucideIcon;
}

const BOT_STARTER_TEMPLATE = `# Bot memory

金乌 Bot 的跨任务、跨实验群组长期运行记忆与协作准则。

## Orchestration lessons

## Delegation preferences

## Recurring swarm & task patterns

## Guardrails
`;

function projectStarterTemplate(displayName: string): string {
  return `# Project profile — ${displayName}

Notes about this workspace: conventions, commands, tests, and traps.

## Workspace conventions

## Commands that work

## Evaluation and testing

## Known traps
`;
}

const CORE_GLOBAL_ENTRIES: ProfileEntry[] = [
  {
    path: "profile/USER_PROFILE.md",
    label: "用户画像",
    description: "跨项目的长期背景、习惯与约束",
    layer: "global",
    starterTemplate: `# User profile

Things worth remembering about the person using JW.

## Stable facts

## Preferences

## Collaboration style

## Constraints
`,
    Icon: User,
  },
  {
    path: "profile/RESEARCH_TASTE.md",
    label: "研究偏好",
    description: "跨项目的科研审美、方法论与评估标准",
    layer: "global",
    starterTemplate: `# Research taste

Research taste to keep in mind: interests, standards, methods that tend to fit, and things to avoid.

## Interests

## Standards

## Methods that fit

## Things to avoid
`,
    Icon: Compass,
  },
  {
    path: "profile/SOUL.md",
    label: "SOUL",
    description: "金乌的核心价值观、语气与人格边界",
    layer: "global",
    starterTemplate: `# JW soul

Default behavior for this copy of JW.

## Operating principles

## Voice

## Lines not to cross
`,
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
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{entry.label}</span>
          {entry.badge && (
            <span className="flex-shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {entry.badge}
            </span>
          )}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {entry.description}
        </span>
      </span>
    </button>
  );
}

function ContentPanel({
  entry,
  onSaved,
}: {
  entry: ProfileEntry | null;
  onSaved?: () => void;
}) {
  const [content, setContent] = useState("");
  const [draft, setDraft] = useState("");
  const [notCreated, setNotCreated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    if (!entry) {
      setContent("");
      setDraft("");
      setNotCreated(false);
      return;
    }
    const reqId = ++reqRef.current;
    setLoading(true);
    setEditing(false);
    setNotCreated(false);
    setError(null);
    fetch(`/api/memory?path=${encodeURIComponent(entry.path)}`, {
      cache: "no-store",
    })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as {
          content?: string;
          error?: string;
          code?: string;
        };
        if (r.status === 404 || d.code === "NOT_FOUND") {
          return { missing: true as const };
        }
        if (!r.ok) {
          throw new Error(d.error || "加载失败。");
        }
        return { missing: false as const, content: d.content ?? "" };
      })
      .then((res) => {
        if (reqRef.current !== reqId) return;
        if (res.missing) {
          setNotCreated(true);
          setContent("");
          setDraft(entry.starterTemplate);
        } else {
          setNotCreated(false);
          setContent(res.content);
          setDraft(res.content);
        }
      })
      .catch((e: unknown) => {
        if (reqRef.current !== reqId) return;
        setContent("");
        setDraft("");
        setError(e instanceof Error ? e.message : "加载失败。");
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
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "保存失败。");
      setContent(draft);
      setNotCreated(false);
      setEditing(false);
      onSaved?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  };

  if (!entry) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        请选择一项记忆档案
      </div>
    );
  }

  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  const canSave = notCreated ? draft.trim().length > 0 : draft !== content;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
              style={{ background: scopeColor(entry.layer) }}
            >
              {scopeLabel(entry.layer)}
            </span>
            <span className="truncate text-sm font-medium">{entry.label}</span>
            {notCreated && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                尚未创建
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
            {entry.path}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1.5">
          {editing ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditing(false);
                  setDraft(notCreated ? entry.starterTemplate : content);
                }}
              >
                取消
              </Button>
              <Button
                size="sm"
                onClick={save}
                disabled={saving || !canSave}
              >
                {saving ? (
                  <>
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    正在保存
                  </>
                ) : notCreated ? (
                  "创建并保存"
                ) : (
                  "保存"
                )}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (notCreated && !draft) setDraft(entry.starterTemplate);
                setEditing(true);
              }}
              disabled={loading}
            >
              {notCreated ? (
                <>
                  <Plus
                    className="size-3.5"
                    aria-hidden="true"
                  />
                  创建并编辑
                </>
              ) : (
                <>
                  <Pencil
                    className="size-3.5"
                    aria-hidden="true"
                  />
                  编辑原文
                </>
              )}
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
        ) : notCreated ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="max-w-sm text-sm text-muted-foreground">
              该{scopeLabel(entry.layer)}记忆档案尚未在磁盘上创建。点击下方按钮即可使用默认模板初始化并开始编辑。
            </p>
            <Button
              size="sm"
              onClick={() => {
                setDraft(entry.starterTemplate);
                setEditing(true);
              }}
            >
              <Plus
                className="size-3.5"
                aria-hidden="true"
              />
              创建 {entry.label} 记忆
            </Button>
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="px-4 py-4">
              {body ? (
                <MarkdownContent content={body} />
              ) : (
                <p className="text-xs text-muted-foreground">
                  此档案内容为空，点击右上角「编辑原文」可添加记录。
                </p>
              )}
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

export function IdentityTab({
  listing,
  listingLoading,
  onSaved,
}: IdentityTabProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [showEmptyTemplates, setShowEmptyTemplates] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const existingPaths = useMemo(
    () => new Set((listing?.entries ?? []).map((e) => e.path)),
    [listing?.entries]
  );

  // Layer 1: Bot Memory
  const botEntries: ProfileEntry[] = useMemo(() => {
    const bots = listing?.bots?.length
      ? listing.bots
      : [
          {
            bot_id: "jinwu",
            display_name: "金乌 Bot",
            profile_path: "profile/bots/jinwu/BOT_MEMORY.md",
            profile_exists: existingPaths.has("profile/bots/jinwu/BOT_MEMORY.md"),
            observation_count: 0,
          },
        ];

    return bots.map((b) => ({
      path: b.profile_path,
      label: b.display_name,
      description: b.observation_count
        ? `Bot 自身记忆 · ${b.observation_count} 条观察`
        : "Bot 自身经验、调度偏好与运行准则",
      layer: "bot",
      badge: b.profile_exists ? undefined : "未创建",
      exists: b.profile_exists,
      starterTemplate: BOT_STARTER_TEMPLATE,
      Icon: Bot,
    }));
  }, [listing?.bots, existingPaths]);

  // Layer 2: Project Memory (active Jinwu projects + non-empty legacy projects,
  // with untouched empty templates tucked behind an off-by-default toggle).
  const { visibleProjectEntries, emptyTemplateCount } = useMemo(() => {
    const rawProjects = listing?.projects;
    if (rawProjects && rawProjects.length > 0) {
      let emptyCount = 0;
      const items: ProfileEntry[] = [];
      for (const p of rawProjects) {
        const isEmptyLegacy =
          !p.is_jinwu_project &&
          p.profile_exists &&
          p.is_empty_template &&
          p.observation_count === 0;
        if (isEmptyLegacy) {
          emptyCount += 1;
          if (!showEmptyTemplates) continue;
        }
        const descParts: string[] = [];
        if (p.slug && p.slug !== p.display_name) descParts.push(p.slug);
        else if (!p.is_jinwu_project && p.project_id !== p.display_name) {
          descParts.push(p.project_id);
        }
        if (p.observation_count > 0) {
          descParts.push(`${p.observation_count} 条观察`);
        }
        if (p.is_empty_template) descParts.push("空白模板");
        else if (!p.profile_exists) descParts.push("尚未初始化档案");

        let badge: string | undefined;
        if (p.is_default) badge = "默认";
        else if (p.is_jinwu_project && !p.profile_exists) badge = "未创建";
        else if (!p.is_jinwu_project && p.is_empty_template) badge = "空白模板";
        else if (!p.is_jinwu_project) badge = "历史项目";

        items.push({
          path: p.profile_path,
          label: p.display_name,
          description: descParts.join(" · ") || "项目共享记忆档案",
          layer: "project",
          badge,
          exists: p.profile_exists,
          isEmptyTemplate: p.is_empty_template,
          starterTemplate: projectStarterTemplate(p.display_name),
          Icon: FolderOpen,
        });
      }
      return { visibleProjectEntries: items, emptyTemplateCount: emptyCount };
    }

    // Fallback when listing has no `projects` metadata (legacy payload).
    const fallbackItems: ProfileEntry[] = (listing?.entries ?? [])
      .filter(
        (e) => e.path.startsWith("profile/projects/") && e.path.endsWith(".md")
      )
      .map((e) => {
        const segments = e.path.split("/");
        const id =
          segments.length >= 4
            ? `${segments[2]}/${segments.slice(3).join("/")}`
            : e.path;
        const label = id.replace(/\/PROJECT_PROFILE\.md$/, "");
        return {
          path: e.path,
          label,
          description: "项目档案",
          layer: "project",
          exists: true,
          starterTemplate: projectStarterTemplate(label),
          Icon: FolderOpen,
        };
      });
    return { visibleProjectEntries: fallbackItems, emptyTemplateCount: 0 };
  }, [listing?.projects, listing?.entries, showEmptyTemplates]);

  // Layer 3: Global Memory
  const globalEntries: ProfileEntry[] = useMemo(
    () =>
      CORE_GLOBAL_ENTRIES.map((e) => ({
        ...e,
        exists: existingPaths.has(e.path),
        badge:
          listing && !existingPaths.has(e.path) ? "未创建" : undefined,
      })),
    [existingPaths, listing]
  );

  const allEntries = useMemo(
    () => [...botEntries, ...visibleProjectEntries, ...globalEntries],
    [botEntries, visibleProjectEntries, globalEntries]
  );

  const selected = useMemo(
    () => allEntries.find((e) => e.path === selectedPath) ?? null,
    [allEntries, selectedPath]
  );

  useEffect(() => {
    if (listingLoading || allEntries.length === 0) return;
    if (!selectedPath || !allEntries.some((entry) => entry.path === selectedPath)) {
      // Default to USER_PROFILE.md if present, else first entry.
      const preferred =
        allEntries.find((e) => e.path === "profile/USER_PROFILE.md") ??
        allEntries[0];
      setSelectedPath(preferred.path);
    }
  }, [allEntries, listingLoading, selectedPath]);

  const sidebar = (
    <ScrollArea className="h-full">
      <div className="p-3">
        {/* Layer 1: Bot Memory */}
        <div className="mb-2 flex items-center gap-1.5">
          <Bot
            className="size-3.5 text-violet-500"
            aria-hidden="true"
          />
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Bot 记忆
          </p>
        </div>
        <div className="space-y-1.5">
          {botEntries.map((entry) => (
            <ProfileRow
              key={entry.path}
              entry={entry}
              selected={selected?.path === entry.path}
              onSelect={(e) => setSelectedPath(e.path)}
            />
          ))}
        </div>

        {/* Layer 2: Project Memory */}
        <div className="mb-2 mt-5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FolderOpen
              className="size-3.5 text-emerald-500"
              aria-hidden="true"
            />
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              项目记忆
            </p>
          </div>
          {emptyTemplateCount > 0 && (
            <button
              type="button"
              onClick={() => setShowEmptyTemplates((v) => !v)}
              aria-pressed={showEmptyTemplates}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title={
                showEmptyTemplates
                  ? "隐藏空白项目模板"
                  : `显示 ${emptyTemplateCount} 个空白项目模板`
              }
            >
              {showEmptyTemplates ? (
                <EyeOff className="size-3" aria-hidden="true" />
              ) : (
                <Eye className="size-3" aria-hidden="true" />
              )}
              空白模板 ({emptyTemplateCount})
            </button>
          )}
        </div>
        {listingLoading ? (
          <div className="flex h-10 items-center gap-2 text-xs text-muted-foreground">
            <Loader2
              className="size-3.5 animate-spin"
              aria-hidden="true"
            />
            正在加载项目…
          </div>
        ) : visibleProjectEntries.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            暂无含内容的项目记忆档案。
          </p>
        ) : (
          <div className="space-y-1.5">
            {visibleProjectEntries.map((entry) => (
              <ProfileRow
                key={entry.path}
                entry={entry}
                selected={selected?.path === entry.path}
                onSelect={(e) => setSelectedPath(e.path)}
              />
            ))}
          </div>
        )}

        {/* Layer 3: Global Memory */}
        <div className="mb-2 mt-5 flex items-center gap-1.5">
          <Globe
            className="size-3.5 text-blue-500"
            aria-hidden="true"
          />
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            全局记忆
          </p>
        </div>
        <div className="space-y-1.5">
          {globalEntries.map((entry) => (
            <ProfileRow
              key={entry.path}
              entry={entry}
              selected={selected?.path === entry.path}
              onSelect={(e) => setSelectedPath(e.path)}
            />
          ))}
        </div>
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
          <ContentPanel
            entry={selected}
            onSaved={onSaved}
          />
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
        <ContentPanel
          entry={selected}
          onSaved={onSaved}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
