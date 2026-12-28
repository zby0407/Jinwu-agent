"use client";

import {
  siGithubcopilot,
  siOpencode,
  siX,
  siAnthropic,
  siDeepseek,
  siGooglegemini,
  siMinimax,
  siMoonshotai,
  siNvidia,
  siOllama,
  siOpenrouter,
  siQwen,
} from "simple-icons";

export interface BrandIcon {
  title: string;
  hex: string;
  path: string;
}

export const OPENAI_ICON: BrandIcon = {
  title: "OpenAI",
  hex: "000000",
  path: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
};

export const SILICONFLOW_ICON: BrandIcon = {
  title: "SiliconFlow",
  hex: "6E29F5",
  path: "M22.959 6.262H12.523c-.577 0-1.043.467-1.043 1.042v3.13c0 .578-.467 1.044-1.043 1.044H1.043C.466 11.478 0 11.945 0 12.52v4.175c0 .577.467 1.042 1.043 1.042h10.436c.577 0 1.042-.467 1.042-1.042v-3.13c0-.578.468-1.044 1.043-1.044h9.393c.577 0 1.043-.467 1.043-1.043V7.304c0-.577-.467-1.042-1.043-1.042z",
};

export const PROVIDER_ICONS: Record<string, BrandIcon> = {
  "grok-sub": siX,
  "opencode-go-sub": siOpencode,
  "kimi-code-sub": siMoonshotai,
  "copilot-sub": siGithubcopilot,
  chatgpt: OPENAI_ICON,
  dashscope: siQwen,
  openai: OPENAI_ICON,
  anthropic: siAnthropic,
  "google-genai": siGooglegemini,
  deepseek: siDeepseek,
  siliconflow: SILICONFLOW_ICON,
  openrouter: siOpenrouter,
  minimax: siMinimax,
  moonshot: siMoonshotai,
  nvidia: siNvidia,
  "custom-openai": OPENAI_ICON,
  "custom-anthropic": siAnthropic,
  ollama: siOllama,
};

/**
 * Resolve the brand logo for a concrete model. The model family wins over the
 * serving provider so that an OpenRouter-hosted `anthropic/claude-…` still
 * shows the Claude logo; falls back to the provider id and finally null.
 */
export function modelBrandIcon(
  model: string,
  provider?: string | null
): BrandIcon | null {
  const lower = model.toLowerCase();
  const family = lower.includes("/") ? lower.split("/", 1)[0] : "";
  const candidates: (keyof typeof PROVIDER_ICONS)[] = [];
  const push = (id: string) => {
    if (id in PROVIDER_ICONS && !candidates.includes(id as never)) {
      candidates.push(id as keyof typeof PROVIDER_ICONS);
    }
  };
  if (family) {
    const familyMap: Record<string, string> = {
      anthropic: "anthropic",
      openai: "openai",
      google: "google-genai",
      "google-genai": "google-genai",
      qwen: "dashscope",
      deepseek: "deepseek",
      moonshotai: "moonshot",
      moonshot: "moonshot",
      kimi: "moonshot",
      minimax: "minimax",
      nvidia: "nvidia",
      meta: "ollama",
      "meta-llama": "ollama",
    };
    if (familyMap[family]) push(familyMap[family]);
  }
  if (/claude/.test(lower)) push("anthropic");
  if (/(^|[^a-z])(gpt|o1|o3|o4)[-.0-9]/.test(lower) || /chatgpt|openai/.test(lower)) push("openai");
  if (/qwen|qwq/.test(lower)) push("dashscope");
  if (/gemini/.test(lower)) push("google-genai");
  if (/deepseek/.test(lower)) push("deepseek");
  if (/kimi|moonshot/.test(lower)) push("moonshot");
  if (/minimax/.test(lower)) push("minimax");
  // Generic "custom-*" gateways (arbitrary OpenAI/Anthropic-compatible endpoints)
  // must not claim a brand they may not serve; skip them as a provider fallback.
  if (provider && !provider.toLowerCase().startsWith("custom-")) push(provider.toLowerCase());
  for (const id of candidates) {
    const icon = PROVIDER_ICONS[id];
    if (icon) return icon;
  }
  return null;
}

/**
 * How dark a brand color may be before it becomes invisible on a dark UI.
 * Colors darker than this luminance render in a light tint in dark mode.
 */
function luminance(hex: string): number {
  const n = parseInt(hex, 16);
  const r = (n >> 16) & 0xff, g = (n >> 8) & 0xff, b = n & 0xff;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function isDarkInvisible(hex: string): boolean {
  return luminance(hex) < 0.16;
}

/**
 * Brand logo with dark-mode adaptation: colorful brands keep their color,
 * black/near-black wordmarks (Anthropic, OpenAI, Moonshot, Ollama) switch to
 * a light slate tone when the UI is dark, since pure black vanishes.
 * Uses the `.jw-brand-darkable` class from globals.css for the dark color.
 */
export function BrandLogoSvg({
  icon,
  className,
}: {
  icon: BrandIcon;
  className?: string;
}) {
  const darkable = isDarkInvisible(icon.hex);
  return (
    <svg
      viewBox="0 0 24 24"
      className={[className, darkable ? "jw-brand-darkable" : null].filter(Boolean).join(" ") || undefined}
      style={{ ["--brand-logo-color" as never]: `#${icon.hex}`, color: `#${icon.hex}` }}
      focusable="false"
      aria-hidden="true"
    >
      <path fill="currentColor" d={icon.path} />
    </svg>
  );
}
