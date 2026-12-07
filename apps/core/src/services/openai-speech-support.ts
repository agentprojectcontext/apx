import type { ServiceSettings } from "@apx/protocol";

const SHUTDOWN = Date.parse("2027-01-06T00:00:00Z");
const LEGACY_MODELS = new Set([
  "tts-1",
  "tts-1-hd",
  "gpt-4o-mini-tts",
  "gpt-4o-mini-tts-2025-03-20",
  "gpt-4o-mini-tts-2025-12-15",
]);

export const LEGACY_OPENAI_SPEECH_MODEL = "tts-1";

export function isOpenaiSpeech(s: ServiceSettings): boolean {
  if (s.kind !== "speech" || s.dialect !== "openai-speech") return false;
  try {
    return new URL(s.base_url).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

/** Only the official service retires; compatible servers keep their own model contracts. */
export function openaiSpeechSupport(s: ServiceSettings, now: number): "retiring" | "unavailable" | undefined {
  if (!isOpenaiSpeech(s)) return undefined;
  return now >= SHUTDOWN || !LEGACY_MODELS.has(s.model || LEGACY_OPENAI_SPEECH_MODEL) ? "unavailable" : "retiring";
}

export const OPENAI_SPEECH_UNAVAILABLE =
  "This OpenAI speech service is no longer supported. Choose another speech service in Settings › Voice and calls. Saved settings have not changed.";
