import type { PendingInput } from "@apx/protocol";
import { createStore, useSlice } from "./createStore.ts";

const hidden = createStore<{ ids: Set<string> }>({ ids: new Set() });
const key = (q: Pick<PendingInput, "thread_id" | "id">) => `apx.question.hidden:${q.thread_id}:${q.id}`;
export function dismiss(q: Pick<PendingInput, "thread_id" | "id">) {
  const id = key(q);
  hidden.set((s) => ({ ids: new Set(s.ids).add(id) }));
  try {
    localStorage.setItem(id, "1");
  } catch {
    /* Session only if storage is disabled. */
  }
}
export function useDismissed(q: Pick<PendingInput, "thread_id" | "id">) {
  const id = key(q);
  return useSlice(hidden, (s) => {
    if (s.ids.has(id)) return true;
    try {
      return localStorage.getItem(id) === "1";
    } catch {
      return false;
    }
  });
}

/** The target may still be waiting for an older page, or another part of the same message. */
let target: Pick<PendingInput, "id" | "message_id"> | undefined;
export function pointToQuestion(q: Pick<PendingInput, "message_id" | "id">) {
  target = q;
}
export function questionTarget(row: HTMLElement) {
  const id = target?.message_id === row.dataset.msg ? target?.id : undefined;
  target = undefined;
  return id ? row.querySelector<HTMLElement>(`[data-question="${CSS.escape(id)}"]`) : null;
}
