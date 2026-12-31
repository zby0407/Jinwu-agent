"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Check, ChevronDown, Folder, FolderPlus, LoaderCircle } from "@/components/kubai-icons";
import type { DailyPaper } from "@/lib/dailyPapers";
import {
  addPinnedGroundTruth,
  fetchProjectsWithReferences,
  paperReferenceFields,
  type ProjectHomeData,
  type ProjectHomeProject,
} from "@/lib/projectHome";
import { notifyProjectsChanged } from "@/lib/projectSelection";

function normalizedDoi(value?: string) {
  return value?.trim().toLowerCase().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/, "");
}

function hasPaper(project: ProjectHomeProject, paper: DailyPaper) {
  const doi = normalizedDoi(paper.doi);
  const url = paper.url || paper.pdf_url;
  return project.pinned_ground_truth.some(item =>
    item.kind === "anchor_paper" && (
      item.source_id === (paper.source_id || paper.id) ||
      (doi && normalizedDoi(item.on_demand_meta?.doi) === doi) ||
      (url && (item.source_path === url || item.on_demand_meta?.url === url)) ||
      (!item.source_id && !item.on_demand_meta?.doi &&
        item.title.trim().toLowerCase() === paper.title.trim().toLowerCase())
    )
  );
}

export function DailyPaperProjectMenu({ paper, onNotice }: {
  paper: DailyPaper;
  onNotice: (notice: { type: "ok" | "error"; text: string }) => void;
}) {
  const { mutate: updateCache } = useSWRConfig();
  const { data: projects, error, isValidating, mutate } = useSWR(
    "daily-papers:projects",
    fetchProjectsWithReferences,
    { revalidateOnMount: false, revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const [saving, setSaving] = useState(false);

  async function addToProject(project: ProjectHomeProject) {
    if (saving || hasPaper(project, paper)) return;
    setSaving(true);
    try {
      const result = await addPinnedGroundTruth(project.id, {
        ...paperReferenceFields({
          ...paper,
          authors: paper.authors.join(", "),
          year: paper.year ?? (Number(paper.published?.slice(0, 4)) || null),
          url: paper.url || paper.pdf_url,
          source_id: paper.source_id || paper.id,
        }),
        mode: "on_demand",
      });
      void updateCache<ProjectHomeData>(
        ["project-home", project.id],
        current => current && { ...current, ...result },
        { revalidate: false },
      );
      notifyProjectsChanged();
      onNotice({ type: "ok", text: `已添加到「${project.name}」的参考资料` });
    } catch (err) {
      onNotice({ type: "error", text: err instanceof Error ? err.message : "添加参考资料失败" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Menu.Root key={paper.id} modal={false} onOpenChange={open => { if (open) void mutate(); }}>
      <Menu.Trigger
        disabled={saving}
        className="flex w-full items-center gap-2 rounded-xl border border-[var(--color-border,#e2e8f0)] bg-[var(--color-surface,#fff)] px-3.5 py-2.5 text-left text-xs font-medium transition-colors hover:bg-[var(--papers-muted)] disabled:opacity-60 data-[state=open]:bg-[var(--papers-muted)]"
      >
        {saving ? <LoaderCircle className="size-4 animate-spin" /> :
          <FolderPlus className="size-4 text-[var(--papers-accent)]" />}
        添加到项目参考资料
        <ChevronDown className="ml-auto size-3.5 opacity-60" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end" sideOffset={5} collisionPadding={10} hideWhenDetached
          className="z-[60] max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto rounded-xl border border-border bg-popover p-1 text-xs text-popover-foreground shadow-lg"
        >
          <Menu.Label className="px-2.5 py-2 text-[11px] text-muted-foreground">
            选择项目 · 按需使用
          </Menu.Label>
          {isValidating ? (
            <div role="status" className="px-2.5 py-2 text-muted-foreground">正在加载项目…</div>
          ) : error ? (
            <Menu.Item
              onSelect={event => { event.preventDefault(); void mutate(); }}
              className="cursor-pointer rounded-lg px-2.5 py-2 text-destructive outline-none data-[highlighted]:bg-accent"
            >
              加载项目失败，点击重试
            </Menu.Item>
          ) : !projects?.length ? (
            <div className="px-2.5 py-2 text-muted-foreground">暂无项目，请先在项目管理中创建</div>
          ) : projects.map(project => {
            const saved = hasPaper(project, paper);
            return (
              <Menu.Item
                key={project.id}
                disabled={saved}
                onSelect={() => void addToProject(project)}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2.5 outline-none data-[disabled]:cursor-default data-[highlighted]:bg-accent data-[disabled]:text-muted-foreground"
              >
                <Folder className="size-4 shrink-0" />
                <span className="truncate" title={project.name}>{project.name}</span>
                {saved && (
                  <span className="ml-auto flex shrink-0 items-center gap-1 text-emerald-700 dark:text-emerald-300">
                    <Check className="size-3.5" />已添加
                  </span>
                )}
              </Menu.Item>
            );
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
