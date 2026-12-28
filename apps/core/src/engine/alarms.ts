// Rings the owner's alarms at their time, on a timer of their own: the office clock looks every few seconds, which is
// late for "tell me in one minute". A ring is a tray notice every device shows as an alarm (`rings`).
import type { AlarmRecord } from "../domain/alarms.ts";
import { quietNow } from "../domain/notices.ts";
import type { Store } from "../domain/store.ts";
import type { Log } from "../log.ts";

/** Later than this (APX was off) it is told in the tray and rings nowhere. */
const LATE_MS = 60 * 60_000;
/** The longest single wait: a computer that slept is looked at again soon after it wakes. */
const MAX_WAIT_MS = 30_000;

export const alarmRef = (id: string): string => `alarm:${id}`;

export function createAlarms(deps: { store: Store; log: Log; now?: (() => Date) | undefined }) {
  const { store } = deps;
  const clock = deps.now ?? (() => new Date());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function ring(a: AlarmRecord, at: Date): void {
    const late = at.getTime() - Date.parse(a.at) > LATE_MS;
    // One an agent set by itself never breaks the owner's quiet hours; one they asked for does: it is their time.
    const silent = late || (!a.asked && quietNow(store, at));
    store.alarms.settle(a.id, silent ? "missed" : "rung");
    store.notifications.add({
      kind: "due",
      level: "warn",
      title: a.text,
      body: a.by ?? "",
      thread_id: a.thread_id,
      ref: alarmRef(a.id),
      ...(silent ? {} : { rings: a.on }),
    });
  }

  function tick(): void {
    clearTimeout(timer);
    if (stopped) return;
    const at = clock();
    for (const a of store.alarms.pending()) {
      if (Date.parse(a.at) > at.getTime()) break;
      try {
        ring(a, at);
      } catch (err) {
        deps.log.warn({ alarm: a.id, err: String(err).slice(0, 200) }, "an alarm could not ring");
      }
    }
    const [next] = store.alarms.pending();
    if (!next) return;
    const wait = Math.max(50, Math.min(Date.parse(next.at) - at.getTime(), MAX_WAIT_MS));
    timer = setTimeout(tick, wait);
    timer.unref?.();
  }

  return {
    /** Rings what is due and waits for the next: at the start, and after one is set. */
    tick,
    stop(): void {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

export type Alarms = ReturnType<typeof createAlarms>;
