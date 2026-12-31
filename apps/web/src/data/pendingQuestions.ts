import type { Part } from "@apx/protocol";
import { client } from "./client.ts";
import { createStore, useSlice } from "./createStore.ts";

const empty: NoticeItem[] = [];
const pending = createStore<{ byChat: Record<string, NoticeItem[]> }>({ byChat: {} });
let generation = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;

import { currentQuestions, type NoticeItem } from "./questionKinds.ts";

let tasks = new Set<string>();
export function hasNotice(p: Part) {
  return p.type === "input" || p.type === "task" || (p.type === "work_offer" && p.kind === "task");
}
export function proposalChanged(id: string) {
  if (tasks.has(id)) void refreshQuestions();
}
/** One snapshot for all lists, including unloaded conversations and nonblocking questions. */
export async function refreshQuestions() {
  const ticket = ++generation;
  const result = await client.call("runs.pending", {}).catch(() => undefined);
  if (!result || ticket !== generation) return;
  clearTimeout(expiry);
  const now = Date.now();
  const byChat = currentQuestions(result.inputs, now, result.proposals);
  tasks = new Set(result.proposals?.map((p) => p.id));
  pending.set({ byChat });
  const end = Math.min(
    ...Object.values(byChat)
      .flat()
      .flatMap((q) => (q.kind === "proposal" ? [] : [Date.parse(q.expires_at)])),
  );
  if (Number.isFinite(end)) expiry = setTimeout(refreshQuestions, Math.min(end - now + 1, 2147483647));
}
export function useQuestions(thread: string) {
  return useSlice(pending, (s) => s.byChat[thread] ?? empty);
}
