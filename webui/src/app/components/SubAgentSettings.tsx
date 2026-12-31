"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { BookOpen, Bot, ChartBar, Compass, Copy, Flask, Lightbulb, PencilLine, Plus, RotateCcw, Search, ShieldCheck, Trash2 } from "@/components/kubai-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ToggleSwitch } from "@/components/ui/switch";
import { useAvailableModels } from "@/app/hooks/useAvailableModels";
import { mentionsUrl, subagentsUrl } from "@/app/hooks/useProjectExperts";
import { CHATGPT } from "@/lib/chatgpt";
import { REASONING_LEVELS } from "@/lib/reasoningEffort";
import type { ProjectExpert } from "@/lib/composerCommands";
import { cn } from "@/lib/utils";

type Model = { name: string; provider: string };
type Draft = {
  name: string;
  template: string;
  enabled: boolean;
  mention: boolean;
  autoInvite: boolean;
  description: string;
  prompt: string;
  model: Model | null;
  effort: string;
  limit: number | null;
  tools: string[];
  skills: string[];
};
type Assignment = Pick<Draft, "enabled" | "description" | "prompt" | "tools" | "skills">;
type Capability = {
  id: string;
  name: string;
  restricted: boolean;
  availableSkills: string[];
  availableTools: string[];
  tools: string[];
  skills: string[];
  defaultLimit: number | null;
};
type Mode = Capability & Assignment & { effectiveLimit: number | null };
type Agent = Draft & Capability & {
  modes?: Mode[];
  toolCount?: number;
  skillCount?: number;
  builtin: boolean;
  modified: boolean;
  canCopy: boolean;
  summary: string;
  defaultModel: string | null;
  effectiveLimit: number | null;
};
type Catalog = { agents: Agent[]; templates?: Capability[]; revision: string; mentions: ProjectExpert[]; hardLimit: number | null };
type Change = { action: "create" | "update" | "delete" | "reset"; id?: string; changes?: Partial<Draft> & { modes?: Record<string, Partial<Assignment>> } };
type Panel = { kind: "edit" | "delete" | "reset" | "copy" | "disable"; agent: Agent } | { kind: "create"; agent?: undefined };

const icons: Record<string, typeof Bot> = {
  "planner-agent": Compass, "research-agent": BookOpen, "code-agent": Flask,
  "data-analysis-agent": ChartBar, "critic-agent": ShieldCheck, "solar-hypothesis": Lightbulb,
  "excalidraw-agent": PencilLine,
};
const filters = ["全部", "内置", "自建", "可 @", "已停用"] as const;
const field = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring/30";
const label = "grid min-w-0 gap-1.5 text-sm font-medium";
const hint = "text-xs font-normal leading-5 text-muted-foreground";

async function loadCatalog(url: string, body?: Change & { revision: string }): Promise<Catalog> {
  const response = await fetch(url, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(result?.agents) || !Array.isArray(result?.mentions)) {
    throw new Error(result?.error || "无法读取子 Agent 配置，请检查服务连接。");
  }
  return result;
}

function initialDraft(agent?: Agent, copy = false): Draft {
  return {
    name: agent ? (copy ? agent.name.slice(0, 22) + "副本" : agent.name) : "",
    template: agent?.template ?? "",
    enabled: copy || (agent?.enabled ?? true),
    mention: copy || (agent?.mention ?? true),
    autoInvite: agent?.autoInvite ?? true,
    description: agent?.description ?? "",
    prompt: agent?.prompt ?? "",
    model: agent?.model ?? null,
    effort: agent?.effort ?? "",
    limit: agent?.limit ?? null,
    tools: agent?.tools ?? [],
    skills: agent?.skills ?? [],
  };
}

