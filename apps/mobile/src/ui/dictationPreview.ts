// Synced from apps/web/src/chat/composer/dictationPreview.ts; do not edit.
type Clock<T> = {
  schedule(fn: () => void, ms: number): T;
  cancel(id: T): void;
};

const STEP_MS = 20;
const MAX_CATCH_UP_STEPS = 12;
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
    update(text: string) {
      if (reduced() || !graphemes) {
        target = text;
        flush();
        return;
      }
      if (text === target) return;
      target = text;
      cancel();
      const before = segment(shown, graphemes);
      const after = segment(target, graphemes);
      let start = 0;
      while (start < before.length && start < after.length && before[start] === after[start]) start++;
      let end = 0;
      while (
        end < Math.min(before.length, after.length) - start &&
        before[before.length - end - 1] === after[after.length - end - 1]
      )
        end++;
      const prefix = after.slice(0, start).join("");
      const suffix = end ? after.slice(-end).join("") : "";
      const middle = after.slice(start, after.length - end);
      const stride = Math.max(1, Math.ceil(middle.length / MAX_CATCH_UP_STEPS));
      let at = 0;
      const step = () => {
        timer = undefined;
        if (reduced()) return flush();
        at += stride;
        write(`${prefix}${middle.slice(0, at).join("")}${suffix}`);
        if (at < middle.length) timer = clock.schedule(step, STEP_MS);
      };
      step();
    },
    flush,
    cancel,
  };
}
