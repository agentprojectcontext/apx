import { useSlice } from "../data/createStore.ts";
import { isSplit, splitChats } from "../shell/splitChats.ts";

/** Whether this chat is in one of several open windows: the lists mark every one, the active more strongly. */
export const useBeside = (pane: string): boolean => useSlice(splitChats, (s) => isSplit(s) && s.panes.includes(pane));
