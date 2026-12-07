"use client";

import { createContext, useContext, useMemo, useEffect, useState, ReactNode } from "react";
import { Client } from "@langchain/langgraph-sdk";

interface ClientContextValue {
  client: Client;
  runtime: RuntimeStatus;
}

interface RuntimeStatus {
  agentRuntime?: string;
  backendReady: boolean;
  canSend: boolean;
  agent?: { state: string; message?: string; errorType?: string; failureHint?: string };
  maintenance?: boolean;
  elapsedMs: number;
}
const initialRuntime: RuntimeStatus = { backendReady: false, canSend: false, elapsedMs: 0 };

const ClientContext = createContext<ClientContextValue | null>(null);

interface ClientProviderProps {
  children: ReactNode;
  deploymentUrl: string;
  apiKey: string;
}

export function ClientProvider({
  children,
  deploymentUrl,
  apiKey,
}: ClientProviderProps) {
  const [runtime, setRuntime] = useState<RuntimeStatus>(initialRuntime);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    const started = Date.now();
    let lastHealthy: RuntimeStatus | null = null;
    let consecutiveFailures = 0;
    const MAX_TRANSIENT_FAILURES = 3;
    const POLL_TIMEOUT_MS = 10_000;

    setRuntime(initialRuntime);
    const poll = async () => {
      let next: RuntimeStatus | null = null;
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
      try {
        const base = deploymentUrl.replace(/\/+$/, "");
        const headers = { "X-Api-Key": apiKey };
        const response = await fetch(`${base}/api/runtime-status`, {
          headers,
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.ok) {
          next = await response.json();
        } else if (response.status === 404) {
          const legacy = await fetch(`${base}/info`, {
            headers,
            signal: controller.signal,
            cache: "no-store",
          });
          if (legacy.ok) {
            next = {
              ...initialRuntime,
              elapsedMs: Date.now() - started,
              backendReady: true,
              canSend: true,
              agentRuntime: "deepagents",
            };
          }
        }
      } catch {
        /* Local readiness is separate from external model connectivity. */
      } finally {
        clearTimeout(timeout);
      }
      if (cancelled) return;

      if (next) {
        consecutiveFailures = 0;
        if (next.backendReady) lastHealthy = next;
        setRuntime(next);
        timer = setTimeout(poll, next.canSend ? 5000 : 1500);
        return;
      }

      consecutiveFailures += 1;
      // Avoid flashing "backend disconnected" on a single slow poll while a turn is running.
      if (lastHealthy && consecutiveFailures < MAX_TRANSIENT_FAILURES) {
        timer = setTimeout(poll, 2000);
        return;
      }

      lastHealthy = null;
      setRuntime({ ...initialRuntime, elapsedMs: Date.now() - started });
      timer = setTimeout(poll, 1500);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [deploymentUrl, apiKey]);
  const client = useMemo(() => {
    return new Client({
      apiUrl: deploymentUrl,
      defaultHeaders: {
        "Content-Type": "application/json",
        "X-Api-Key": apiKey,
      },
    });
  }, [deploymentUrl, apiKey]);

  const value = useMemo(() => ({ client, runtime }), [client, runtime]);

  return (
    <ClientContext.Provider value={value}>{children}</ClientContext.Provider>
  );
}

export function useRuntimeStatus(): RuntimeStatus {
  return useContext(ClientContext)?.runtime ?? initialRuntime;
}

export function useClient(): Client {
  const context = useContext(ClientContext);

  if (!context) {
    throw new Error("useClient must be used within a ClientProvider");
  }
  return context.client;
}
