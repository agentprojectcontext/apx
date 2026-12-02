// A chat's inbox line while words stream in: each write announces the chat to every panel.
import type { RunTimers } from "./engine.ts";

/** Least time between two inbox lines written for one chat while words keep coming. */
export const PREVIEW_GAP_MS = 500;

type Slot = { shown?: string; at: number; pending?: string; cancel?: () => void };

/**
 * Writes a chat's preview only when its text changes, at most once per `gapMs`; the latest text held back is written
 * when the gap ends (or on `flush`), so the last line always lands.
 */
export function previewThrottle(
  write: (thread: string, text: string) => void,
  timers: RunTimers,
  gapMs = PREVIEW_GAP_MS,
) {
  const slots = new Map<string, Slot>();
  const flush = (thread: string) => {
    const slot = slots.get(thread);
    if (!slot) return;
    slot.cancel?.();
    slot.cancel = undefined;
    const text = slot.pending;
    slot.pending = undefined;
    if (text === undefined || text === slot.shown) return;
    slot.shown = text;
    slot.at = timers.now();
    write(thread, text);
  };
  return {
    set(thread: string, text: string): void {
      const slot = slots.get(thread) ?? { at: Number.NEGATIVE_INFINITY };
      slots.set(thread, slot);
      if (text === (slot.pending ?? slot.shown)) return;
      slot.pending = text;
      const wait = slot.at + gapMs - timers.now();
      if (wait <= 0 && !slot.cancel) flush(thread);
      else slot.cancel ??= timers.after(Math.max(wait, 0), () => flush(thread));
    },
    /** Writes what is held back now (the call ended); the chat is forgotten. */
    flush(thread: string): void {
      flush(thread);
      slots.delete(thread);
    },
  };
}
