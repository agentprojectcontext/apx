import { useEffect, useRef, useState } from "react";
import { type Attached, listen, transcribe, transcribePiece, upload } from "../../data/composer.ts";
import { notify } from "../../data/notices.ts";
import { t } from "../../i18n/index.ts";
import { loadVoiceMeter } from "../../lazy.ts";
import { dictationPreview } from "./dictationPreview.ts";
import type { VoiceTap } from "./voiceCuts.ts";

export type DictationState = "idle" | "starting" | "recording" | "transcribing" | "unsupported";

/** Shorter snapshots can give Whisper too little speech to identify the language. */
const FIRST_LISTEN_MS = 1750;
const LISTEN_MS = 950;
/** Past this much audio the live words stop updating; the full transcript still comes at the end. */
const LISTEN_MAX_BYTES = 8_000_000;

/** One recording: its audio, and the words of each piece cut from it as they come back. */
type Take = {
  chunks: Blob[];
  mime: string;
  /** Absent where the browser cannot cut the audio: then all of it is transcribed when it stops. */
  tap?: VoiceTap | undefined;
  /** Per piece, in order: null while it is transcribed, undefined when that failed. */
  words: (string | null | undefined)[];
  /** One piece is transcribed at a time, in order. */
  queue: Promise<void>;
  preview: ReturnType<typeof dictationPreview>;
  stopped?: boolean;
  /** A preview snapshot includes everything from this piece to the end of its audio. */
  live?: { from: number; text: string } | undefined;
};

/** How many pieces from the start have their final words. */
const settled = (take: Take) => {
  const i = take.words.indexOf(null);
  return i < 0 ? take.words.length : i;
};

const said = (words: (string | null | undefined)[]) => words.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

/**
 * Dictation: what the microphone hears becomes words in the composer, for review before sending; the recording itself
 * is not attached, unless it could not be turned into words: then it is, so what the person said is not lost.
 * The recording is cut at pauses as it goes and each piece is transcribed while the person keeps talking, so stopping
 * leaves only the last seconds to do. While it records, `heard` shows the final words of the pieces done and, after
 * them, the live words of the rest (only with a transcription engine on this machine).
 */
