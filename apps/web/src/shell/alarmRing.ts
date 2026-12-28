// What the owner asked to be told on this computer. A notice sounds once and its card goes by itself; an alarm
// (`insist`) keeps its card up until they answer it, here or on another device, and sounds meanwhile for a minute.
import type { Notification } from "@apx/protocol";
import { createStore, useSlice } from "../data/createStore.ts";

const EVERY_MS = 2_000;
const FOR_MS = 60_000;
const CARD_MS = 12_000;
const quiet = new Map<string, () => void>();
const store = createStore<{ alarms: Notification[] }>({ alarms: [] });

export const useAlarms = (): Notification[] => useSlice(store, (s) => s.alarms);

export const ringsHere = (n: Pick<Notification, "rings">): boolean => n.rings === "all" || n.rings === "computer";

/** Shows its card; `play` is left out in a window that must not repeat another one's sound. */
export function ring(n: Notification, play?: () => void): void {
  if (store.get().alarms.some((a) => a.id === n.id)) return;
  store.set({ alarms: [...store.get().alarms, n] });
  play?.();
  const again = n.insist && play ? setInterval(play, EVERY_MS) : undefined;
  const end = setTimeout(() => (n.insist ? quiet.get(n.id)?.() : hush(n.id)), n.insist ? FOR_MS : CARD_MS);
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
