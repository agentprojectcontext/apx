import { createContext, useContext } from "react";
import { type Store, useSlice } from "../data/createStore.ts";
import { type NavState, nav } from "./nav.ts";
import type { SIDE_KEYS } from "./splitChats.ts";

export type PaneNav = Pick<NavState, "threadId" | "routineId" | (typeof SIDE_KEYS)[number]>;

/**
 * Which window a chat or side panel belongs to: the focused one reads `nav`, the others what their window kept. With
 * `size`, the side panel is as wide as its window gives it, not the page's column.
 */
export const PaneScope = createContext<{
  store: Pick<Store<PaneNav>, "get" | "subscribe">;
  size?: { w: number; max: number } | undefined;
} | null>(null);

export function usePaneNav<T>(select: (s: PaneNav) => T): T {
  const scope = useContext(PaneScope);
  return useSlice((scope?.store ?? nav) as Store<PaneNav>, select);
}

export const usePaneSize = () => useContext(PaneScope)?.size;
