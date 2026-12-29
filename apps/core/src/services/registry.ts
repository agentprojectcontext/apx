// The owner's image and voice services: kept in settings in the owner's order, keys in the secret store. A request
// goes to the first enabled service of its kind that answers; one that failed a moment ago is skipped for a while
// instead of being waited on again. What a service makes is saved under the home and recorded in `media`.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ImageDefaults, ServiceInfo, ServiceKind, ServiceSettings, ServiceTest } from "@apx/protocol";
import type { MediaRecord } from "../domain/media.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { createLogGate } from "../log-gate.ts";
import { serviceSecret } from "../secret-names.ts";
import type { Secrets } from "../secrets.ts";
import { pcmFromWav16k, toOggOpus, toPcm16k, toPcm24k, toWav16k, wav16k } from "./audio.ts";
import { CODEX_IMAGE_SERVICE, type CodexImages } from "./codex-images.ts";
import { EMBED_PROBE, embed } from "./embeddings.ts";
import { createFfmpeg, type Ffmpeg } from "./ffmpeg.ts";
import { generateImage, IMAGE_PROBE } from "./images.ts";
import { OPENAI_SPEECH_UNAVAILABLE, openaiSpeechSupport } from "./openai-speech-support.ts";
import { reach } from "./reach.ts";
import { SPEECH_PROBE, speak } from "./speech.ts";
import { TRANSCRIBE_PROBE, transcribe } from "./transcription.ts";
import { type ImageReference, PROBE_TIMEOUT_MS, type ServiceConfig } from "./types.ts";
import type { VoiceEngine } from "./voice-engine.ts";
import { createWhisperCpp, type WhisperCpp } from "./whisper-cpp.ts";

/** The bottom layer under every image: a service's own defaults and the call's arguments go on top. */
const BASE_DEFAULTS: ImageDefaults = {
  width: 512,
  height: 512,
  steps: 20,
  cfg_scale: 7,
  negative_prompt: "",
  count: 1,
};

/** The image defaults every request starts from: the owner's over the base. */
export const imageDefaultsOf = (store: Store): ImageDefaults => ({
  ...BASE_DEFAULTS,
  ...store.settings.read("image_defaults"),
});

/** The path each dialect is asked on to see whether it answers (and what it lists). */
const PROBES: Record<ServiceKind, Record<string, string>> = {
  image: IMAGE_PROBE,
  speech: SPEECH_PROBE,
  embedding: EMBED_PROBE,
  transcription: TRANSCRIBE_PROBE,
};

/** How long a check is trusted before asking the service again. */
const STATUS_TTL_MS = 30_000;
/** After a failure a service is left alone this long, growing with each failure in a row, up to the cap. */
const FAILURE_BACKOFF_MS = [30_000, 2 * 60_000, 8 * 60_000, 30 * 60_000];

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
};

export type ImageCall = Partial<ImageDefaults> & {
  prompt: string;
  seed?: number | undefined;
  service?: string | undefined;
  thread?: string | undefined;
  references?: ImageReference[] | undefined;
};

