"use client";

import { useCallback, useMemo, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { useThreads } from "./useThreads";
import type { ProjectItem } from "./useProjects";
import type { ComposerMenuItem } from "@/app/components/ComposerCommandMenu";
import { projectExpertItems, type ComposerTrigger, type ProjectExpert } from "@/lib/composerCommands";
import { fetchDataSources } from "@/lib/dataSources";
import { projectIdFromWorkspacePath } from "@/lib/projectSelection";
import { formatCompactTime } from "@/lib/time";
import {
  filterWorkspaceMentionFiles,
  formatFileSize,
  formatWorkspaceFileMention,
  type WorkspaceMentionFile,
} from "@/lib/workspaceFileMentions";
import { mentionLabels, type ObjectMention } from "@/lib/researchMessage";

type Category = "全部" | "专家" | "文件" | (typeof mentionLabels)[keyof typeof mentionLabels];

type Options = {
  trigger: ComposerTrigger | null;
  threadId?: string | null;
  projects: ProjectItem[];
  projectsLoading: boolean;
  projectsError?: Error;
  experts: boolean;
  roster?: ProjectExpert[];
  workspace?: { files: WorkspaceMentionFile[]; loading: boolean };
};

export function useComposerMentions({
  trigger,
  threadId,
  projects,
  projectsLoading,
  projectsError,
  experts,
  roster,
  workspace,
}: Options) {
  const start = trigger?.trigger === "@" ? trigger.start : undefined;
  const [filter, setFilter] = useState<Category>("全部");
  const [lastStart, setLastStart] = useState(start);
  if (start !== lastStart) {
    setLastStart(start);
    setFilter("全部");
  }
  const categories: Category[] = ["全部"];
  if (experts) categories.push("专家");
  if (workspace) categories.push("文件");
  categories.push("会话", "项目", "数据集");
  const category = categories.includes(filter) ? filter : "全部";
  const show = (kind: Category) => start !== undefined && (category === "全部" || category === kind);
  const threads = useThreads({ enabled: show("会话"), loadAll: true });
  const catalog = useSWR(show("数据集") ? "composer:data-sources" : null, () => fetchDataSources(), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const query = trigger?.query.toLowerCase() ?? "";
  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const items: ComposerMenuItem[] = [];
  const pending: string[] = [];
  const unavailable: string[] = [];

  if (experts && show("专家")) items.push(...projectExpertItems(query, roster));
  if (workspace && show("文件")) {
    if (workspace.loading) pending.push("文件");
    else
      for (const file of filterWorkspaceMentionFiles(
        workspace.files,
        query,
        category === "全部" && !query ? 3 : 12
      )) {
        items.push({
          id: `file:${file.path}`,
          label: formatWorkspaceFileMention(file.path),
          group: "工作区文件",
          description: `${file.ext || "file"} · ${formatFileSize(file.size)}`,
        });
      }
  }
  const add = (mention: ObjectMention, description: string) => {
    items.push({
      id: mention.kind + ":" + mention.id,
      label: mention.title,
      description,
      group: mentionLabels[mention.kind],
      mention,
    });
  };
  const matches = (type: Category, ...fields: string[]) =>
    !query || type === query || fields.some((value) => value?.toLowerCase().includes(query));

  if (show("会话")) {
    const seen = new Set<string>();
    for (const row of threads.data?.flat() ?? []) {
      if (row.kind !== "chat" || row.id === threadId || seen.has(row.id)) continue;
      const projectId = projectIdFromWorkspacePath(row.cwd) ?? "";
      const project = projectNames.get(projectId) ?? projectId;
      if (!matches("会话", row.id, row.title, project, projectId)) continue;
      seen.add(row.id);
      add(
        { kind: "thread", id: row.id, title: row.title },
        [project, row.updatedAt.getTime() > 0 && formatCompactTime(row.updatedAt), "#" + row.id.slice(-6)]
          .filter(Boolean)
          .join(" · ")
      );
      if (category === "全部" && !query && seen.size >= 5) break;
    }
    if (threads.error) unavailable.push("会话");
    else if (threads.isValidating) pending.push("会话");
  }
  if (show("项目")) {
    for (const p of projects) {
      if (matches("项目", p.name, p.id, p.description)) {
        add({ kind: "project", id: p.id, title: p.name }, [p.id, p.description].filter(Boolean).join(" · "));
      }
    }
    if (projectsError) unavailable.push("项目");
    else if (projectsLoading) pending.push("项目");
  }
  if (show("数据集")) {
    for (const source of catalog.data?.sources ?? []) {
      if (source.query_mode !== "local_dataset" || !source.enabled) continue;
      if (!matches("数据集", source.title_zh, source.id, source.provider)) continue;
      const reg = source.registration;
      const span =
        reg?.coverage_start && reg.coverage_end ? `${reg.coverage_start} – ${reg.coverage_end}` : "";
      add(
        { kind: "dataset", id: source.id, title: source.title_zh },
        [source.provider, span].filter(Boolean).join(" · ")
      );
    }
    if (catalog.error) unavailable.push("数据集");
    else if (catalog.isLoading) pending.push("数据集");
  }
  const status = pending.length
    ? "正在加载" + pending.join("、") + "…"
    : unavailable.length
    ? unavailable.join("、") + "暂时无法加载"
    : !items.length
    ? query
      ? "没有匹配的引用"
      : "暂无可引用的" + (category === "全部" ? "对象" : category)
    : "";
  return { items, category, categories, setFilter, status, loading: pending.length > 0 };
}

export function useObjectMentions() {
  const [mentions, setMentions] = useState<ObjectMention[]>([]);
  const addMention = useCallback(
    (item: ObjectMention) => {
      if (mentions.some((m) => m.kind === item.kind && m.id === item.id)) return;
      if (mentions.length >= 20) {
        toast.error("一次最多引用 20 个对象。");
        return;
      }
      setMentions([...mentions, item]);
    },
    [mentions]
  );
  return { mentions, setMentions, addMention };
}
