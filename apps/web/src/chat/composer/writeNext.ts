// Which chat gets the cursor once it is open: the one just started from a list, whose own button would keep it.
import { createStore, useSlice } from "../../data/createStore.ts";

const store = createStore<{ id: string | undefined }>({ id: undefined });

/** The owner picked who to talk to: what they type next is for that chat. */
export const writeNext = (id: string): void => store.set({ id });
export const useWriteNext = (id: string): boolean => useSlice(store, (s) => s.id === id);
export const writingNow = (): void => store.set({ id: undefined });