export function useDictation(
  thread: string | undefined,
  onWords: (text: string) => void,
  onKept: (audio: Attached) => void,
) {
  const [state, setState] = useState<DictationState>(() =>
    typeof MediaRecorder === "undefined" || !navigator.mediaDevices ? "unsupported" : "idle",
  );
  const [meter, setMeter] = useState({ levels: [] as number[], seconds: 0 });
  const [heard, setHeard] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  const current = useRef<Take | undefined>(undefined);
  const stopMeter = useRef<(() => void) | undefined>(undefined);
  const listening = useRef<{ stop(): void; poke(): void } | undefined>(undefined);
  const alive = useRef(true);
  const starting = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopMeter.current?.();
      listening.current?.stop();
      current.current?.preview.cancel();
      current.current?.tap?.end();
      current.current = undefined;
      const r = rec.current;
      rec.current = null;
      if (r) {
        r.ondataavailable = null;
        r.onstop = null;
        if (r.state !== "inactive") r.stop();
      }
      for (const tr of r?.stream.getTracks() ?? []) tr.stop();
    };
  }, []);

  const show = (take: Take) => {
    if (!alive.current || current.current !== take || take.stopped) return;
    const done = settled(take);
    // Keep the current text until a fresh snapshot covers the unconfirmed audio. The old tail
    // includes words just finalized, so appending it would repeat them and removing it would flash.
    if (take.live && take.live.from !== done) return;
    take.preview.update(said([...take.words.slice(0, done), take.live?.text]));
  };

  /** A piece cut from the recording: queued for its final words (a silent one has none). */
  const piece = (take: Take, index: number, audio: Blob | undefined) => {
    take.words[index] = audio ? null : "";
    if (!audio) return;
    take.queue = take.queue.then(async () => {
      if (!alive.current || current.current !== take) return;
      take.words[index] = await transcribePiece(audio, thread);
      if (current.current !== take) return;
      show(take);
      listening.current?.poke();
    });
  };

  /** Reads what has no final words yet every LISTEN_MS, one request at a time; a late answer after the stop is dropped. */
  const listenTo = (take: Take) => {
    const request = new AbortController();
    let busy = false;
    let read = 0;
    const next = () => {
      if (take.tap) {
        const from = settled(take);
        const audio = take.tap.since(from);
        if (!audio && take.live && take.live.from < from) {
          take.live = undefined;
          show(take);
        }
        return audio && audio.size <= LISTEN_MAX_BYTES ? { audio, from } : undefined;
      }
      if (take.chunks.length === read) return undefined;
      const audio = new Blob(take.chunks, { type: take.mime });
      if (audio.size > LISTEN_MAX_BYTES) return undefined;
      read = take.chunks.length;
      return { audio, from: 0 };
    };
    const tick = () => {
      if (request.signal.aborted || busy) return;
      const got = next();
      if (!got) return;
      busy = true;
      void listen(got.audio, request.signal).then((r) => {
        busy = false;
        if (request.signal.aborted || !alive.current) return;
        if (r?.live === false) stop();
        else if (got.from !== settled(take)) tick();
        else if (r) {
          take.live = { from: got.from, text: r.text };
          show(take);
        }
      });
    };
    let timer: number | undefined;
    const first = window.setTimeout(() => {
      timer = window.setInterval(tick, LISTEN_MS);
      tick();
    }, FIRST_LISTEN_MS);
    const stop = () => {
      request.abort();
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
    return { stop, poke: tick };
  };

  const stopPreview = (take: Take) => {
    take.stopped = true;
    listening.current?.stop();
    take.preview.flush();
  };

  const finish = async (take: Take) => {
    const audio = new Blob(take.chunks, { type: take.mime });
    const isCurrent = () => alive.current && current.current === take;
    try {
      await take.queue;
      if (!isCurrent()) return;
      // Every piece came back with words: those are the words. Otherwise (a piece failed, or a recording too short
      // to count as speech) the whole recording goes again, as one.
      const pieces = take.tap && !take.words.includes(undefined) ? said(take.words) : "";
      if (pieces) {
        onWords(pieces);
        return;
      }
      const words = await transcribe(audio, thread);
      if (!isCurrent()) return;
      if (words) onWords(words);
      else if (words === undefined) {
        const ext = audio.type.startsWith("audio/mp4") ? "m4a" : audio.type.startsWith("audio/ogg") ? "ogg" : "webm";
        const file = new File([audio], `${t("composer.voiceNote")}.${ext}`, { type: audio.type });
        const attached = await upload(file, thread);
        if (isCurrent()) onKept(attached);
      }
    } catch (error) {
      if (isCurrent())
        notify(t("composer.dictationFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (isCurrent()) {
        current.current = undefined;
        rec.current = null;
        setHeard("");
        setState("idle");
      }
    }
  };

  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    setState("starting");
    let stream: MediaStream | undefined;
    try {
      // The level meter loads while the browser asks for the microphone.
      const meter = loadVoiceMeter();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const { startVoiceMeter, startVoiceTap } = await meter;
      if (!alive.current) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      const r = new MediaRecorder(stream);
      const take: Take = {
        chunks: [],
        mime: r.mimeType || "audio/webm",
        words: [],
        queue: Promise.resolve(),
        preview: dictationPreview(setHeard, () => matchMedia("(prefers-reduced-motion: reduce)").matches, {
          schedule: (fn, ms) => window.setTimeout(fn, ms),
          cancel: (id) => window.clearTimeout(id),
        }),
      };
      try {
        take.tap = startVoiceTap(stream, (index, audio) => piece(take, index, audio));
      } catch {
        take.tap = undefined;
      }
      rec.current = r;
      current.current = take;
      r.ondataavailable = (e) => {
        if (e.data.size) take.chunks.push(e.data);
      };
      r.onstop = () => {
        if (current.current !== take) return;
        stopMeter.current?.();
        stopPreview(take);
        if (take.tap) {
          const last = take.tap.end();
          piece(take, last.index, last.audio);
        }
        for (const tr of r.stream.getTracks()) tr.stop();
        if (!alive.current) return;
        setState("transcribing");
        void finish(take);
      };
      // A chunk each second, so the words so far can be read while it records when the audio cannot be cut.
      r.start(1000);
      setHeard("");
      setMeter({ levels: [] as number[], seconds: 0 });
      stopMeter.current = startVoiceMeter(stream, setMeter);
      listening.current = listenTo(take);
      setState("recording");
    } catch (error) {
      for (const tr of stream?.getTracks() ?? []) tr.stop();
      current.current?.tap?.end();
      current.current = undefined;
      if (alive.current) {
        setState("idle");
        notify(t("composer.dictationFailed", { error: error instanceof Error ? error.message : String(error) }));
      }
    } finally {
      starting.current = false;
    }
  };

  /** Starts, or stops and leaves the words in the field. */
  const toggle = () => {
    if (state === "recording" && rec.current?.state === "recording" && current.current) {
      stopPreview(current.current);
      setState("transcribing");
      rec.current.stop();
    } else if (state === "idle") void start();
  };
  return { state, toggle, heard, ...meter };
}
