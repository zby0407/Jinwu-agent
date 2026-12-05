export function normalizeBackendUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function isLoopbackBackendUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const hostname = url.hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function shouldAutoReconnectToDetected(currentUrl: string, detectedUrl: string): boolean {
  const current = normalizeBackendUrl(currentUrl);
  const detected = normalizeBackendUrl(detectedUrl);
  if (!detected || current === detected) return false;
  if (!isLoopbackBackendUrl(detected)) return false;
  if (!current) return true;
  return isLoopbackBackendUrl(current);
}
