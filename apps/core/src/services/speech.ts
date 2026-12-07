// Speech dialects. "openai-speech" covers OpenAI and every compatible server (QVox runs Qwen3-TTS on the Mac's GPU at
// http://127.0.0.1:5111/v1; Pocket TTS…): QVox also takes a style instruction and a language. Gemini returns raw
// 16-bit PCM, which is wrapped in a WAV header here.

import { errorMessage } from "../errors.ts";
import { PINNED } from "../models/pinned.ts";
import {
  isOpenaiSpeech,
  LEGACY_OPENAI_SPEECH_MODEL,
  OPENAI_SPEECH_UNAVAILABLE,
  openaiSpeechSupport,
} from "./openai-speech-support.ts";
import { readSpeechBody } from "./speech-body.ts";
import { joinUrl, type ServiceConfig, ServiceError, SPEECH_TIMEOUT_MS, type SpeechResult } from "./types.ts";

type Fetch = typeof fetch;

export type SpeechRequest = { text: string; voice?: string | undefined; style?: string | undefined };

async function openaiSpeech(
  s: ServiceConfig,
  r: SpeechRequest,
  key: string | undefined,
  signal: AbortSignal,
  f: Fetch,
) {
  const stock = isOpenaiSpeech(s);
  const voice = r.voice ?? s.voice;
  const style = r.style ?? s.style;
  const res = await f(joinUrl(s.base_url, "/v1/audio/speech"), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key ? { authorization: `Bearer ${key}`, "x-api-key": key } : {}),
    },
    body: JSON.stringify({
      input: r.text,
      response_format: stock ? "mp3" : "wav",
      ...(s.model ? { model: s.model } : stock ? { model: LEGACY_OPENAI_SPEECH_MODEL } : {}),
      ...(voice ? { voice } : stock ? { voice: "alloy" } : {}),
      // OpenAI's gpt-4o voices read `instructions`; QVox reads `instruct` and `language`.
      ...(style ? (stock ? { instructions: style } : { instruct: style }) : {}),
      ...(!stock && s.language ? { language: s.language } : {}),
      ...(!stock && s.clone ? { clone: s.clone, ...(s.ref_text ? { ref_text: s.ref_text } : {}) } : {}),
      ...(!stock && s.temperature !== undefined ? { temperature: s.temperature } : {}),
    }),
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = await readSpeechBody(res, signal);
  return { bytes, mime: res.headers.get("content-type")?.split(";")[0] || (stock ? "audio/mpeg" : "audio/wav") };
}

/** A WAV header for mono 16-bit PCM. */
function wav(pcm: Buffer, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

async function geminiSpeech(
  s: ServiceConfig,
  r: SpeechRequest,
  key: string | undefined,
  signal: AbortSignal,
  f: Fetch,
) {
  if (!key) throw new Error("needs a Gemini API key");
  const style = r.style ?? s.style;
  // The key goes in a header, never in the URL (URLs end up in logs).
  const ask = (model: string) =>
    f(joinUrl(s.base_url, `/v1beta/models/${encodeURIComponent(model)}:generateContent`), {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: style ? `${style}: ${r.text}` : r.text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: r.voice ?? s.voice ?? "Kore" } } },
        },
      }),
      signal,
    });
  let res = await ask(s.model || PINNED.geminiSpeech.id);
  // A voice model Google retired answers 404: the current default speaks instead of the voice going silent.
  if (res.status === 404 && s.model && s.model !== PINNED.geminiSpeech.id) res = await ask(PINNED.geminiSpeech.id);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = JSON.parse((await readSpeechBody(res, signal)).toString()) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
  };
  const part = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!part?.data) throw new Error("no audio came back");
  const rate = Number(/rate=(\d+)/.exec(part.mimeType ?? "")?.[1] ?? 24_000);
  return { bytes: wav(Buffer.from(part.data, "base64"), rate), mime: "audio/wav" };
}

async function elevenlabsSpeech(
  s: ServiceConfig,
  r: SpeechRequest,
  key: string | undefined,
  signal: AbortSignal,
  f: Fetch,
) {
  if (!key) throw new Error("needs an ElevenLabs API key");
  const voice = r.voice ?? s.voice;
  if (!voice) throw new Error("choose an ElevenLabs voice");
  const res = await f(
    joinUrl(s.base_url, `/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`),
    {
      method: "POST",
      headers: { "content-type": "application/json", "xi-api-key": key },
      redirect: "error",
      body: JSON.stringify({
        text: r.text,
        model_id: s.model || PINNED.elevenlabsSpeech.id,
        ...(s.language && s.model !== "eleven_multilingual_v2" && s.model ? { language_code: s.language } : {}),
      }),
      signal,
    },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { bytes: await readSpeechBody(res, signal), mime: "audio/mpeg" };
}

const DIALECTS = {
  "openai-speech": openaiSpeech,
  "gemini-speech": geminiSpeech,
  "elevenlabs-speech": elevenlabsSpeech,
} as const;

export async function speak(
  s: ServiceConfig,
  r: SpeechRequest,
  key: string | undefined,
  signal: AbortSignal,
  f: Fetch = fetch,
  now: () => number = Date.now,
): Promise<SpeechResult> {
  const dialect = DIALECTS[s.dialect as keyof typeof DIALECTS];
  if (!dialect) throw new ServiceError(s.label, `not a speech service (${s.dialect})`);
  try {
    if (openaiSpeechSupport(s, now()) === "unavailable") throw new Error(OPENAI_SPEECH_UNAVAILABLE);
    return await dialect(s, r, key, AbortSignal.any([signal, AbortSignal.timeout(SPEECH_TIMEOUT_MS)]), f);
  } catch (err) {
    throw new ServiceError(s.label, errorMessage(err));
  }
}

export const SPEECH_PROBE: Record<string, string> = {
  "openai-speech": "/v1/models",
  "gemini-speech": "/v1beta/models",
  "elevenlabs-speech": "/v1/models",
};
