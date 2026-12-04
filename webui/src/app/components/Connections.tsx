"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  ExternalLink,
  FlaskConical,
  Library,
  Loader2,
  Mail,
  CalendarDays,
  Plug,
  RefreshCw,
  Satellite,
  Search,
  Settings,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleSwitch } from "@/components/ui/switch";
import {
  deleteMcpConnection,
  fetchMcpConnections,
  installMcpConnection,
  testMcpConnection,
  updateMcpConnection,
  type McpCatalogItem,
  type McpServerState,
} from "@/lib/mcpConnections";

type TestState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "success"; toolCount: number; tools: string[] }
  | { status: "error"; message: string };

const categoryOrder = [
  "international-literature",
  "solar-space-physics",
  "library-notes",
  "email",
  "office-collaboration",
];

const COLLAPSED_COUNT = 6;

function categoryIcon(category: string) {
  if (category === "solar-space-physics") return Satellite;
  if (category === "library-notes") return Library;
  if (category === "international-literature") return BookOpen;
  if (category === "email") return Mail;
  if (category === "office-collaboration") return CalendarDays;
  return Database;
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function categoryRank(category: string): number {
  const index = categoryOrder.indexOf(category);
  return index === -1 ? 99 : index;
}

function ConnectionDialog({
  entry,
  open,
  busy,
  onOpenChange,
  onSubmit,
}: {
  entry: McpCatalogItem | null;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: {
    env: Record<string, string>;
    headers: Record<string, string>;
    tools: string[];
    exposeTo: string[];
  }) => void;
}) {
  const [envValues, setEnvValues] = useState<Record<string, string>>({});
  const [headerValues, setHeaderValues] = useState<Record<string, string>>({});
  const [toolsText, setToolsText] = useState("");
  const [exposeText, setExposeText] = useState("main");

  useEffect(() => {
    if (!entry || !open) return;
    setEnvValues({});
    setHeaderValues({});
    setToolsText(entry.server?.tools.join(", ") ?? "");
    setExposeText(entry.server?.exposeTo.join(", ") ?? "main");
  }, [entry, open]);

  if (!entry) return null;
  const installed = entry.installed;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {installed ? `配置 ${entry.label}` : `连接 ${entry.label}`}
          </DialogTitle>
          <DialogDescription>{entry.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
            {entry.url ? (
              <div>
                远程服务：<code>{entry.url}</code>
              </div>
            ) : (
              <div>
                启动方式：<code>{entry.command} {entry.args.join(" ")}</code>
              </div>
            )}
            {entry.installNote && <div className="mt-1">{entry.installNote}</div>}
            <div className="mt-1">
              密钥只写入当前后端用户的 MCP 配置；界面不会回显已保存值。
            </div>
          </div>

          {(entry.headerFields ?? []).map((field) => {
            const configured = entry.server?.headers.some(
              (item) => item.name === field.name && item.configured
            );
            return (
              <div key={field.name} className="space-y-1.5">
                <Label htmlFor={`mcp-header-${field.name}`}>
                  {field.label}
                  {field.required && <span className="text-red-600"> *</span>}
                  {configured && (
                    <span className="ml-2 text-xs font-normal text-emerald-700">
                      已保存
                    </span>
                  )}
                </Label>
                <Input
                  id={`mcp-header-${field.name}`}
                  type={field.secret ? "password" : "text"}
                  autoComplete="off"
                  value={headerValues[field.name] ?? ""}
                  placeholder={
                    configured
                      ? "留空则保留已保存值"
                      : field.name
                  }
                  onChange={(event) =>
                    setHeaderValues((current) => ({
                      ...current,
                      [field.name]: event.target.value,
                    }))
                  }
                />
                {field.description && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    {field.description}
                  </p>
                )}
              </div>
            );
          })}

          {entry.envFields.length > 0 ? (
            <div className="space-y-3">
              {entry.envFields.map((field) => {
                const configured = entry.server?.env.some(
                  (item) => item.name === field.name && item.configured
                );
                return (
                  <div key={field.name} className="space-y-1.5">
                    <Label htmlFor={`mcp-env-${field.name}`}>
                      {field.label}
                      {field.required && <span className="text-red-600"> *</span>}
                      {configured && (
                        <span className="ml-2 text-xs font-normal text-emerald-700">
                          已保存
                        </span>
                      )}
                    </Label>
                    <Input
                      id={`mcp-env-${field.name}`}
                      type={field.secret ? "password" : "text"}
                      autoComplete="off"
                      value={envValues[field.name] ?? ""}
                      placeholder={
                        configured
                          ? "留空则保留已保存值"
                          : field.default
                            ? `默认：${field.default}`
                            : field.name
                      }
                      onChange={(event) =>
                        setEnvValues((current) => ({
                          ...current,
                          [field.name]: event.target.value,
                        }))
                      }
                    />
                    {field.description && (
                      <p className="text-xs leading-5 text-muted-foreground">
                        {field.description}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (entry.headerFields ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">此连接不需要账号或密钥。</p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mcp-expose-to">暴露给代理</Label>
              <Input
                id="mcp-expose-to"
                value={exposeText}
                onChange={(event) => setExposeText(event.target.value)}
                placeholder="main"
              />
              <p className="text-xs text-muted-foreground">逗号分隔；默认 main。</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mcp-tools">工具白名单</Label>
              <Input
                id="mcp-tools"
                value={toolsText}
                onChange={(event) => setToolsText(event.target.value)}
                placeholder="留空暴露全部工具"
              />
              <p className="text-xs text-muted-foreground">
                逗号分隔的精确工具名；留空不限制。
              </p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            取消
          </Button>
          <Button
            onClick={() =>
              onSubmit({
                env: envValues,
                headers: headerValues,
                tools: splitCsv(toolsText),
                exposeTo: splitCsv(exposeText).length
                  ? splitCsv(exposeText)
                  : ["main"],
              })
            }
            disabled={busy}
          >
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {installed ? "保存配置" : "添加连接"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IconBadge({ tone }: { tone: "enabled" | "warning" }) {
  return (
    <span
      className={`absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full text-white ring-2 ring-card ${
        tone === "enabled" ? "bg-emerald-500" : "bg-amber-500"
      }`}
    >
      {tone === "enabled" ? (
        <Check className="size-2.5" strokeWidth={3.5} aria-hidden="true" />
      ) : (
        <AlertTriangle className="size-2.5" strokeWidth={2.5} aria-hidden="true" />
      )}
    </span>
  );
}

function CatalogCard({
  entry,
  busy,
  testState,
  onConfigure,
  onToggle,
  onTest,
  onRemove,
}: {
  entry: McpCatalogItem;
  busy: boolean;
  testState: TestState;
  onConfigure: () => void;
  onToggle: (enabled: boolean) => void;
  onTest: () => void;
  onRemove: () => void;
}) {
  const Icon = categoryIcon(entry.category);
  const installed = entry.installed && entry.server;
  const enabled = entry.server?.enabled ?? false;
  const missing = entry.missingCommands.length > 0;
  return (
    <article className="min-w-0 rounded-xl border border-border bg-card shadow-sm transition-colors hover:border-sky-300">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-[var(--brand)]">
          <Icon className="size-5" aria-hidden="true" />
          {enabled && <IconBadge tone="enabled" />}
          {!enabled && missing && <IconBadge tone="warning" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h4 className="truncate text-sm font-semibold tracking-tight">{entry.label}</h4>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {entry.sourceLabel}
              {entry.maturity === "experimental" ? " · 实验" : ""}
            </span>
            {installed && !enabled && (
              <span className="shrink-0 text-[11px] font-medium text-amber-700">已停用</span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground" title={entry.description}>
            {entry.description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <a
            href={entry.homepage}
            target="_blank"
            rel="noreferrer"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label={`打开 ${entry.label} 项目主页`}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
          {!installed ? (
            <Button size="sm" className="h-7 px-2.5 text-xs" onClick={onConfigure} disabled={busy || missing}>
              <Plug aria-hidden="true" />
              连接
            </Button>
          ) : (
            <>
              <ToggleSwitch
                checked={enabled}
                disabled={busy}
                onChange={onToggle}
                label={`启用 ${entry.label}`}
              />
              <Button
                size="sm"
                variant="ghost"
                className="size-7 px-0"
                onClick={onTest}
                disabled={busy || !enabled}
                aria-label={`测试 ${entry.label}`}
                title="测试连接"
              >
                <RefreshCw aria-hidden="true" className={testState.status === "running" ? "animate-spin" : ""} />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="size-7 px-0"
                onClick={onConfigure}
                disabled={busy}
                aria-label={`配置 ${entry.label}`}
                title="配置"
              >
                <Settings aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="size-7 px-0 text-muted-foreground hover:text-red-600"
                onClick={onRemove}
                disabled={busy}
                aria-label={`移除 ${entry.label}`}
                title="移除"
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      </div>

      {missing && (
        <div className="flex items-center gap-1.5 border-t border-border px-3 py-1.5 text-[11px] leading-4 text-amber-700">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          缺少启动器：{entry.missingCommands.join("、")}，安装后才能连接。
        </div>
      )}

      {installed && testState.status !== "idle" && (
        <div
          className={`border-t px-3 py-1.5 text-[11px] leading-4 ${
            testState.status === "success"
              ? "border-emerald-200 bg-emerald-50/60 text-emerald-800"
              : testState.status === "error"
                ? "border-red-200 bg-red-50/60 text-red-800"
                : "border-border text-muted-foreground"
          }`}
        >
          {testState.status === "running" && (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              正在连接并读取工具列表…
            </span>
          )}
          {testState.status === "success" && (
            <div className="flex items-start gap-1.5">
              <CheckCircle2 className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <span className="min-w-0">
                连接成功，发现 {testState.toolCount} 个工具
                {testState.tools.length > 0 && (
                  <span className="break-all">
                    ：{testState.tools.slice(0, 6).join("、")}
                    {testState.tools.length > 6 ? "…" : ""}
                  </span>
                )}
              </span>
            </div>
          )}
          {testState.status === "error" && (
            <div className="flex items-start gap-1.5">
              <XCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-all">{testState.message}</span>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function CustomServerRow({
  server,
  busy,
  onToggle,
  onRemove,
}: {
  server: McpServerState;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onRemove: () => void;
}) {
  return (
    <article className="min-w-0 rounded-xl border border-border bg-card shadow-sm transition-colors hover:border-sky-300">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-[var(--brand)]">
          <FlaskConical className="size-5" aria-hidden="true" />
          {server.enabled && <IconBadge tone="enabled" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h4 className="truncate text-sm font-semibold tracking-tight">{server.name}</h4>
            <span className="shrink-0 text-[11px] text-muted-foreground">{server.transport}</span>
            {!server.enabled && (
              <span className="shrink-0 text-[11px] font-medium text-amber-700">已停用</span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground">
            {server.command ? `${server.command} ${server.args.join(" ")}` : server.url}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ToggleSwitch
            checked={server.enabled}
            disabled={busy}
            onChange={onToggle}
            label={`启用 ${server.name}`}
          />
          <Button
            size="sm"
            variant="ghost"
            className="size-7 px-0 text-muted-foreground hover:text-red-600"
            onClick={onRemove}
            disabled={busy}
            aria-label={`移除 ${server.name}`}
            title="移除"
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
    </article>
  );
}

export function Connections() {
  const [catalog, setCatalog] = useState<McpCatalogItem[]>([]);
  const [customServers, setCustomServers] = useState<McpServerState[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [dialogEntry, setDialogEntry] = useState<McpCatalogItem | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [testStates, setTestStates] = useState<Record<string, TestState>>({});
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await fetchMcpConnections();
      setCatalog(payload.catalog);
      setCustomServers(payload.customServers);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "无法读取 MCP 连接目录。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const entry of catalog) {
      if (!seen.has(entry.category)) seen.set(entry.category, entry.categoryLabel);
    }
    return [...seen.entries()]
      .sort(([a], [b]) => categoryRank(a) - categoryRank(b))
      .map(([id, label]) => ({ id, label }));
  }, [catalog]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return catalog.filter((entry) => {
      if (categoryFilter !== "all" && entry.category !== categoryFilter) return false;
      if (!needle) return true;
      return (
        entry.label.toLowerCase().includes(needle) ||
        entry.description.toLowerCase().includes(needle)
      );
    });
  }, [catalog, query, categoryFilter]);

  const connectedEntries = useMemo(
    () =>
      filtered
        .filter((entry) => entry.installed)
        .sort((a, b) => categoryRank(a.category) - categoryRank(b.category)),
    [filtered]
  );

  const directoryEntries = useMemo(
    () =>
      filtered
        .filter((entry) => !entry.installed)
        .sort((a, b) => {
          const rankDiff = categoryRank(a.category) - categoryRank(b.category);
          if (rankDiff !== 0) return rankDiff;
          const maturityDiff = (a.maturity === "experimental" ? 1 : 0) - (b.maturity === "experimental" ? 1 : 0);
          if (maturityDiff !== 0) return maturityDiff;
          return a.label.localeCompare(b.label);
        }),
    [filtered]
  );

  const filtering = query.trim().length > 0 || categoryFilter !== "all";
  const visibleDirectory =
    filtering || expanded ? directoryEntries : directoryEntries.slice(0, COLLAPSED_COUNT);

  const installedCount = catalog.filter((entry) => entry.installed).length + customServers.length;
  const enabledCount =
    catalog.filter((entry) => entry.installed && entry.server?.enabled).length +
    customServers.filter((server) => server.enabled).length;

  const openDialog = useCallback((entry: McpCatalogItem) => {
    setDialogEntry(entry);
    setDialogOpen(true);
  }, []);

  const notifyRestart = useCallback((result: { restarted: boolean; restartRequired: boolean }) => {
    if (result.restarted) {
      toast.info("已重启后端 Agent runtime，新 MCP 连接将在后续对话中生效。");
    } else if (result.restartRequired) {
      toast.info("配置已保存。当前有会话正在运行，稍后会话空闲并重启 runtime 后生效。");
    }
  }, []);

  const submitDialog = useCallback(
    async (input: { env: Record<string, string>; headers: Record<string, string>; tools: string[]; exposeTo: string[] }) => {
      if (!dialogEntry) return;
      setBusyName(dialogEntry.id);
      try {
        const result = dialogEntry.installed
          ? await updateMcpConnection(dialogEntry.id, input)
          : await installMcpConnection({ catalogId: dialogEntry.id, ...input });
        notifyRestart(result);
        toast.success(dialogEntry.installed ? "MCP 配置已保存。" : "MCP 连接已添加。");
        setDialogOpen(false);
        await load();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "保存 MCP 连接失败。");
      } finally {
        setBusyName(null);
      }
    },
    [dialogEntry, load, notifyRestart]
  );

  const toggle = useCallback(
    async (name: string, enabled: boolean) => {
      setBusyName(name);
      try {
        const result = await updateMcpConnection(name, { enabled });
        notifyRestart(result);
        await load();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "切换 MCP 连接失败。");
      } finally {
        setBusyName(null);
      }
    },
    [load, notifyRestart]
  );

  const remove = useCallback(
    async (name: string, label: string) => {
      if (!window.confirm(`确定移除 ${label} 连接吗？保存在本机的连接配置会被删除。`)) return;
      setBusyName(name);
      try {
        const result = await deleteMcpConnection(name);
        notifyRestart(result);
        toast.success("MCP 连接已移除。");
        setTestStates((current) => {
          const next = { ...current };
          delete next[name];
          return next;
        });
        await load();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "移除 MCP 连接失败。");
      } finally {
        setBusyName(null);
      }
    },
    [load, notifyRestart]
  );

  const test = useCallback(async (name: string) => {
    setTestStates((current) => ({ ...current, [name]: { status: "running" } }));
    try {
      const result = await testMcpConnection(name);
      setTestStates((current) => ({
        ...current,
        [name]: { status: "success", toolCount: result.toolCount, tools: result.tools },
      }));
    } catch (error) {
      setTestStates((current) => ({
        ...current,
        [name]: {
          status: "error",
          message: error instanceof Error ? error.message : "连接测试失败。",
        },
      }));
    }
  }, []);

  return (
    <main className="h-full min-h-0 overflow-y-auto bg-background text-foreground" aria-label="连接">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-7 sm:py-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-xl font-semibold tracking-tight">MCP 工具</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              连接外部工具与数据源，扩展金乌的科研能力
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索连接"
                aria-label="搜索连接"
                className="h-8 w-44 pl-8 text-xs"
              />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="h-8 w-36 text-xs" aria-label="按分类筛选">
                <SelectValue placeholder="全部分类" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部分类</SelectItem>
                {categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Badge variant="secondary">{enabledCount}/{installedCount} 已启用</Badge>
            <Button size="sm" variant="outline" className="h-8" onClick={() => void load()} disabled={loading}>
              <RefreshCw aria-hidden="true" className={loading ? "animate-spin" : ""} />
              刷新
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            正在读取 MCP 连接目录…
          </div>
        ) : loadError ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>
              <div className="font-medium">无法读取 MCP 连接目录</div>
              <div className="mt-1">{loadError}</div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {(connectedEntries.length > 0 || customServers.length > 0) && (
              <section aria-label="已连接">
                <div className="mb-2.5 flex items-center gap-2">
                  <h4 className="text-sm font-semibold text-foreground">已连接</h4>
                  <span className="text-xs text-muted-foreground">
                    {connectedEntries.length + customServers.length} 个
                  </span>
                </div>
                <div className="grid gap-3 xl:grid-cols-2">
                  {connectedEntries.map((entry) => (
                    <CatalogCard
                      key={entry.id}
                      entry={entry}
                      busy={busyName === entry.id}
                      testState={testStates[entry.id] ?? { status: "idle" }}
                      onConfigure={() => openDialog(entry)}
                      onToggle={(enabled) => void toggle(entry.id, enabled)}
                      onTest={() => void test(entry.id)}
                      onRemove={() => void remove(entry.id, entry.label)}
                    />
                  ))}
                  {customServers.map((server) => (
                    <CustomServerRow
                      key={server.name}
                      server={server}
                      busy={busyName === server.name}
                      onToggle={(enabled) => void toggle(server.name, enabled)}
                      onRemove={() => void remove(server.name, server.name)}
                    />
                  ))}
                </div>
              </section>
            )}

            <section aria-label="连接目录">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-semibold text-foreground">
                    {filtering ? "匹配结果" : "连接目录"}
                  </h4>
                  <span className="text-xs text-muted-foreground">{directoryEntries.length} 个</span>
                </div>
                {!filtering && directoryEntries.length > COLLAPSED_COUNT && (
                  <button
                    type="button"
                    onClick={() => setExpanded((current) => !current)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] transition-colors hover:opacity-80"
                  >
                    {expanded ? "收起" : "查看全部"}
                    <ArrowRight className={`size-3 transition-transform ${expanded ? "-rotate-90" : ""}`} aria-hidden="true" />
                  </button>
                )}
              </div>
              {visibleDirectory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                  {filtering ? "没有匹配的连接，换个关键词或分类试试。" : "目录中的连接都已添加。"}
                </div>
              ) : (
                <div className="grid gap-3 xl:grid-cols-2">
                  {visibleDirectory.map((entry) => (
                    <CatalogCard
                      key={entry.id}
                      entry={entry}
                      busy={busyName === entry.id}
                      testState={testStates[entry.id] ?? { status: "idle" }}
                      onConfigure={() => openDialog(entry)}
                      onToggle={(enabled) => void toggle(entry.id, enabled)}
                      onTest={() => void test(entry.id)}
                      onRemove={() => void remove(entry.id, entry.label)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        <div className="mt-6 text-[11px] leading-5 text-muted-foreground">
          密钥只保存在当前后端用户配置中，界面不回显；写操作会逐次请求批准。观测数据请前往数据中心，文献订阅已归入知识库。OpenAlex、CNKI、万方等需要 OAuth 或机构浏览器会话的连接会在后续阶段加入。
        </div>
      </div>
      <ConnectionDialog
        entry={dialogEntry}
        open={dialogOpen}
        busy={busyName === dialogEntry?.id}
        onOpenChange={setDialogOpen}
        onSubmit={(input) => void submitDialog(input)}
      />
    </main>
  );
}
