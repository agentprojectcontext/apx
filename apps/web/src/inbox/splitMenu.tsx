// What a chat's menus offer about split view: open it beside the others, or take it out when it is already there.
import { Icons, type MenuEntry } from "@apx/ui";
import type { T } from "../i18n/index.ts";
import { closeChatBeside, openChatBeside } from "../lazy.ts";
import { activeChatPane } from "../shell/chatPaneIdentity.ts";
import { BREAKPOINTS } from "../shell/layout.ts";
import { nav, showsChat } from "../shell/nav.ts";
import { splitChats } from "../shell/splitChats.ts";
import { besideSpot } from "../shell/splitLayout.ts";

export function splitMenuItems(pane: string, t: T): MenuEntry[] {
  const active = showsChat(nav.get()) ? activeChatPane(nav.get()) : undefined;
  if (!active || window.innerWidth < BREAKPOINTS.compact) return [];
  const { tree, panes, room, expanded } = splitChats.get();
  const open = pane === active || panes.includes(pane);
  if (open)
    return !expanded && panes.length > 1 && panes.includes(pane)
      ? [{ label: t("chat.split.remove"), icon: <Icons.X />, onSelect: () => closeChatBeside(pane) }]
      : [];
  const el = document.querySelector<HTMLElement>(".chatpanes");
  const size = el ? { w: el.clientWidth, h: el.clientHeight } : room;
  return [
    {
      label: t("chat.split.open"),
      icon: <Icons.Columns2 />,
      // As many windows as stay readable; a side panel without room lies over its chat.
      disabled: !besideSpot(tree ?? { id: active }, pane, active, size),
      onSelect: () => openChatBeside(pane),
    },
  ];
}
