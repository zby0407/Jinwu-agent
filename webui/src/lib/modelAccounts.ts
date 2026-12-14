export const CUSTOM_OPENAI = "custom-openai";

export type ModelAccount = {
  id: string;
  name: string;
  model: string;
  baseUrl: string;
};

export function isScopedModel(id: string) {
  return /^[^/\s]+(?:\/[^/\s]+)+$/.test(id);
}

export function customAccounts(raw: unknown): ModelAccount[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is ModelAccount =>
      a &&
      typeof a.id === "string" &&
      /^custom-openai(-[a-f0-9]{32})?$/.test(a.id) &&
      typeof a.name === "string" &&
      typeof a.model === "string" &&
      typeof a.baseUrl === "string"
  );
}

export function canonicalProvider(provider?: string) {
  if (provider === "custom" || provider === "openai-compatible")
    return CUSTOM_OPENAI;
  return provider === "codex" ? "openai" : provider;
}
