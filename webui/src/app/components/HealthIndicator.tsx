"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeBackendUrl, shouldAutoReconnectToDetected } from "@/lib/backendConnection";

const POLL_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 4_000;

async function probeInfo(base: string, signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)) {
  try {
    const response = await fetch(`${base}/info`, { signal, cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

export function HealthIndicator({ deploymentUrl, onReconnect }: {
  deploymentUrl: string;
  onReconnect: (url: string) => void;
}) {
  const [connected, setConnected] = useState(false);
  const [suggestedUrl, setSuggestedUrl] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const onReconnectRef = useRef(onReconnect);

  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  const check = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const base = normalizeBackendUrl(deploymentUrl);
    const online = Boolean(base) && await probeInfo(base, AbortSignal.any([
      controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ]));
    if (controller.signal.aborted) return;
    setConnected(online);
    setSuggestedUrl(null);
    if (online) return;
    if (base.startsWith(window.location.origin)) return;

    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
      const response = await fetch("/api/jw-config", { signal, cache: "no-store" });
      if (!response.ok) return;
      const detected = normalizeBackendUrl((await response.json()).deploymentUrl ?? "");
      if (!detected || detected === base) return;
      const reachable = await probeInfo(detected, signal);
      if (!controller.signal.aborted && reachable) {
        if (shouldAutoReconnectToDetected(base, detected)) {
          setSuggestedUrl(null);
          onReconnectRef.current(detected);
        } else {
          setSuggestedUrl(detected);
        }
      }
    } catch {
      // An unavailable config endpoint leaves the indicator on the current URL.
    }
  }, [deploymentUrl]);

  useEffect(() => {
    const recheck = () => { if (!document.hidden) void check(); };
    void check();
    const interval = window.setInterval(recheck, POLL_INTERVAL_MS);
    window.addEventListener("focus", recheck);
    window.addEventListener("online", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      requestRef.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", recheck);
      window.removeEventListener("online", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [check]);

  return (
    <button type="button" className="platform-health-indicator" onClick={() => {
      if (suggestedUrl) {
        setSuggestedUrl(null);
        onReconnect(suggestedUrl);
      } else {
        void check();
      }
    }}>
      <span className="platform-health-dot" data-connected={connected} aria-hidden="true" />
      <span className="platform-health-label" aria-live="polite">{connected ? "已连接" : "未连接"}</span>
    </button>
  );
}
