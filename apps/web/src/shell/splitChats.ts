import type { ReactNode } from "react";
import { createStore } from "../data/createStore.ts";

export const CHAT_DRAG_TYPE = "application/x-apx-chat";
export type ChatLayoutProps = {
  active: string;
  wideHeader: boolean;
  compact: boolean;
  widths: ReturnType<typeof import("./useChatPaneWidths.ts").useChatPaneWidths>;
};

/** Window-local layout only; the split renderer loads on the first drag or menu action. */
export const splitChats = createStore<{
  panes: string[];
  dragging?: string | undefined;
  replaceTarget?: string | undefined;
  render?: ((props: ChatLayoutProps) => ReactNode) | undefined;
}>({ panes: [] });
