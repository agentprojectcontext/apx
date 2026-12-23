// The chats marked in the list to pin, archive or delete together. Holding Shift over the list offers the marks; while
// one is on they stay, and a click on a chat marks it instead of opening it.
import type { Thread } from "@apx/protocol";
import { createStore, useSlice } from "../data/createStore.ts";

const picks = createStore<{ ids: ReadonlySet<string>; shift: boolean }>({ ids: new Set(), shift: false });

export const usePicks = () => useSlice(picks, (s) => s.ids);
export const usePicked = (id: string) => useSlice(picks, (s) => s.ids.has(id));
export const usePicking = () => useSlice(picks, (s) => s.shift || s.ids.size > 0);
export const clearPicks = () => picks.set((s) => (s.ids.size ? { ids: new Set() } : {}));
export const togglePick = (id: string) =>
  picks.set((s) => {
    const ids = new Set(s.ids);
    if (!ids.delete(id)) ids.add(id);
    return { ids };
  });

/** Home and a task's chat cannot be archived or deleted: they take no mark. */
export const canPick = (thread: Thread) => thread.kind !== "home" && thread.kind !== "task";

/** Follows Shift while the pointer is over the list; a capital typed elsewhere shows nothing. */
export function watchShift(list: HTMLElement): () => void {
  const off = new AbortController();
  const { signal } = off;
  let over = false;
  const shift = (on: boolean) => picks.set({ shift: on });
  list.addEventListener(
    "pointermove",
    (e) => {
      over = true;
      shift(e.shiftKey);
    },
    { signal },
  );
  list.addEventListener(
    "pointerleave",
    () => {
      over = false;
      shift(false);
    },
    { signal },
  );
  // Shift and a click would select the words between.
  list.addEventListener("mousedown", (e) => e.shiftKey && e.preventDefault(), { signal });
  window.addEventListener(
    "keydown",
    (e) => {
      const typing = document.activeElement?.matches("input, textarea, [contenteditable]");
      if (e.key === "Shift" && over && !typing) shift(true);
    },
    { signal },
  );
  window.addEventListener("keyup", (e) => e.key === "Shift" && shift(false), { signal });
  window.addEventListener("blur", () => shift(false), { signal });
  return () => {
    off.abort();
    shift(false);
  };
}
