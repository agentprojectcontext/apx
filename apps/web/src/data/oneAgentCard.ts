import type { HatsSwitch } from "@apx/protocol";
import { createStore, useSlice } from "./createStore.ts";

/** The switch to one agent under way once its window is put away: it goes on as a card among the notices. */
type OneAgentCard = {
  now?: HatsSwitch | undefined;
  /** The switch whose window was put away. */
  away?: string | undefined;
  /** The switch whose card was closed too. */
  closed?: string | undefined;
};
const store = createStore<OneAgentCard>({});
export const useOneAgentCard = <T>(select: (s: OneAgentCard) => T): T => useSlice(store, select);
export const setOneAgentCard = store.set;

/** How far along it is: undefined while the copy is made, which has no measure. */
export function switchProgress(now: HatsSwitch): { done: number; all: number } | undefined {
  if (now.state === "copying") return undefined;
  const rows = now.projects.filter((p) => p.state !== "skipped");
  return { done: rows.filter((p) => p.state !== "waiting").length, all: rows.length };
}
