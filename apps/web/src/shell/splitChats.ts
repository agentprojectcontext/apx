import type { ReactNode } from "react";
import { createStore } from "../data/createStore.ts";
import { LAYOUT } from "./layout.ts";
import type { NavState } from "./nav.ts";
import type { DropZone, SplitNode } from "./splitLayout.ts";

export const CHAT_DRAG_TYPE = "application/x-apx-chat";
export const SPLIT_KEY = "apx.splitWindows";
export type ChatLayoutProps = {
  active: string;
  wideHeader: boolean;
  compact: boolean;
  room: ReturnType<typeof import("./useChatPaneWidths.ts").useChatPaneWidths>;
};

/** What a window keeps open at its side (the side panel and what it shows); the focused window's is in `nav`. */
export const SIDE_KEYS = [
  "panel",
  "panelWide",
  "browserTab",
  "panelDocument",
  "panelWidget",
  "panelTerminal",
  "panelFile",
  "panelThread",
  "panelParent",
] as const satisfies readonly (keyof NavState)[];
export type SideState = Pick<NavState, (typeof SIDE_KEYS)[number]>;
export const NO_SIDE: SideState = {
  panel: null,
  panelWide: false,
  browserTab: undefined,
  panelDocument: undefined,
  panelWidget: undefined,
  panelTerminal: undefined,
  panelFile: undefined,
  panelThread: undefined,
  panelParent: undefined,
};

/** Window-local layout only; the split renderer loads on the first drag, menu action or a kept arrangement. */
export const splitChats = createStore<{
  tree?: SplitNode | undefined;
  /** The windows in reading order. */
  panes: string[];
  /** Temporarily show only the focused view, without changing the saved arrangement. */
  expanded?: boolean;
  /** Side panels of the windows that are not focused. */
  sides: Record<string, SideState>;
  dragging?: string | undefined;
  drop?: { pane: string; zone: DropZone; room: boolean } | undefined;
  /** The chat area's size, for the menus to know whether another window fits. */
  room: { w: number; h: number };
  render?: ((props: ChatLayoutProps) => ReactNode) | undefined;
}>({ panes: [], sides: {}, room: { w: 0, h: 0 } });

/** More than one window open: the side panels then live beside their windows, not at the page's edge. */
export const isSplit = (s: { panes: string[] }) => s.panes.length > 1;

export function savedSplit(): string | null {
  try {
    return localStorage.getItem(SPLIT_KEY);
  } catch {
    return null;
  }
}

/** What each window needs beside it for its open side panel. */
export function paneExtras(panes: string[], sideFor: (id: string) => SideState | undefined): Record<string, number> {
  return Object.fromEntries(panes.filter((id) => sideFor(id)?.panel).map((id) => [id, LAYOUT.panelMinW]));
}
