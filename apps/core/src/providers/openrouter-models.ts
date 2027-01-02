import type { ProviderConfig } from "../config.ts";
import { parseRef } from "../domain/refs.ts";

export type EndpointLookup = () => Pick<ProviderConfig, "base_url" | "transport"> | undefined;

const IMAGE_CHAT_WINDOWS: ReadonlyMap<string, number> = new Map([
  ["moonshotai/kimi-k3.2-flash", 1_048_576],
  ["tencent/hy4.1-flash", 262_144],
  ["subquadratic/subq-savant-1.5", 4_194_304],
]);

/** Exact image-capable chat routes on the official global API (see MODEL_CATALOGS.md). */
export function openRouterImageChatWindow(ref: string, endpoint?: EndpointLookup): number | undefined {
  const { engine, model } = parseRef(ref);
  if (engine !== "openrouter" || !model) return undefined;
  const window = IMAGE_CHAT_WINDOWS.get(model);
  if (window === undefined) return undefined;
  const provider = endpoint?.();
  if (
    provider?.transport === "openai-chat" &&
    provider.base_url.replace(/\/$/, "") === "https://openrouter.ai/api/v1"
  ) {
    return window;
  }
  return undefined;
}