/** What a drawing service can read as a reference image. */
const REFERENCE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export function createServices(deps: {
  store: Store;
  secrets: Secrets;
  home: string;
  log: Log;
  fetch?: typeof fetch;
  whisperCpp?: WhisperCpp;
  /** The clock of status checks, failure backoff and repeated-failure logging (tests drive it). */
  now?: () => number;
  /** The owner's Codex drawing on their ChatGPT plan, when this core can run it. */
  codexImages?: CodexImages;
  /** APX's own voice on this machine (dialect "apx-voice"). */
  voice?: Pick<VoiceEngine, "installed" | "speak" | "transcribe"> & Partial<Pick<VoiceEngine, "whenInstalled">>;
  /** Any recording as 16 kHz mono PCM16, what APX's voice hears (ffmpeg by default). */
  toPcm?: (audio: Buffer) => Promise<Buffer>;
  /** The ffmpeg recordings and voice replies are converted with (downloaded into home/bin when missing). */
  ffmpeg?: Ffmpeg;
}) {
  const { store, secrets, log } = deps;
  const f = deps.fetch ?? fetch;
  const ffmpeg = deps.ffmpeg ?? createFfmpeg({ dir: path.join(deps.home, "bin"), log });
  const toPcm = deps.toPcm ?? (async (audio: Buffer) => pcmFromWav16k(audio) ?? toPcm16k(audio, await ffmpeg.path()));
  const whisperCpp =
    deps.whisperCpp ?? createWhisperCpp({ log, toWav: async (audio) => toWav16k(audio, await ffmpeg.path()) });
  const now = deps.now ?? Date.now;
  const status = new Map<string, { ok: boolean; at: number; fails?: number }>();
  const failedGate = createLogGate(60_000, now);
  const keyName = serviceSecret;
  const keyOf = (s: ServiceConfig) => (s.needs_key ? secrets.resolve(`secret://${keyName(s.id)}`) : undefined);

  const all = (): ServiceConfig[] => store.settings.read("services");
  const save = (list: ServiceConfig[]) => store.settings.write("services", list);
  const ofKind = (kind: ServiceKind) => all().filter((s) => s.kind === kind);

  const part = (s: { kind: ServiceKind }) => (s.kind === "transcription" ? "ears" : "mouth");
  const localVoiceId = () => {
    const voice = store.settings.read("voice").voice;
    return voice
      ? `${voice.locale}-${voice.gender}`
      : `${store.settings.get("owner_language") === "en" ? "en-US" : "es"}-female`;
  };
  const localEnabled = () => {
    if (store.settings.read("voice").enabled === false) throw new Error("APX's local voice is turned off in Settings");
  };
  const prepareLocal = async (kind: ServiceKind, signal: AbortSignal): Promise<void> => {
    localEnabled();
    const needed = part({ kind });
    if (!deps.voice?.installed(needed) && deps.voice?.whenInstalled) await deps.voice.whenInstalled(signal, needed);
    localEnabled();
    signal.throwIfAborted();
  };

  const testLocal = (kind: ServiceKind): ServiceTest => {
    try {
      localEnabled();
      const needed = part({ kind });
      return deps.voice?.installed(needed)
        ? { ok: true }
        : {
            ok: false,
            problem: "other",
            detail: "APX's local voice is not ready. Install it or check the download in Settings, then try again.",
          };
    } catch (error) {
      return { ok: false, problem: "other", detail: errorMessage(error) };
    }
  };

  /** Generic requests never provision a local capability just because it appears in the fallback order. */
  const native = (s: ServiceConfig) => {
    if (!deps.voice?.installed(part(s))) throw new Error(`${s.label}: APX's voice is not installed`);
    return deps.voice;
  };
  const speakWith = (s: ServiceConfig, r: { text: string; voice?: string | undefined }, signal: AbortSignal) =>
    s.dialect === "apx-voice"
      ? native(s).speak(r.text, r.voice ?? s.voice ?? "es-AR-female", signal)
      : speak(s, r, keyOf(s), signal, f, now);
  const transcribeWith = async (
    s: ServiceConfig,
    a: { path: string; bytes: Buffer; mime: string },
    signal: AbortSignal,
    draft = false,
  ) =>
    s.dialect === "apx-voice"
      ? native(s).transcribe(await toPcm(a.bytes), s.language, signal, draft)
      : transcribe(s, a, keyOf(s), signal, f, whisperCpp);

  /** How long a failed service is skipped: longer for each failure in a row. */
  const backoffOf = (st: { fails?: number }) =>
    FAILURE_BACKOFF_MS[Math.min((st.fails ?? 1) - 1, FAILURE_BACKOFF_MS.length - 1)] ?? STATUS_TTL_MS;

  async function check(s: ServiceConfig): Promise<boolean> {
    if (openaiSpeechSupport(s, now()) === "unavailable") return false;
    const cached = status.get(s.id);
    if (cached && now() - cached.at < STATUS_TTL_MS) return cached.ok;
    const path = PROBES[s.kind][s.dialect] ?? "/";
    // APX's own whisper.cpp is not started just to be checked; Codex is there when it is signed in.
    const ok =
      s.dialect === "whisper-cpp"
        ? whisperCpp.available(s.model)
        : s.dialect === "apx-voice"
          ? Boolean(deps.voice?.installed(part(s)))
          : s.dialect === "codex-images"
            ? Boolean(await deps.codexImages?.available())
            : (await reach(s, path, keyOf(s), f, PROBE_TIMEOUT_MS)).ok;
    status.set(s.id, ok ? { ok, at: now() } : { ok, at: now(), fails: (cached?.fails ?? 0) + 1 });
    return ok;
  }

  async function info(kind?: ServiceKind): Promise<ServiceInfo[]> {
    const list = kind ? ofKind(kind) : all();
    // Codex is asked even when off: whether it is signed in decides whether it can be turned on at all.
    const checks = await Promise.all(
      list.map((s) => (s.enabled || s.dialect === "codex-images" ? check(s) : Promise.resolve(undefined))),
    );
    return list.map((s, i) => {
      const support = openaiSpeechSupport(s, now());
      return {
        ...publicSettings(s),
        id: s.id,
        key_set: secrets.has(`secret://${keyName(s.id)}`),
        ...(support ? { speech_support: support } : {}),
        status:
          checks[i] === undefined ? "unknown" : support === "unavailable" || !checks[i] ? "unreachable" : "reachable",
      };
    });
  }

  const imageDefaults = () => imageDefaultsOf(store);

  const localSpeechHint =
    "To use APX's local voice, turn it on in Settings › Voice and calls and install speaking, or choose another speech service.";

  /** The services to try for one request: the one asked for, or every enabled one of the kind in order. */
  function candidates(kind: ServiceKind, only?: string): ServiceConfig[] {
    const list = ofKind(kind).filter((s) => (only ? s.id === only : s.enabled));
    if (!list.length && kind === "speech" && (!only || only === "apx-voice")) throw new Error(localSpeechHint);
    if (only && !list.length) throw new Error(`no ${kind} service "${only}"`);
    if (!list.length) throw new Error(`no ${kind} service is set up: add one in Settings`);
    return list;
  }

  function saveFile(
    bytes: Buffer,
    mime: string,
    m: Omit<MediaRecord, "id" | "created_at" | "path" | "bytes" | "mime">,
  ) {
    const dir = path.join(deps.home, "media", new Date().toISOString().slice(0, 10));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${randomUUID()}.${EXT[mime] ?? "bin"}`);
    fs.writeFileSync(file, bytes);
    return store.media.add({ ...m, mime, bytes: bytes.length, path: file });
  }

  /** Runs `work` on each candidate until one succeeds; says why each one before it was skipped. */
  async function firstThatWorks<T>(
    list: ServiceConfig[],
    work: (s: ServiceConfig) => Promise<T>,
    signal?: AbortSignal,
  ) {
    const skipped: string[] = [];
    for (const s of list) {
      signal?.throwIfAborted();
      const cached = status.get(s.id);
      // Another one to try, or work that runs by itself (recall), is not made to wait out the full timeout again.
      const skippable = list.length > 1 || s.kind === "embedding";
      if (skippable && cached && !cached.ok && now() - cached.at < backoffOf(cached)) {
        skipped.push(`${s.label}: not reachable`);
        continue;
      }
      try {
        const out = await work(s);
        status.set(s.id, { ok: true, at: now() });
        return { out, service: s, skipped };
      } catch (err) {
        signal?.throwIfAborted();
        const msg = errorMessage(err);
        status.set(s.id, { ok: false, at: now(), fails: (cached?.ok === false ? (cached.fails ?? 1) : 0) + 1 });
        const said = failedGate(`${s.id}:${msg.slice(0, 80)}`);
        if (said.log)
          log.warn(
            { service: s.id, err: msg.slice(0, 200), ...(said.held ? { repeated: said.held } : {}) },
            "media service failed, trying the next one",
          );
        skipped.push(msg.slice(0, 200));
      }
    }
    throw new Error(`no service could do it: ${skipped.join("; ")}`);
  }

  return {
    info,
    has: (id: string) => all().some((s) => s.id === id),
    hasKey: (id: string) => secrets.has(`secret://${keyName(id)}`),
    imageDefaults,
    setImageDefaults(d: ImageDefaults): ImageDefaults {
      store.settings.write("image_defaults", d);
      return imageDefaults();
    },
    set(id: string, s: ServiceSettings | null, apiKey?: string): void {
      const prev = all().find((x) => x.id === id);
      const fixed = prev?.dialect === "codex-images" || s?.dialect === "codex-images";
      if (fixed && !s) throw new Error("Codex's image service stays in the list: turn it off instead");
      if (apiKey && !fixed) secrets.set(keyName(id), apiKey);
      const rest = all().filter((x) => x.id !== id);
      // A changed service keeps its place in the order; a new one goes last. Codex's only setting is on or off.
      const next = s ? (fixed ? { ...CODEX_IMAGE_SERVICE, id, enabled: s.enabled } : { ...s, id }) : undefined;
      save(prev && next ? all().map((x) => (x.id === id ? next : x)) : next ? [...rest, next] : rest);
      if (!s) secrets.set(keyName(id), null);
      status.delete(id);
    },
    /**
     * Keeps Codex's image service while Codex is on this machine: added first of the image services when missing, and
     * its settings always APX's own, so only on or off is the owner's. True when it was added now.
     */
    keepCodex(id: string): boolean {
      const list = all();
      const prev = list.find((x) => x.dialect === "codex-images");
      const next: ServiceConfig = { ...CODEX_IMAGE_SERVICE, id: prev?.id ?? id, enabled: prev?.enabled ?? true };
      if (prev && JSON.stringify(prev) === JSON.stringify(next)) return false;
      save(prev ? list.map((x) => (x === prev ? next : x)) : [next, ...list]);
      status.delete(next.id);
      return !prev;
    },
    order(kind: ServiceKind, ids: string[]): void {
      const mine = ofKind(kind);
      const sorted = [
        ...ids.flatMap((id) => mine.filter((s) => s.id === id)),
        ...mine.filter((s) => !ids.includes(s.id)),
      ];
      save([...all().filter((s) => s.kind !== kind), ...sorted]);
    },
    async image(c: ImageCall, signal: AbortSignal) {
      const { out, service, skipped } = await firstThatWorks(candidates("image", c.service), (s) => {
        const d = { ...imageDefaults(), ...s.defaults };
        const req = {
          prompt: c.prompt,
          width: c.width ?? d.width,
          height: c.height ?? d.height,
          steps: c.steps ?? d.steps,
          cfg_scale: c.cfg_scale ?? d.cfg_scale,
          negative_prompt: c.negative_prompt ?? d.negative_prompt,
          count: c.count ?? d.count,
          seed: c.seed ?? -1,
          sampler: "",
          references: c.references,
        };
        if (s.dialect !== "codex-images") return generateImage(s, req, keyOf(s), signal, f);
        if (!deps.codexImages) throw new Error(`${s.label}: Codex cannot run from this core`);
        return deps.codexImages.draw(s, req, signal);
      });
      const media = out.images.map((img) =>
        saveFile(img.bytes, img.mime, { kind: "image", thread_id: c.thread, service: service.id, prompt: c.prompt }),
      );
      return { media, service, model: out.model, skipped };
    },
    async speak(
      c: { text: string; voice?: string | undefined; service?: string | undefined; thread?: string | undefined },
      signal: AbortSignal,
    ) {
      let list: ServiceConfig[];
      if (c.service === "apx-voice") {
        await prepareLocal("speech", signal);
        if (!deps.voice?.installed("mouth")) throw new Error(localSpeechHint);
        list = [
          ofKind("speech").find((s) => s.id === c.service && s.dialect === "apx-voice") ?? {
            id: "apx-voice",
            kind: "speech",
            dialect: "apx-voice",
            label: "APX",
            enabled: true,
            needs_key: false,
            base_url: "http://127.0.0.1",
            voice: localVoiceId(),
          },
        ];
      } else list = candidates("speech", c.service);
      const { out, service, skipped } = await firstThatWorks(
        list,
        (s) => speakWith(s, { text: c.text, voice: c.voice }, signal),
        signal,
      );
      const media = saveFile(out.bytes, out.mime, {
        kind: "audio",
        thread_id: c.thread,
        service: service.id,
        prompt: c.text,
      });
      return { media, service, skipped };
    },
    /**
     * Texts as vectors with the first embedding engine that answers. `model` names the engine and model, so vectors
     * from different ones are never compared.
     */
    async embed(texts: string[], signal: AbortSignal) {
      const { out, service } = await firstThatWorks(candidates("embedding"), (s) =>
        embed(s, texts, keyOf(s), signal, f),
      );
      return { vectors: out, model: `${service.id}/${service.model ?? ""}` };
    },
    /** Call audio does not create voice notes or duplicate transcript records. */
    async callSpeech(text: string, service: string | undefined, signal: AbortSignal): Promise<Buffer> {
      const { out } = await firstThatWorks(
        candidates("speech", service)
          .filter((s) => s.enabled)
          .slice(0, 1),
        (s) => speakWith(s, { text }, signal),
        signal,
      );
      signal.throwIfAborted();
      const pcm = await toPcm24k(out.bytes, await ffmpeg.path(), undefined, signal);
      signal.throwIfAborted();
      return pcm;
    },
    async callTranscribe(pcm: Buffer, service: string | undefined, signal: AbortSignal): Promise<string> {
      const bytes = wav16k(pcm);
      const { out } = await firstThatWorks(
        candidates("transcription", service)
          .filter((s) => s.enabled)
          .slice(0, 1),
        async (s) => {
          if (s.dialect !== "whisper-local") return transcribeWith(s, { path: "", bytes, mime: "audio/wav" }, signal);
          const parent = path.join(deps.home, "tmp");
          fs.mkdirSync(parent, { recursive: true });
          const dir = fs.mkdtempSync(path.join(parent, "call-"));
          const file = path.join(dir, "audio.wav");
          try {
            fs.writeFileSync(file, bytes, { mode: 0o600 });
            return await transcribeWith(s, { path: file, bytes, mime: "audio/wav" }, signal);
          } finally {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        },
        signal,
      );
      return out;
    },
    /** Whether a kind of service is set up (enabled), without calling it. */
    hasKind: (kind: ServiceKind) => ofKind(kind).some((s) => s.enabled),
    /** A voice note to text with the first transcription engine that answers; the audio is kept as media. */
    async transcribe(
      a: { bytes: Buffer; mime: string; thread?: string | undefined; media?: MediaRecord | undefined },
      signal: AbortSignal,
    ) {
      const media = a.media ?? saveFile(a.bytes, a.mime, { kind: "audio", thread_id: a.thread });
      const { out } = await firstThatWorks(candidates("transcription"), (s) =>
        transcribeWith(s, { path: media.path, bytes: a.bytes, mime: a.mime }, signal),
      );
      return { text: out, media };
    },
    /** Asks a service now (saved as `id`, or still a draft): whether it answers, why not, and its models. */
    async test(s: ServiceSettings, id?: string, apiKey?: string): Promise<ServiceTest> {
      const saved = id ? all().find((x) => x.id === id) : undefined;
      const cfg: ServiceConfig = { ...s, id: saved?.id ?? "" };
      const support = openaiSpeechSupport(s, now());
      if (support === "unavailable")
        return { ok: false, problem: "other", detail: OPENAI_SPEECH_UNAVAILABLE, speech_support: support };
      const r =
        s.dialect === "whisper-cpp"
          ? whisperCpp.available(s.model)
            ? { ok: true }
            : { ok: false, problem: "other" as const, detail: "whisper-server or the model file is missing" }
          : s.dialect === "apx-voice"
            ? testLocal(s.kind)
            : s.dialect === "codex-images"
              ? (await deps.codexImages?.available())
                ? { ok: true }
                : { ok: false, problem: "other" as const, detail: "Codex is not installed or not signed in here" }
              : await reach(cfg, PROBES[s.kind][s.dialect] ?? "/", apiKey ?? (saved ? keyOf(cfg) : undefined), f);
      if (saved) status.set(saved.id, { ok: r.ok, at: now(), ...(r.ok ? {} : { fails: 1 }) });
      const current = openaiSpeechSupport(s, now());
      if (current === "unavailable")
        return { ok: false, problem: "other", detail: OPENAI_SPEECH_UNAVAILABLE, speech_support: current };
      return {
        ...r,
        ...(current ? { speech_support: current } : {}),
        ...(current && r.models
          ? { models: r.models.filter((model) => openaiSpeechSupport({ ...s, model }, now()) === "retiring") }
          : {}),
      };
    },
    /**
     * Words heard so far, from an engine on this machine only (free, in memory): APX's voice (its small model, so the
     * final words never wait behind these) or whisper.cpp; undefined without one. APX's voice also starts here, so it
     * is up by the time the recording ends.
     */
    async listen(bytes: Buffer, mime: string, signal: AbortSignal, language?: string): Promise<string | undefined> {
      const found = ofKind("transcription").find((x) => x.enabled);
      // A clip of a word or two is too short for whisper to tell the language: the owner's is given.
      const s = found && language && !found.language ? { ...found, language } : found;
      if (s?.dialect === "apx-voice" && deps.voice?.installed("ears"))
        return transcribeWith(s, { path: "", bytes, mime }, signal, true);
      if (s?.dialect !== "whisper-cpp" || !whisperCpp.available(s.model)) return undefined;
      return transcribe(s, { path: "", bytes, mime }, undefined, signal, f, whisperCpp);
    },
    /**
     * Speech for a channel: synthesized, then as OGG/Opus (what Telegram plays as a voice note) when ffmpeg is here;
     * otherwise the original audio.
     */
    async voiceNote(text: string, thread: string | undefined, signal: AbortSignal) {
      const { out, service } = await firstThatWorks(candidates("speech"), (s) => speakWith(s, { text }, signal));
      try {
        const ogg = await toOggOpus(out.bytes, await ffmpeg.path());
        return saveFile(ogg, "audio/ogg", { kind: "audio", thread_id: thread, service: service.id, prompt: text });
      } catch (err) {
        log.warn({ err: errorMessage(err, 200) }, "no ffmpeg conversion; the voice goes as a plain audio file");
        return saveFile(out.bytes, out.mime, { kind: "audio", thread_id: thread, service: service.id, prompt: text });
      }
    },
    /** The engine and model new vectors would come from, without calling it. */
    embeddingModel(): string | undefined {
      const s = ofKind("embedding").find((x) => x.enabled);
      return s ? `${s.id}/${s.model ?? ""}` : undefined;
    },
    /** The embedding engine in use as the owner reads it ("Ollama · bge-m3"). */
    embeddingLabel(): string | undefined {
      const s = ofKind("embedding").find((x) => x.enabled);
      return s ? [s.label, s.model].filter(Boolean).join(" · ") : undefined;
    },
    /** Gets ffmpeg ready before the first voice note, when something here transcribes or speaks. */
    prepareAudio(): void {
      if (all().some((s) => s.enabled && (s.kind === "transcription" || s.kind === "speech")))
        ffmpeg.path().catch(() => {});
    },
    /** Stops what APX runs itself (its whisper.cpp). */
    close: () => whisperCpp.close(),
    /** A media file's bytes; only files APX itself recorded are ever read. */
    /** Keeps bytes APX was handed (a contact's profile picture) as media, read back through media.get. */
    keep(bytes: Buffer, mime: string): MediaRecord {
      return saveFile(bytes, mime, { kind: "image" });
    },
    /** An image APX keeps that a drawing may work from; only one of `thread`'s when a thread is given. */
    imageReference(id: string, thread: string | undefined): ImageReference | undefined {
      const m = store.media.get(id);
      if (m?.kind !== "image" || !REFERENCE_MIME.has(m.mime) || (thread && m.thread_id !== thread)) return undefined;
      return fs.existsSync(m.path) ? { path: m.path, mime: m.mime } : undefined;
    },
    read(id: string): { mime: string; data: Buffer } | undefined {
      const m = store.media.get(id);
      if (!m) return undefined;
      try {
        return { mime: m.mime, data: fs.readFileSync(m.path) };
      } catch {
        return undefined;
      }
    },
  };
}

const publicSettings = ({ id: _id, ...s }: ServiceConfig): ServiceSettings => s as ServiceSettings;

export type Services = ReturnType<typeof createServices>;
