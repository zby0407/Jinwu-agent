import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { NextApiRequest, NextApiResponse } from "next";
import { jwConfigDir } from "@/lib/server/jwPaths";
import { backendLoopbackUrl } from "@/lib/server/backendLoopback";

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function localBrowser(req: NextApiRequest) {
  const peer = req.socket.remoteAddress;
  const { host, origin, forwarded } = req.headers;
  if (!peer || !loopback.has(peer) || !host || forwarded) return false;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return false;
  if (origin !== `http://${host}` && origin !== `https://${host}`) return false;
  if (req.headers["sec-fetch-site"] !== "same-origin" || req.headers["x-jw-local"] !== "1") return false;
  const chain = req.headers["x-forwarded-for"];
  return (
    (!chain || (typeof chain === "string" && loopback.has(chain))) &&
    (!req.headers["x-forwarded-host"] || req.headers["x-forwarded-host"] === host)
  );
}

async function localProof() {
  const directory =
    process.env.JW_CODEX_RUNTIME_STATE_DIR?.trim() || join(jwConfigDir(), "codex_runtime");
  const filename = join(directory, "chat-bridge");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(filename, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const proof = await readFile(filename, "utf8");
  if (!/^[a-f0-9]{64}$/.test(proof)) throw new Error("Invalid local bridge");
  return proof;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (!localBrowser(req)) {
    return res.status(403).json({ error: "仅支持在本机金乌中使用 ChatGPT。" });
  }
  const parts = req.query.route;
  if (
    !["POST", "PATCH"].includes(req.method ?? "") ||
    !Array.isArray(parts) ||
    !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))
  ) {
    return res.status(400).end();
  }
  const url = backendLoopbackUrl(`/api/codex/${parts.join("/")}`);
  if (
    !url ||
    (process.env.JW_BACKEND_URL && process.env.JW_BACKEND_URL.replace(/\/+$/, "") !== new URL(url).origin)
  ) {
    return res.status(403).json({ error: "ChatGPT 需要连接本机金乌后端。" });
  }
  try {
    const response = await fetch(url, {
      method: req.method,
      redirect: "error",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-jw-chat-bridge": await localProof() },
      body: JSON.stringify(req.body || {}),
    });
    return res.status(response.status).json(await response.json());
  } catch {
    return res.status(502).json({ error: "本机金乌服务不可用，请稍后重试。" });
  }
}
