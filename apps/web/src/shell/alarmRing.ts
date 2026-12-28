// An alarm on this computer: its card stays up until the owner answers it, here or on another device, and its sound
// repeats meanwhile for a minute at most.
import type { Notification } from "@apx/protocol";
import { createStore, useSlice } from "../data/createStore.ts";

const EVERY_MS = 2_000;
const FOR_MS = 60_000;
const quiet = new Map<string, () => void>();
const store = createStore<{ alarms: Notification[] }>({ alarms: [] });

export const useAlarms = (): Notification[] => useSlice(store, (s) => s.alarms);

export const ringsHere = (n: Pick<Notification, "rings">): boolean => n.rings === "all" || n.rings === "computer";

export function ring(n: Notification, play: () => void): void {
  if (store.get().alarms.some((a) => a.id === n.id)) return;
  store.set({ alarms: [...store.get().alarms, n] });
  play();
  const again = setInterval(play, EVERY_MS);
  const end = setTimeout(() => quiet.get(n.id)?.(), FOR_MS);
  quiet.set(n.id, () => {
    clearInterval(again);
    clearTimeout(end);
  });
}

/** Answered: no sound and no card. */
export function hush(id: string): void {
  quiet.get(id)?.();
  quiet.delete(id);
  store.set({ alarms: store.get().alarms.filter((a) => a.id !== id) });
}
