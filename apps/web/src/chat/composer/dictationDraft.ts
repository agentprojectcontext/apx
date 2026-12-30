// Text before the last manual edit belongs to the writer, even if recognition revises it later.
// Keep the original boundary, not the one from the previous animation frame (which may have shrunk).
type Boundary = { heard: string; offset: number };

function sharedEnd(a: string, b: string) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - n - 1] === b[b.length - n - 1]) n++;
  return n;
}

const words = (s: string) => [...s.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];

/** Locate the edited word in a new hypothesis. Prefer unchanged neighbours to a word count if words moved. */
function resume({ heard, offset }: Boundary, next: string): number {
  if (!offset) return 0;
  const head = heard.slice(0, offset);
  if (next.startsWith(head)) {
    const completion = /[\p{L}\p{M}\p{N}]$/u.test(head) ? next.slice(offset).match(/^[\p{L}\p{M}\p{N}]+/u)?.[0] : "";
    return offset + (completion?.length ?? 0);
  }
  const before = words(heard);
  const after = words(next);
  const count = before.filter((m) => m.index < offset).length;
  const at = before[count - 1];
  if (!at) return Math.min(offset, next.length);
  const end = (index: number) => {
    const m = after[index];
    return m ? m.index + m[0].length : next.length;
  };
  const same = (a: number, b: number) => before[a] && before[a]?.[0].toLowerCase() === after[b]?.[0].toLowerCase();
  for (const shift of [0, -1, 1, -2, 2]) {
    const i = count - 1 + shift;
    if (i < 0) continue;
    if (same(count - 1, i) || same(count, i + 1)) return end(i);
  }
  return end(count - 1);
}

/** One recording. Only the untouched suffix of the current draft can be replaced by speech. */
export type SpeechTail = { heard: string; tail: string; previous: string; boundary: Boundary };
export function dictationDraft(saved?: SpeechTail) {
  let { heard, tail, previous, boundary } = saved ?? {
    heard: "",
    tail: "",
    previous: "",
    boundary: { heard: "", offset: 0 },
  };
  const merge = (value: string, next: string) => {
    // If an insertion repeats the preceding word, it is still the writer's, not a second live tail.
    let keep = value === previous ? tail.length : value.startsWith(previous) ? 0 : sharedEnd(value, tail);
    if (keep < tail.length) {
      // A change inside a word protects that whole word, including its unchanged last letters.
      const offset = heard.length - keep;
      const rest = heard.slice(offset);
      if (/[\p{L}\p{M}\p{N}]$/u.test(heard.slice(0, offset)))
        keep -= rest.match(/^[\p{L}\p{M}\p{N}]+/u)?.[0].length ?? 0;
      boundary = { heard, offset: heard.length - keep };
    }
    const prefix = value.slice(0, value.length - keep);
    const raw = next.slice(resume(boundary, next));
    const gap = prefix && !/\s$/.test(prefix) && /^[\p{L}\p{N}]/u.test(raw) ? " " : "";
    tail = gap + (!prefix || /\s$/.test(prefix) ? raw.trimStart() : raw);
    heard = next;
    previous = prefix + tail;
    return { text: previous, live: tail.trimStart() };
  };
  return Object.assign(merge, { snapshot: () => ({ heard, tail, previous, boundary }) });
}

/** Map a selection around the changed range. Only a collapsed caret at the end follows new speech. */
export function dictationSelection(old: string, next: string, start: number, end: number) {
  if (start === old.length) return { start: next.length, end: next.length, follow: true };
  let left = 0;
  while (left < old.length && old[left] === next[left]) left++;
  const right = Math.min(sharedEnd(old, next), old.length - left, next.length - left);
  const move = (pos: number) =>
    pos <= left ? pos : pos >= old.length - right ? pos + next.length - old.length : Math.min(pos, next.length - right);
  return { start: move(start), end: move(end), follow: false };
}
