// The last usage read, apart from the polling (usage.ts), so the top bar can name the computer without loading it.
import { createStore, useSlice } from "./createStore.ts";
import type { Snapshot } from "./usageModel.ts";

export const usage = createStore<Snapshot>({ detail: false });

export const useCoreHostName = (): string | undefined => useSlice(usage, (s) => s.usage?.host.name);
