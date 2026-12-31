function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonText(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function mcpResultPayload(artifact: Record<string, unknown>): unknown {
  const result = isObject(artifact.result) ? artifact.result : {};
  const structured = isObject(result.structuredContent) ? result.structuredContent : null;
  if (structured && typeof structured.result === "string" && structured.result.trim()) {
    const parsed = parseJsonText(structured.result);
    return parsed === undefined ? structured.result : parsed;
  }
  const content = result.content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (!isObject(part) || typeof part.text !== "string" || !part.text.trim()) continue;
      const parsed = parseJsonText(part.text);
      return parsed === undefined ? part.text : parsed;
    }
  }
  return undefined;
}
