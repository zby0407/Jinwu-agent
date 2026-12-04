import { getConfig } from "@/lib/config";

export interface McpEnvField {
  name: string;
  label: string;
  description?: string;
  secret: boolean;
  required: boolean;
  default?: string;
}

export interface McpHeaderField {
  name: string;
  label: string;
  description?: string;
  secret: boolean;
  required: boolean;
  valueTemplate?: string;
}

export interface McpServerEnvState {
  name: string;
  label?: string;
  secret: boolean;
  required?: boolean;
  configured: boolean;
}

export interface McpServerState {
  name: string;
  catalogId?: string;
  transport: string;
  command?: string | null;
  args: string[];
  url?: string | null;
  enabled: boolean;
  tools: string[];
  exposeTo: string[];
  env: McpServerEnvState[];
  headers: Array<{ name: string; secret: boolean; configured: boolean }>;
}

export interface McpCatalogItem {
  id: string;
  label: string;
  description: string;
  category: string;
  categoryLabel: string;
  source: string;
  sourceLabel: string;
  maturity: "recommended" | "experimental" | string;
  transport: string;
  command?: string;
  args: string[];
  requiredCommands: string[];
  missingCommands: string[];
  envFields: McpEnvField[];
  headerFields: McpHeaderField[];
  url?: string;
  permissions: string[];
  capabilities: string[];
  homepage: string;
  installNote?: string;
  installed: boolean;
  server: McpServerState | null;
}

export interface McpConnectionsPayload {
  status: string;
  catalog: McpCatalogItem[];
  customServers: McpServerState[];
}

export interface McpMutationResult {
  status: string;
  server?: McpServerState;
  removed?: string;
  restarted: boolean;
  restartRequired: boolean;
}

export interface McpTestResult {
  status: string;
  server: string;
  toolCount: number;
  tools: string[];
}

function backendBase(): string {
  const cfg = getConfig();
  if (!cfg?.deploymentUrl) throw new Error("尚未配置后端地址。");
  return cfg.deploymentUrl.replace(/\/$/, "");
}

function backendHeaders(): Record<string, string> {
  const cfg = getConfig();
  const headers: Record<string, string> = {};
  const apiKey =
    cfg?.langsmithApiKey || process.env.NEXT_PUBLIC_LANGSMITH_API_KEY || "";
  if (apiKey) headers["X-Api-Key"] = apiKey;
  return headers;
}

async function parseResponse<T>(response: Response): Promise<T> {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    // Keep the HTTP-status fallback below.
  }
  if (!response.ok) {
    const message =
      typeof payload.error === "string"
        ? payload.error
        : `请求失败（HTTP ${response.status}）。`;
    throw new Error(message);
  }
  return payload as T;
}

async function request<T>(
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
  body?: unknown,
  timeoutMs = 20_000
): Promise<T> {
  const response = await fetch(`${backendBase()}${path}`, {
    method,
    headers: {
      ...backendHeaders(),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  return parseResponse<T>(response);
}

export function fetchMcpConnections(): Promise<McpConnectionsPayload> {
  return request<McpConnectionsPayload>("/api/mcp/connections");
}

export function installMcpConnection(input: {
  catalogId: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  tools?: string[];
  exposeTo?: string[];
}): Promise<McpMutationResult> {
  return request<McpMutationResult>("/api/mcp/connections", "POST", input, 90_000);
}

export function updateMcpConnection(
  name: string,
  input: {
    enabled?: boolean;
    env?: Record<string, string>;
    headers?: Record<string, string>;
    tools?: string[];
    exposeTo?: string[];
  }
): Promise<McpMutationResult> {
  return request<McpMutationResult>(
    `/api/mcp/connections/${encodeURIComponent(name)}`,
    "PUT",
    input,
    90_000
  );
}

export function deleteMcpConnection(name: string): Promise<McpMutationResult> {
  return request<McpMutationResult>(
    `/api/mcp/connections/${encodeURIComponent(name)}`,
    "DELETE",
    undefined,
    90_000
  );
}

export function testMcpConnection(name: string): Promise<McpTestResult> {
  return request<McpTestResult>(
    `/api/mcp/connections/${encodeURIComponent(name)}/test`,
    "POST",
    {},
    60_000
  );
}
