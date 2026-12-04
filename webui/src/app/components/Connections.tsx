"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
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
  Settings,
  Trash2,
  Wrench,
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

function SmallBadge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "brand";
}) {
  const classes = {
    neutral: "border-border bg-muted/40 text-muted-foreground",
    success: "border-emerald-200 bg-emerald-50 text-emerald-700",
    warning: "border-amber-200 bg-amber-50 text-amber-700",
    danger: "border-red-200 bg-red-50 text-red-700",
    brand: "border-sky-200 bg-sky-50 text-sky-700",
  }[tone];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${classes}`}
    >
      {children}
    </span>
  );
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
    <article className="flex min-h-0 flex-col rounded-xl border border-border bg-card p-3 shadow-sm transition-colors hover:border-sky-200">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-[var(--brand)]">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="text-base font-semibold tracking-tight">{entry.label}</h4>
            <SmallBadge tone={entry.maturity === "experimental" ? "warning" : "brand"}>
              {entry.sourceLabel}
            </SmallBadge>
            {installed ? (
              enabled ? (
                <SmallBadge tone="success">已启用</SmallBadge>
              ) : (
                <SmallBadge tone="warning">已停用</SmallBadge>
              )
            ) : (
              <SmallBadge>未连接</SmallBadge>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">
            {entry.description}
          </p>
        </div>
        <a
          href={entry.homepage}
          target="_blank"
          rel="noreferrer"
          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={`打开 ${entry.label} 项目主页`}
        >
          <ExternalLink className="size-4" aria-hidden="true" />
        </a>
      </div>

      {missing && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          本机缺少启动器：{entry.missingCommands.join("、")}。安装后才能添加此连接。
        </div>
      )}

      {installed && testState.status !== "idle" && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs leading-5 ${
            testState.status === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : testState.status === "error"
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-border bg-muted/30 text-muted-foreground"
          }`}
        >
          {testState.status === "running" && (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              正在连接并读取工具列表…
            </span>
          )}
          {testState.status === "success" && (
            <div>
              <div className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="size-4" aria-hidden="true" />
                连接成功，发现 {testState.toolCount} 个工具
              </div>
              {testState.tools.length > 0 && (
                <div className="mt-1 line-clamp-2 break-all">
                  {testState.tools.slice(0, 8).join("、")}
                  {testState.tools.length > 8 ? "…" : ""}
                </div>
              )}
            </div>
          )}
          {testState.status === "error" && (
            <div className="flex items-start gap-1.5">
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{testState.message}</span>
            </div>
          )}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-2.5">
        {!installed ? (
          <Button size="sm" onClick={onConfigure} disabled={busy || missing}>
            <Plug aria-hidden="true" />
            添加连接
          </Button>
        ) : (
          <>
            <div className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground">
              <span>{enabled ? "启用" : "停用"}</span>
              <ToggleSwitch
                checked={enabled}
                disabled={busy}
                onChange={onToggle}
                label={`启用 ${entry.label}`}
              />
            </div>
            <Button size="sm" variant="outline" onClick={onTest} disabled={busy || !enabled}>
              <RefreshCw aria-hidden="true" />
              测试
            </Button>
            <Button size="sm" variant="outline" onClick={onConfigure} disabled={busy}>
              <Settings aria-hidden="true" />
              配置
            </Button>
            <Button size="sm" variant="ghost" onClick={onRemove} disabled={busy}>
              <Trash2 aria-hidden="true" />
              移除
            </Button>
          </>
        )}
      </div>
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
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{server.name}</span>
          <SmallBadge>{server.transport}</SmallBadge>
          {!server.enabled && <SmallBadge tone="warning">已停用</SmallBadge>}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {server.command ? `${server.command} ${server.args.join(" ")}` : server.url}
        </p>
      </div>
      <ToggleSwitch
        checked={server.enabled}
        disabled={busy}
        onChange={onToggle}
        label={`启用 ${server.name}`}
      />
      <Button size="sm" variant="ghost" onClick={onRemove} disabled={busy}>
        <Trash2 aria-hidden="true" />
        移除
      </Button>
    </div>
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

  const grouped = useMemo(() => {
    const groups = new Map<string, { label: string; items: McpCatalogItem[] }>();
    for (const entry of catalog) {
      const group = groups.get(entry.category) ?? {
        label: entry.categoryLabel,
        items: [],
      };
      group.items.push(entry);
      groups.set(entry.category, group);
    }
    return [...groups.entries()].sort(([a], [b]) => {
      const ai = categoryOrder.indexOf(a);
      const bi = categoryOrder.indexOf(b);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
  }, [catalog]);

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
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-7 sm:py-7">
        <section className="rounded-2xl border border-border bg-card p-3 shadow-sm sm:p-4" aria-label="MCP 工具">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-[var(--brand)]">
                <Wrench className="size-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-lg font-semibold tracking-tight">MCP 工具</h3>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{enabledCount}/{installedCount} 已启用</Badge>
              <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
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
            <div className="space-y-5">
              {grouped.map(([category, group]) => (
                <section key={category} aria-label={group.label}>
                  <div className="mb-3 flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-foreground">{group.label}</h4>
                    <span className="text-xs text-muted-foreground">{group.items.length} 个连接</span>
                  </div>
                  <div className="grid gap-4 xl:grid-cols-2">
                    {group.items.map((entry) => (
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
                </section>
              ))}

              {customServers.length > 0 && (
                <section aria-label="自定义 MCP 连接">
                  <div className="mb-3 flex items-center gap-2">
                    <FlaskConical className="size-4 text-muted-foreground" aria-hidden="true" />
                    <h4 className="text-sm font-semibold text-foreground">自定义连接</h4>
                    <span className="text-xs text-muted-foreground">
                      通过 CLI 或手工 mcp.yaml 添加
                    </span>
                  </div>
                  <div className="space-y-2">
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

              <div className="rounded-xl border border-border bg-muted/25 p-3 text-xs leading-5 text-muted-foreground">
                密钥只保存在当前后端用户配置中，界面不回显；写操作会逐次请求批准。OpenAlex、CNKI、万方等需要 OAuth 或机构浏览器会话的连接会在后续阶段加入。
              </div>
            </div>
          )}
        </section>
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
