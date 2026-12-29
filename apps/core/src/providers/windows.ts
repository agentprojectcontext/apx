import type { ProviderConfig } from "../config.ts";
import { parseRef } from "../domain/refs.ts";

type Endpoint = Pick<ProviderConfig, "base_url" | "transport">;
type EndpointLookup = () => Endpoint | undefined;
type ContextLimits = { window: number | undefined; maxInput?: number };
export type WindowLookup = (model: string) => number | undefined;

function officialApiLimits(ref: string, endpoint?: EndpointLookup): ContextLimits | undefined {
  const { engine, model } = parseRef(ref);
  if (engine !== "openrouter" && engine !== "zen") return undefined;
  const prefix = engine === "openrouter" ? "openai/" : "";
  const voxtral = engine === "openrouter" && model === "mistralai/voxtral-small-24b-2507";
  if (!voxtral && model !== `${prefix}gpt-5.5` && model !== `${prefix}gpt-5.6-terra`) return undefined;
  const provider = endpoint?.();
  if (provider?.transport !== "openai-chat") return undefined;
  const base = provider.base_url.replace(/\/$/, "");
  const official =
    engine === "zen"
      ? base === "https://opencode.ai/zen/v1" || base === "https://opencode.ai/inference/openai/v1"
      : base === "https://openrouter.ai/api/v1";
  if (!official) return undefined;
  return voxtral ? { window: 32_768 } : { window: 1_050_000, maxInput: 922_000 };
}

function officialGemini(provider: Endpoint | undefined): boolean {
  if (provider?.transport !== "openai-chat") return false;
  const url = URL.parse(provider.base_url);
  return (
    url?.origin === "https://generativelanguage.googleapis.com" &&
    /^\/v1beta\/openai\/?$/.test(url.pathname) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
}

// How many tokens a model reads at most, for the composer's "38k / 200k". Unknown models get no figure.
const WINDOWS: ReadonlyArray<[RegExp, number]> = [
  [/claude-(opus|sonnet|haiku|fable|mythos)-5/, 1_000_000],
  [/^claude-(?:opus-4-[678]|sonnet-4-6)(?:[-#]|$)/, 1_000_000],
  [/claude/, 200_000],
  [/gemini-([1-9]|flash|pro)/, 1_048_576],
  [/^gpt-(?:6-(?:astra|sol|luna)|6\.1-(?:sol|terra)|6\.2-(?:astra|sol)|5\.6-sol)(?:[-#]|$)/, 1_050_000],
  [/gpt-5/, 400_000],
  [/^gemma-?4[-:](?:26b|31b|12b)(?:[-:#]|$)/, 262_144],
  [/^gemma-?4[-:]e[24]b(?:[-:#]|$)/, 131_072],
  [/^gpt-oss[-:](?:120b|20b)(?:[-:#]|$)/, 131_072],
  [/gpt-4\.1/, 1_047_576],
  [/gpt-4o|o[134](-|$)/, 128_000],
  [/^qwen3\.8-27b(?:#|$)/, 131_072],
  [/llama|qwen|mistral|deepseek/, 128_000],
];

/** The total window and, where documented separately, the prompt ceiling for this API route. */
export function contextLimits(model: string, endpoint?: EndpointLookup): ContextLimits {
  return officialApiLimits(model, endpoint) ?? { window: fallbackWindow(model, endpoint) };
}

export function contextWindow(model: string, endpoint?: EndpointLookup): number | undefined {
  return contextLimits(model, endpoint).window;
}

function fallbackWindow(model: string, endpoint?: EndpointLookup): number | undefined {
  // Cerebras tiers differ; an unknown account gets the Free Trial floor (see MODEL_CATALOGS.md).
  if (/^cerebras\/(?:qwen-3\.8-27b|inkling-2-small)(?:#|$)/i.test(model)) return 65_536;
  if (/^groq\/allam-2-7b(?:#|$)/i.test(model)) return 4_096;
  if (/^gemini\/gemini-helium(?:#|$)/i.test(model) && officialGemini(endpoint?.())) return 1_048_576;
  if (/^openai\/gpt-5\.6-(?:luna|terra)(?:#|$)/i.test(model)) return 1_050_000;
  if (/^(?:openai\/gpt-6\.3-astra|openrouter\/openai\/gpt-6\.3-astra(?::batch)?)(?:#|$)/i.test(model)) return 1_050_000;
  if (/^codex\/gpt-6\.[23]-astra(?:#|$)/i.test(model)) return 272_000;
  const name = (model.split("/").at(-1) ?? model).toLowerCase();
  const window = WINDOWS.find(([re]) => re.test(name))?.[1];
  // Subscription defaults differ from the API; measured usage windows take precedence at callers.
  if (window === 1_050_000 && /^gpt-6[.-]/.test(name) && /^(codex|chatgpt)\//i.test(model)) return 500_000;
  return window;
}