function Capabilities({ title, choices, selected, onChange }: {
  title: string; choices: string[]; selected: string[]; onChange: (names: string[]) => void;
}) {
  if (!choices.length) return null;
  return (
    <details className="rounded-lg border border-border">
      <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">
        {title}<span className="ml-2 text-xs font-normal text-muted-foreground">已选 {selected.length} / {choices.length}</span>
      </summary>
      <div className="grid max-h-48 gap-2 overflow-y-auto border-t border-border p-3">
        {choices.map((key) => (
          <label key={key} className="flex items-start gap-2 break-all font-mono text-xs leading-5">
            <input type="checkbox" className="mt-0.5 shrink-0 accent-[var(--brand)]" checked={selected.includes(key)}
              onChange={(event) => onChange(event.target.checked ? [...selected, key] : selected.filter(item => item !== key))} />
            {key.replace(/^\/skills\//, "")}
          </label>
        ))}
      </div>
    </details>
  );
}

function modelKey(model: Model | null) {
  return model ? JSON.stringify([model.provider, model.name]) : "";
}

function AgentEditor({ catalog, source, copy, busy, error, close, submit }: {
  catalog: Catalog; source?: Agent; copy: boolean; busy: boolean; error: string;
  close: () => void; submit: (change: Change) => void;
}) {
  const editing = copy ? undefined : source;
  const [draft, setDraft] = useState(() => initialDraft(source, copy));
  const update = (patch: Partial<Draft>) => setDraft(previous => ({ ...previous, ...patch }));
  const templates = catalog.templates ?? catalog.agents.filter(item => item.builtin && item.canCopy);
  const [modeId, setModeId] = useState("");
  const [changesByMode, setChangesByMode] = useState<Record<string, Partial<Assignment>>>({});
  const mode = editing?.modes?.find(item => item.id === modeId);
  const assignment = mode ? { ...mode, ...changesByMode[mode.id] } : draft;
  const editAssignment = (patch: Partial<Assignment>) => {
    if (!mode) update(patch);
    else setChangesByMode(prev => ({ ...prev, [mode.id]: { ...prev[mode.id], ...patch } }));
  };
  const base = editing?.builtin ? (mode ?? editing) : templates.find(item => item.id === draft.template);
  const { registry, loading, error: modelError } = useAvailableModels();
  const models = registry.entries.filter(item => item.provider !== CHATGPT);
  const selected = modelKey(draft.model);
  const lockedName = editing?.builtin;
  const maxLimit = Math.min(catalog.hardLimit || 1000, 1000);
  return (
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" onPointerDownOutside={event => event.preventDefault()}>
      <DialogHeader className="shrink-0 gap-1.5 border-b border-border px-5 py-4 pr-10 text-left">
        <DialogTitle>{editing ? "配置子 Agent" : "新建子 Agent"}</DialogTitle>
        <DialogDescription className="break-all text-xs">
          {copy ? "复制当前角色的默认分工，可按需调整能力模板。" : "金乌会根据问题和职责选择专家。关闭自动邀请后，仍可保留手动点名。"}
        </DialogDescription>
      </DialogHeader>
      <form className="flex min-h-0 flex-col overflow-hidden" onSubmit={event => {
        event.preventDefault();
        const { name, template, ...options } = draft;
        const changes = lockedName ? { ...options, modes: changesByMode } : { ...options, name: name.trim(), template };
        submit({ action: editing ? "update" : "create", id: editing?.id, changes });
      }}>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <fieldset disabled={busy} className="m-0 min-w-0 space-y-4 border-0 px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>名称
                <Input required maxLength={24} value={draft.name} disabled={lockedName} placeholder="例如 统计顾问"
                  onChange={event => update({ name: event.target.value })} />
              </label>
              {!lockedName ? (
                <label className={label}>能力模板
                  <select className={field} value={draft.template} onChange={event => {
                    const template = event.target.value;
                    const item = templates.find(a => a.id === template);
                    update({ template, skills: item?.skills ?? [], tools: item?.tools ?? [] });
                  }}>
                    <option value="">空白 · 仅分析与回答</option>
                    {templates.map(item => <option key={item.id} value={item.id}>{item.name} · {item.restricted ? "受限工具" : "可用命令行"}</option>)}
                  </select>
                </label>
              ) : <div className="flex items-center gap-3 text-sm sm:mt-6">
                <ToggleSwitch label="启用子 Agent" checked={draft.enabled} onChange={enabled => update({ enabled })} />
                启用子 Agent
              </div>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {!lockedName && <div className="flex items-center gap-2 text-sm">
                <ToggleSwitch label="启用子 Agent" checked={draft.enabled} onChange={enabled => update({ enabled })} />
                启用子 Agent
              </div>}
              <div className="flex items-center gap-2 text-sm">
                <ToggleSwitch label="允许金乌自动邀请" checked={draft.autoInvite} onChange={autoInvite => update({ autoInvite })} />
                允许金乌自动邀请
              </div>
              <div className="flex items-center gap-2 text-sm">
                <ToggleSwitch label="允许在对话中点名" checked={draft.mention} onChange={mention => update({ mention })} />
                允许在对话中点名
              </div>
              {draft.enabled && draft.mention && draft.name && <span className="break-all text-xs font-medium text-sky-700 dark:text-sky-300">@{draft.name}</span>}
            </div>
            {editing && !draft.enabled && <p className={hint}>停用后，所有会话都无法调用此角色。{editing.id === "critic-agent" && "严谨模式需要独审才能运行。"}</p>}
            {!!editing?.modes?.length && <div className="space-y-2 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">任务分工</h3>
                {mode && <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  启用此分工
                  <ToggleSwitch label={"启用分工" + mode.name} checked={assignment.enabled} onChange={enabled => editAssignment({ enabled })} />
                </div>}
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="任务分工">
                {[{ id: "", name: "默认", enabled: true }, ...editing.modes].map(item => (
                  <button key={item.id} type="button" aria-pressed={item.id === modeId} onClick={() => setModeId(item.id)}
                    className={cn("rounded-lg px-2.5 py-1.5 text-xs font-medium", item.id === modeId ?
                      "bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200" : "bg-muted text-muted-foreground hover:text-foreground")}>
                    {item.name}{!(changesByMode[item.id]?.enabled ?? item.enabled) && " · 已停用"}
                  </button>
                ))}
              </div>
              <p className={hint}>根据任务选择分工。每项分工单独配置提示词、工具和技能。</p>
            </div>}
            <label className={label}>职责描述
              <textarea required maxLength={1000} rows={2} className={field} value={assignment.description}
                placeholder="说明它能完成什么任务，以及何时适合调用" onChange={event => editAssignment({ description: event.target.value })} />
            </label>
            <label className={label}><span className="flex justify-between">系统提示词<span aria-hidden className={hint}>{assignment.prompt.length.toLocaleString()} / 60,000</span></span>
              <textarea required aria-label="系统提示词" maxLength={60000} rows={6} className={cn(field, "min-h-28 font-mono text-[13px] leading-5")} value={assignment.prompt}
                placeholder="写明角色、工作方法、约束和交付要求" onChange={event => editAssignment({ prompt: event.target.value })} />
            </label>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">工具与技能</h3>
              <p className={hint}>{base && !base.restricted ? "可以使用工作区文件和命令行工具。" : "仅可使用获准工具，无法使用通用命令行。"}{!lockedName && "更换模板会重置工具和技能选择。"}{!base && "选择模板可添加专业工具或技能。"}</p>
              <Capabilities title="专业工具" choices={base?.availableTools ?? []} selected={assignment.tools} onChange={tools => editAssignment({ tools })} />
              <Capabilities title="技能" choices={base?.availableSkills ?? []} selected={assignment.skills} onChange={skills => editAssignment({ skills })} />
            </div>
            <div className="space-y-2 border-t border-border pt-4">
              {!!editing?.modes?.length && <h3 className="text-sm font-semibold">所有分工的模型设置</h3>}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
                <label className={cn(label, "col-span-2 sm:col-span-1")}>模型
                  <select className={field} value={selected} onChange={event => {
                    const model = models.find(item => modelKey(item) === event.target.value);
                    update({ model: model ? { provider: model.provider, name: model.name } : null });
                  }}>
                    <option value="">{editing?.defaultModel ? "默认 · " + editing.defaultModel : "跟随会话"}</option>
                    {draft.model && !models.some(item => modelKey(item) === selected) && <option value={selected}>{draft.model.name}（已保存）</option>}
                    {models.map(item => <option key={modelKey(item)} value={modelKey(item)}>{item.name} · {item.accountName || item.provider}</option>)}
                  </select>
                </label>
                <label className={label}>推理强度
                  <select className={field} value={draft.effort} onChange={event => update({ effort: event.target.value })}>
                    <option value="">默认</option>
                    {REASONING_LEVELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </label>
                <label className={label}>调用预算（次）
                  <Input type="number" min={1} max={maxLimit} placeholder={String(mode?.effectiveLimit ?? base?.defaultLimit ?? "默认")} value={draft.limit ?? ""}
                    onChange={event => update({ limit: event.target.value ? Number(event.target.value) : null })} />
                </label>
              </div>
              <p className={hint}>{loading ? "正在读取可用模型…" : modelError ? "暂时无法加载模型列表。" : ""}ChatGPT 订阅会话沿用主模型。预算留空使用默认值。{catalog.hardLimit ? "全局上限为 " + catalog.hardLimit + " 次。" : ""}</p>
            </div>
          </fieldset>
        </div>
        <div className="shrink-0 border-t border-border bg-[var(--canvas-bg)] px-5 py-3">
          {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="flex-row justify-end">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
            <Button type="submit" disabled={busy}>{busy ? "保存中…" : editing ? "保存更改" : "创建"}</Button>
          </DialogFooter>
        </div>
      </form>
    </DialogContent>
  );
}

export function SubAgentSettings() {
  const { mutate: updateCache } = useSWRConfig();
  const [panel, setPanel] = useState<(Panel & { revision: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<typeof filters[number]>("全部");
  const { data, error, mutate } = useSWR(subagentsUrl, loadCatalog, {
    revalidateOnFocus: !panel, revalidateOnReconnect: !panel, shouldRetryOnError: false,
  });
  const agents = data?.agents ?? [];
  const enabled = agents.filter(item => item.enabled);
  const counts = {
    "全部": agents.length, "内置": agents.filter(a => a.builtin).length,
    "自建": agents.filter(a => !a.builtin).length, "可 @": data?.mentions.length ?? 0,
    "已停用": agents.length - enabled.length,
  };
  const needle = query.trim().replace(/^[@＠]/, "").toLowerCase();
  const visible = agents.filter(agent => {
    if (filter === "内置" && !agent.builtin) return false;
    if (filter === "自建" && agent.builtin) return false;
    if (filter === "可 @" && !(agent.enabled && agent.mention)) return false;
    if (filter === "已停用" && agent.enabled) return false;
    return [agent.name, agent.id, agent.summary, agent.description, agent.model?.name, ...(agent.modes ?? []).flatMap(mode => [mode.id, mode.name, mode.description])].some(value => value?.toLowerCase().includes(needle));
  }).sort((a, b) => Number(a.builtin) - Number(b.builtin));

  function show(next: Panel | null) {
    if (busy) return;
    setMessage("");
    setPanel(next && data ? { ...next, revision: data.revision } : null);
  }

  async function save(change: Change) {
    if (!data || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await loadCatalog(subagentsUrl, { revision: panel?.revision ?? data.revision, ...change });
      await mutate(result, false);
      await updateCache(mentionsUrl, result.mentions, false);
      if (change.action === "create") {
        setQuery("");
        setFilter("自建");
      }
      setPanel(null);
      toast.success(({ create: "子 Agent 已创建", update: "配置已保存", delete: "子 Agent 已删除", reset: "已恢复默认配置" })[change.action]);
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "保存失败，请重试。";
      if (panel) setMessage(text);
      else toast.error(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="h-full overflow-y-auto bg-background text-foreground" aria-label="子 Agent">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">子 Agent</h1>
            <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
              {data ? `共 ${agents.length} 个 · ${enabled.length} 个已启用 · ${counts["可 @"]} 个可在对话中 @ · ${enabled.filter(agent => agent.autoInvite !== false).length} 个可自动邀请` : "管理参与会话的子 Agent"}
            </p>
          </div>
          <Button size="sm" disabled={!data || busy} onClick={() => show({ kind: "create" })}><Plus />新建子 Agent</Button>
        </header>
        {!data && !error && <p role="status" className="mt-10 text-center text-sm text-muted-foreground">正在加载子 Agent…</p>}
        {error && <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          暂时无法加载配置，请检查服务连接。<Button variant="outline" size="sm" onClick={() => void mutate()}>重试</Button>
        </div>}
        {data && <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div role="group" aria-label="筛选子 Agent" className="flex flex-wrap items-center gap-1">
              {filters.map(item => (
                <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}
                  className={cn("rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                    filter === item ? "bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                  {item}<span className="ml-1.5 text-xs tabular-nums opacity-75">{counts[item]}</span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" className="h-8 pl-8 text-sm" aria-label="搜索子 Agent" placeholder="搜索名称或职责" value={query} onChange={event => setQuery(event.target.value)} />
            </div>
          </div>
          <ul className="list-none divide-y divide-border !pl-0">
            {visible.map(agent => {
              const Icon = icons[agent.id] ?? Bot;
              const canMention = agent.enabled && agent.mention;
              return (
                <li key={agent.id} className="!mb-0 flex flex-wrap items-center gap-x-3 gap-y-2 py-4" aria-label={agent.name}>
                  <div className={cn("hidden size-10 shrink-0 items-center justify-center rounded-xl sm:flex",
                    !agent.enabled ? "bg-muted text-muted-foreground" : agent.builtin ? "bg-sky-50 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}>
                    <Icon className="size-5" aria-hidden />
                  </div>
                  <div className="min-w-0 basis-full space-y-1 sm:flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button className="break-all text-left text-[15px] font-semibold hover:text-[var(--brand)]" onClick={() => show({ kind: "edit", agent })}>
                        {canMention && <span className="mr-0.5 text-sky-700 dark:text-sky-300">@</span>}{agent.name}
                      </button>
                      {!agent.builtin && <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">自建</span>}
                      {agent.modified && <span className="text-xs text-muted-foreground">已修改</span>}
                      {agent.enabled && agent.autoInvite === false && <span className="text-xs text-muted-foreground">{canMention ? "仅手动邀请" : "已关闭对话邀请"}</span>}
                      {!agent.enabled && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">已停用</span>}
                    </div>
                    <p className="line-clamp-2 [overflow-wrap:anywhere] text-[13px] leading-5">{agent.summary}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {agent.model?.name || agent.defaultModel || "跟随会话"} · {agent.modes?.length ? (agent.modes.filter(mode => mode.enabled).length + 1) + " 项分工" : agent.effectiveLimit ? "预算 " + agent.effectiveLimit + " 次" : "不限次数"} · {agent.toolCount ?? agent.tools.length} 个专业工具 · {agent.skillCount ?? agent.skills.length} 个技能
                    </p>
                  </div>
                  <div className="flex w-full shrink-0 items-center justify-end gap-1 sm:w-auto">
                    {agent.canCopy && <Button variant="ghost" size="icon" className="size-8" aria-label={"复制" + agent.name} title={agent.modes?.length ? "复制默认分工为新子 Agent" : "复制为新子 Agent"} disabled={busy} onClick={() => show({ kind: "copy", agent })}><Copy className="size-3.5" /></Button>}
                    {agent.modified && <Button variant="ghost" size="icon" className="size-8" aria-label={"恢复" + agent.name + "默认配置"} title="恢复默认配置" disabled={busy} onClick={() => show({ kind: "reset", agent })}><RotateCcw className="size-3.5" /></Button>}
                    {!agent.builtin && <Button variant="ghost" size="icon" className="size-8 hover:text-destructive" aria-label={"删除" + agent.name} title="删除" disabled={busy} onClick={() => show({ kind: "delete", agent })}><Trash2 className="size-3.5" /></Button>}
                    <Button size="sm" variant="outline" aria-label={"配置" + agent.name} disabled={busy} onClick={() => show({ kind: "edit", agent })}>配置</Button>
                    <ToggleSwitch className="ml-3" label={"启用" + agent.name} disabled={busy} checked={agent.enabled} onChange={next => {
                      if (!next && agent.builtin) show({ kind: "disable", agent });
                      else void save({ action: "update", id: agent.id, changes: { enabled: next } });
                    }} />
                  </div>
                </li>
              );
            })}
          </ul>
          {!visible.length && <div className="py-16 text-center text-sm text-muted-foreground">
            {query ? "没有匹配的子 Agent" : filter === "自建" ? "还没有自建子 Agent，可以新建或复制已有角色。" : "没有符合条件的子 Agent"}
          </div>}
        </>}
      </div>
      <Dialog open={!!panel} onOpenChange={open => { if (!open) show(null); }}>
        {panel && data && (panel.kind === "edit" || panel.kind === "create" || panel.kind === "copy" ?
          <AgentEditor catalog={data} source={panel.agent} copy={panel.kind === "copy"} busy={busy} error={message} close={() => show(null)} submit={save} /> :
          <DialogContent showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle className="break-all leading-6">{panel.kind === "delete" ? "删除" : panel.kind === "reset" ? "恢复默认配置" : "停用"}「{panel.agent.name}」？</DialogTitle>
              <DialogDescription>
                {panel.kind === "delete" ? "该角色将从所有会话和 @ 列表中移除。配置删除后无法恢复，已有会话记录会保留。" :
                  panel.kind === "reset" ? "将清除对此内置角色的全部修改，并恢复默认的启用和点名设置。" :
                    panel.agent.id === "critic-agent" ? "停用独审后，严谨模式将不可用。你可以随时重新启用。" : "所有会话将无法调用该角色，依赖它的研究流程可能无法完成。你可以随时重新启用。"}
              </DialogDescription>
            </DialogHeader>
            {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => show(null)}>取消</Button>
              <Button variant={panel.kind === "delete" ? "destructive" : "default"} disabled={busy} onClick={() => void save(
                panel.kind === "disable" ? { action: "update", id: panel.agent.id, changes: { enabled: false } } :
                  { action: panel.kind === "reset" ? "reset" : "delete", id: panel.agent.id }
              )}>{busy ? "保存中…" : panel.kind === "reset" ? "恢复默认" : panel.kind === "disable" ? "确认停用" : "确认删除"}</Button>
            </DialogFooter>
          </DialogContent>)}
      </Dialog>
    </main>
  );
}
