"use client";

import useSWR from "swr";
import type { ProjectExpert } from "@/lib/composerCommands";

export const subagentsUrl = "/be/api/codex/subagents";
export const mentionsUrl = subagentsUrl + "/mentions";

export function useProjectExperts(enabled = true) {
  const { data } = useSWR(enabled ? mentionsUrl : null, async (url) => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("无法加载课题专家");
    const { mentions } = await response.json();
    return Array.isArray(mentions) ? (mentions as ProjectExpert[]) : undefined;
  }, { shouldRetryOnError: false });
  return data;
}
