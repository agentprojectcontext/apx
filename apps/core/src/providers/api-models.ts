import type { ProviderConfig } from "../config.ts";
import { parseRef } from "../domain/refs.ts";

export type Endpoint = Pick<ProviderConfig, "base_url" | "transport">;
export type EndpointLookup = () => Endpoint | undefined;

type ApiModel = { limits: { window: number; maxInput?: number }; readsImages?: boolean };
const GPT_LIMITS = { limits: { window: 1_050_000, maxInput: 922_000 } };
const MODELS: ReadonlyMap<string, ApiModel> = new Map<string, ApiModel>([
  ["zen/gpt-5.5", GPT_LIMITS],
  ["zen/gpt-5.6-terra", GPT_LIMITS],
  ["openrouter/openai/gpt-5.5", GPT_LIMITS],
  ["openrouter/openai/gpt-5.6-terra", GPT_LIMITS],
  ["openrouter/mistralai/voxtral-small-24b-2507", { limits: { window: 32_768 } }],
  ["zen/amazon-ergo-1.0", { limits: { window: 1_048_576 }, readsImages: false }],
  ["openrouter/amazon/ergo-1.0", { limits: { window: 1_048_568 }, readsImages: false }],
]);

/** Exact model IDs only on the official Chat Completions routes (see MODEL_CATALOGS.md). */
export function officialApiModel(ref: string, endpoint?: EndpointLookup): ApiModel | undefined {
  const { engine, model } = parseRef(ref);
  const entry = MODELS.get(`${engine}/${model}`);
  if (!entry) return undefined;
  const provider = endpoint?.();
  if (provider?.transport !== "openai-chat") return undefined;
  const base = provider.base_url.replace(/\/$/, "");
  const official =
    engine === "zen"
      ? base === "https://opencode.ai/zen/v1" || base === "https://opencode.ai/inference/openai/v1"
      : base === "https://openrouter.ai/api/v1";
  return official ? entry : undefined;
}
