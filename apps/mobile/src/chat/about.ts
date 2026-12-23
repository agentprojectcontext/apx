// The task the next message in a chat is about, set from that task's page; it goes with that message, or its × drops it.
import { useSyncExternalStore } from "react";

const picked = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Sets it, or clears it with no task. */
export function writeAbout(chat: string, task: string | undefined): void {
  if (picked.get(chat) === task) return;
  if (task) picked.set(chat, task);
  else picked.delete(chat);
  for (const listener of listeners) listener();
}

export const aboutOf = (chat: string): string | undefined => picked.get(chat);

export const useAbout = (chat: string): string | undefined => useSyncExternalStore(subscribe, () => aboutOf(chat));
