// `/model` command for the chat composer.
//
// The actual model switching is handled server-side by the backend's
// `jw/middleware/configurable_model.py` middleware, which reads
// `model` / `model_provider` from each run's `RunnableConfig.configurable`.
// The WebUI only exposes models supplied by model management; there is no
// static registry or curated fallback list in the conversation surface.

/** Thread metadata key carrying the per-thread model override. Mirrors the
 *  `idea_spark_*` keys we already write — the langgraph thread record is the
 *  authoritative store, so the choice survives reload, thread switch, and
 *  cross-device opens of the same thread. */
export const MODEL_OVERRIDE_METADATA_KEY = "model_override";

export interface ModelOverride {
  /** Provider-native model ID exposed by model management. */
  model: string;
  /** Provider routing key saved in model management. */
  model_provider?: string;
}

export type ModelCommand =
  | { kind: "show" }
  | { kind: "reset" }
  | { kind: "set"; model: string; provider?: string };

/**
 * Parse a chat-composer input as a `/model` command.
 *
 * Recognised forms:
 *   - `/model`              → kind: "show" (open the picker)
 *   - `/model reset`        → kind: "reset" (clear thread override)
 *   - `/model <name>`       → kind: "set", model=<name>
 *   - `/model <name> <prov>`→ kind: "set", model=<name>, provider=<prov>
 *
 * Returns `null` for anything else, including a string that starts with
 * `/model` but has more than 2 args — we'd rather let the agent see a
 * misformatted command than guess. Trailing whitespace is tolerated.
 */
export function parseModelCommand(input: string): ModelCommand | null {
  const trimmed = input.trim();
  if (trimmed !== "/model" && !trimmed.startsWith("/model ")) return null;
  const rest = trimmed.slice("/model".length).trim();
  if (!rest) return { kind: "show" };
  const parts = rest.split(/\s+/);
  if (parts[0].toLowerCase() === "reset" && parts.length === 1) {
    return { kind: "reset" };
  }
  if (parts.length > 2) return null;
  return { kind: "set", model: parts[0], provider: parts[1] };
}
