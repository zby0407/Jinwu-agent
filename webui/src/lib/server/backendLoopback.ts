export function backendLoopbackUrl(path: string): string | null {
  const port = (
    process.env.JW_LANGGRAPH_DEV_PORT ||
    process.env.agent_LANGGRAPH_DEV_PORT ||
    "6174"
  ).trim();
  if (!/^\d{1,5}$/.test(port)) return null;
  return `http://127.0.0.1:${port}${path}`;
}
