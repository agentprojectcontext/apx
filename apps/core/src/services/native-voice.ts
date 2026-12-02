// APX's own voice as the owner sees it (voice.status / voice.install / voice.set): on by default wherever this machine
// runs it, downloaded on its own there, and then the first voice and the first transcription of the media services,
// so agents speak and hear with it unless the owner puts another service first. Other machines get none, and the
// owner's own services. See DECISIONS.md#d-227
import type { ModelRef, NativeVoice, ServiceSettings, VoiceQuality, VoiceStatus } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import type { Services } from "./registry.ts";
import type { VoiceEngine, VoicePart } from "./voice-engine.ts";

const NATIVE_SPEECH = "apx-voice";
const NATIVE_EARS = "apx-voice-ears";

const BASE = "http://127.0.0.1";

const voiceId = (v: NativeVoice) => `${v.locale}-${v.gender}`;

export function createNativeVoice(deps: { store: Store; services: Services; engine: VoiceEngine }) {
  const { store, services, engine } = deps;
  const settings = () => store.settings.read("voice");
  const save = (patch: Partial<ReturnType<typeof settings>>) => {
    const next = { ...settings(), ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (next[k] === undefined) delete next[k];
    store.settings.write("voice", next);
  };

  /** The voice by default is female and follows the owner's language: neutral Spanish unless they write in English. */
  function voice(): NativeVoice {
    const set = settings().voice;
    if (set) return set;
    return { gender: "female", locale: store.settings.get("owner_language") === "en" ? "en-US" : "es" };
  }

  const enabled = () => settings().enabled ?? engine.machine().tier !== "none";
  const usable = () => enabled() && !engine.machine().missing && engine.installed("mouth");
  const preferNativeFirst = () => engine.machine().backend !== "cpu";

  /**
   * The media services follow the voice: there while it is on here, gone while it is off. While new models download
   * they keep their place, and media go to the next service until it can answer.
   */
  function sync(prefer = preferNativeFirst()): void {
    const has = services.has;
    if (!enabled() || engine.machine().missing) {
      for (const id of [NATIVE_SPEECH, NATIVE_EARS]) if (has(id)) services.set(id, null);
      return;
    }
    // Each joins when its models are on disk (hearing can come alone), and keeps its place while new ones download.
    const speaks = engine.installed("mouth") || has(NATIVE_SPEECH);
    const hears = engine.installed("ears") || has(NATIVE_EARS);
    if (!speaks && !hears) return;
    const lang = voice().locale.slice(0, 2);
    const speech: ServiceSettings = {
      kind: "speech",
      dialect: "apx-voice",
      label: "APX",
      base_url: BASE,
      enabled: true,
      needs_key: false,
      voice: voiceId(voice()),
      language: lang,
    };
    // Voice notes come in any language (a contact may write in English): whisper tells which.
    const ears: ServiceSettings = { ...speech, kind: "transcription", voice: undefined, language: undefined };
    // Put first once, when it arrives; after that the owner's order stands.
    if (speaks) {
      const fresh = !has(NATIVE_SPEECH);
      services.set(NATIVE_SPEECH, speech);
      if (fresh && prefer) services.order("speech", [NATIVE_SPEECH]);
    }
    if (hears) {
      const fresh = !has(NATIVE_EARS);
      services.set(NATIVE_EARS, ears);
      if (fresh && prefer) services.order("transcription", [NATIVE_EARS]);
    }
  }

  function status(): VoiceStatus {
    const m = engine.machine();
    const install = engine.install();
    const call_model = settings().call_model;
    const models = engine.models();
    return {
      tier: m.tier,
      ...(m.tier !== "none" ? { backend: m.backend ?? "mlx" } : {}),
      memory_gb: m.memory_gb,
      ...(m.missing ? { missing: m.missing } : {}),
      enabled: enabled(),
      installed: engine.installed("mouth"),
      hears_installed: engine.installed("ears"),
      calls_installed: engine.installed("all"),
      ...(install ? { install } : {}),
      running: engine.running(),
      voice: voice(),
      calls: settings().calls ?? true,
      quality: settings().quality ?? "auto",
      can_full: engine.canFull(),
      ...(call_model ? { call_model } : {}),
      call_engine: settings().call_engine ?? (m.tier === "none" || m.backend === "cpu" ? "services" : "native"),
      ...(settings().call_speech ? { call_speech: settings().call_speech } : {}),
      ...(settings().call_transcription ? { call_transcription: settings().call_transcription } : {}),
      ...(models ? { models } : {}),
      wake_words: settings().wake_words ?? [],
    };
  }

  /** Speech or hearing only; no part: whichever of the two is missing (calls prepare themselves when one starts). */
  function install(part?: VoicePart): void {
    for (const p of part ? [part] : (["mouth", "ears"] as const)) if (!engine.installed(p)) engine.startInstall(p);
  }

  /** The owner turned the voice on here, yet its speech or hearing models are not on this computer. */
  function missingParts(): boolean {
    const m = engine.machine();
    if (settings().enabled !== true || m.tier === "none" || m.missing) return false;
    return !engine.installed("mouth") || !engine.installed("ears");
  }

  /** Opening APX discovers installed capabilities; only activation or explicit use downloads them (D-303 tells the owner). */
  function boot(): void {
    sync();
  }

  const stopInstalled = engine.onInstalled?.(() => sync(false));

  return {
    boot,
    status,
    voice,
    enabled,
    usable,
    /** The model calls talk with, when the owner picked one. */
    callModel: (): ModelRef | undefined => settings().call_model,
    /** The phrases the owner set to wake the voice by name (empty: the usual ones). */
    wakeWords: (): string[] => settings().wake_words ?? [],
    missingParts,
    /** Downloads speech, hearing, or everything needed by a local call; no part: speech and hearing. */
    async install(part?: VoicePart): Promise<VoiceStatus> {
      install(part);
      return status();
    },
    set(p: {
      enabled?: boolean | undefined;
      voice?: NativeVoice | undefined;
      calls?: boolean | undefined;
      quality?: VoiceQuality | undefined;
      call_model?: ModelRef | null | undefined;
      call_engine?: "native" | "services" | undefined;
      call_speech?: string | null | undefined;
      call_transcription?: string | null | undefined;
      wake_words?: string[] | undefined;
    }) {
      const tier = engine.machine().tier;
      save({
        ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
        ...(p.calls !== undefined ? { calls: p.calls } : {}),
        ...(p.quality ? { quality: p.quality } : {}),
        ...(p.voice ? { voice: p.voice } : {}),
        ...(p.call_model !== undefined ? { call_model: p.call_model ?? undefined } : {}),
        ...(p.call_engine !== undefined ? { call_engine: p.call_engine } : {}),
        ...(p.call_speech !== undefined ? { call_speech: p.call_speech ?? undefined } : {}),
        ...(p.call_transcription !== undefined ? { call_transcription: p.call_transcription ?? undefined } : {}),
        ...(p.wake_words !== undefined ? { wake_words: p.wake_words.length ? p.wake_words : undefined } : {}),
      });
      if (engine.machine().tier !== tier) {
        // Other models: the engine starts again with them, and gets them first where it is on.
        engine.restart();
        if (enabled() && !engine.installed("mouth") && !engine.machine().missing) install();
      }
      if (p.enabled && !engine.installed("mouth") && !engine.machine().missing) install();
      sync();
      return status();
    },
    close: () => stopInstalled?.(),
  };
}

export type NativeVoiceSettings = ReturnType<typeof createNativeVoice>;
