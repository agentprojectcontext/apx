import type { PendingInput } from "@apx/protocol";
import { client } from "./client.ts";
import { createStore, useSlice } from "./createStore.ts";

const empty: PendingInput[] = [];
const pending = createStore<{ byChat: Record<string, PendingInput[]> }>({ byChat: {} });
let generation = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;

import { currentQuestions } from "./questionKinds.ts";
/** One snapshot for all lists, including unloaded conversations and nonblocking questions. */
export async function refreshQuestions() {
  const ticket = ++generation;
  const result = await client.call("runs.pending", {}).catch(() => undefined);
  if (ticket !== generation) return;
  clearTimeout(expiry);
  const now = Date.now();
  const byChat = currentQuestions(result?.inputs ?? [], now);
  pending.set({ byChat });
  const end = Math.min(
    ...Object.values(byChat)
      .flat()
      .map((q) => Date.parse(q.expires_at)),
  );
  if (Number.isFinite(end)) expiry = setTimeout(refreshQuestions, Math.min(end - now + 1, 2147483647));
}
export function useQuestions(thread: string) {
  return useSlice(pending, (s) => s.byChat[thread] ?? empty);
}
