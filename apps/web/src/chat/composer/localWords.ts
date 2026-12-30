import type { VoiceTap } from "./voiceCuts.ts";

/** A local preview never delivers text to send. The paired transcriber still owns every final. */
export function localWords(
  tap: VoiceTap,
  index: () => number,
  paint: (index: number, text: string) => void,
  fallback: () => void,
) {
  const root = import.meta.env.VITE_LOCAL_SPEECH;
  const language = (document.documentElement.lang || navigator.language).split("-")[0] ?? "";
  if (!root || !["en", "es", "it", "pt"].includes(language) || typeof Worker === "undefined") return;
  const worker = new Worker(new URL("./localWords.worker.ts", import.meta.url), { type: "module" });
  return streamPreview(worker, window, root, language, tap, index, paint, fallback);
}

export function streamPreview(
  worker: Pick<Worker, "postMessage" | "onmessage" | "onerror" | "terminate">,
  clock: Pick<Window, "setTimeout" | "clearTimeout" | "setInterval" | "clearInterval">,
  root: string,
  language: string,
  tap: Pick<VoiceTap, "since">,
  index: () => number,
  paint: (index: number, text: string) => void,
  fallback: () => void,
) {
  let busy = false;
  let closed = false;
  let ending = false;
  let last = -1;
  let lastSize = 0;
  const timer = clock.setInterval(() => {
    if (busy) return;
    const current = index();
    const audio = tap.since(current);
    if (!audio || (current === last && audio.size === lastSize)) return;
    last = current;
    lastSize = audio.size;
    busy = true;
    worker.postMessage({ index: current, audio, end: false });
  }, 140);
  const deadline = clock.setTimeout(() => fail(), 4000);
  let grace: number | undefined;
  const stop = () => {
    closed = true;
    clock.clearInterval(timer);
    clock.clearTimeout(deadline);
    clock.clearTimeout(grace);
    worker.terminate();
  };
  const fail = () => {
    if (closed) return;
    stop();
    if (!ending) fallback();
  };
  worker.onerror = fail;
  worker.onmessage = ({ data }) => {
    if (closed) return;
    if (data.failed) return fail();
    clock.clearTimeout(deadline);
    if (data.ready) return;
    busy = false;
    if (data.text) paint(data.index, data.text);
    if (data.end) stop();
  };
  worker.postMessage({ root, language });
  return {
    stop,
    flush() {
      if (closed || ending) return;
      ending = true;
      clock.clearInterval(timer);
      const current = index();
      const audio = tap.since(current);
      if (!audio) return stop();
      worker.postMessage({ index: current, audio, end: true });
      grace = clock.setTimeout(stop, 2000);
    },
  };
}
