// Synced from apps/web/src/chat/composer/dictationPreview.ts; do not edit.
type Clock<T> = {
  schedule(fn: () => void, ms: number): T;
  cancel(id: T): void;
};

const STEP_MS = 36;
const MAX_CATCH_UP_STEPS = 24;
const segment = (text: string, graphemes: Intl.Segmenter) =>
  Array.from(graphemes.segment(text), (part) => part.segment);

/** A visual buffer only. Recording, final words and send never wait for it. */
export function dictationPreview<T>(paint: (text: string) => void, reduced: () => boolean, clock: Clock<T>) {
  const graphemes =
    typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
  let shown = "";
  let target = "";
  let timer: T | undefined;
  const write = (text: string) => {
    if (text === shown) return;
    shown = text;
    paint(text);
  };
  const cancel = () => {
    if (timer !== undefined) clock.cancel(timer);
    timer = undefined;
  };
  const flush = () => {
    cancel();
    write(target);
  };
  return {
    update(text: string, source: "snapshot" | "local" | "confirmed" = "snapshot") {
      const corrected = source === "confirmed";
      if (!corrected && text === target) return;
      cancel();
      // Streaming local guesses may omit the entire open tail. Full snapshots can legitimately be shorter.
      target = source === "local" && text.length < shown.length ? shown : text;
      if (target === shown) return;
      // Only animate appends. Retyping a revision would first erase everything after the first changed letter.
      if (corrected || reduced() || !graphemes || !target.startsWith(shown)) return flush();
      const prefix = shown;
      const tail = segment(target.slice(prefix.length), graphemes);
      const steps = Math.min(tail.length, MAX_CATCH_UP_STEPS);
      let frame = 0;
      const step = () => {
        timer = undefined;
        if (reduced()) return flush();
        const at = Math.ceil((++frame * tail.length) / steps);
        write(prefix + tail.slice(0, at).join(""));
        if (at < tail.length) timer = clock.schedule(step, STEP_MS);
      };
      step();
    },
    flush,
    cancel,
  };
}
