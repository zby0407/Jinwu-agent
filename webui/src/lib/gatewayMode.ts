// Helpers for running behind the JW multi-user gateway.
//
// In gateway mode the browser talks to the same origin for everything: page
// routes and webui API routes hit the user's webui server, while agent
// runtime traffic is mounted under /be. Authentication is the gateway's job;
// the webui only needs to (a) resolve the runtime base URL and (b) send the
// browser back to /auth/login when the session expires.

import { useEffect, useState } from "react";

export interface GatewayMe {
  authenticated: boolean;
  email?: string;
  name?: string;
  sub?: string;
  // True when the gateway runs in developer mode: the identity is a local
  // test account and logout is meaningless (there is nothing to sign out of).
  devMode?: boolean;
}


// Signed-in identity for multi-user gateway deployments. Returns null when
// the deployment is not gateway-managed (/auth/me does not exist outside the
// gateway, so the fetch simply fails) — callers use that to decide whether
// user-management UI renders at all. The identity cannot change within a
// session (logout is a full browser redirect), so one fetch at mount is
// sufficient.
export function useGatewayMe(): GatewayMe | null {
  const [me, setMe] = useState<GatewayMe | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchGatewayMe(controller.signal).then((data) => {
      if (!controller.signal.aborted) setMe(data);
    });
    return () => controller.abort();
  }, []);

  return me;
}

export async function fetchGatewayMe(signal?: AbortSignal): Promise<GatewayMe | null> {
  try {
    const response = await fetch("/auth/me", { cache: "no-store", signal });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.authenticated ? data : null;
  } catch {
    return null;
  }
}

let redirectInstalled = false;
let redirectingToLogin = false;

// Wrap window.fetch once: any 401 from the same origin means the gateway
// session expired mid-use. API requests can't follow the login redirect
// themselves, so send the whole browser there.
export function installGatewayAuthRedirect(): void {
  if (redirectInstalled || typeof window === "undefined") return;
  redirectInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    if (response.status === 401) {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      const sameOrigin = url.startsWith("/") || url.startsWith(window.location.origin);
      const isAuthEndpoint = url.includes("/auth/");
      if (sameOrigin && !isAuthEndpoint && !redirectingToLogin) {
        redirectingToLogin = true;
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.href = `/auth/login?next=${next}`;
      }
    }
    return response;
  };
}
