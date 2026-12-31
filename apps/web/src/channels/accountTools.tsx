import type { ChannelInfo } from "@apx/protocol";
import { newAccountLine } from "@apx/protocol/new-account";
import { Icons } from "@apx/ui";
import type { ReactNode } from "react";
import { openSetup } from "../data/channelSetup.ts";
import type { T } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { hasComments, isChannelKind, isRoomsKind, roomsOpenKey } from "./kinds.ts";

/** One of an account's own tools: the chat that sets it up, its rooms, its contacts, its settings. */
export type AccountTool = { key: string; label: string; icon: ReactNode; onSelect(): void };

/** An account's tools, as its header shows them beside its name (and its menu, where the header has no room). */
export function accountTools(channel: ChannelInfo, t: T, settingsLabel = t("ch.settings")): AccountTool[] {
  const kind = isChannelKind(channel.type) ? channel.type : undefined;
  if (!kind) return [];
  return [
    // An app only the owner writes on has nobody to answer.
    ...(newAccountLine(kind) === "owner"
      ? []
      : [
          {
            key: "setup",
            label: t("chs.setup"),
            icon: <Icons.Sparkles size={14} />,
            onSelect: () => void openSetup(channel.id),
          },
        ]),
    ...(isRoomsKind(kind)
      ? [
          {
            key: "rooms",
            label: t(roomsOpenKey(kind)),
            icon: hasComments(kind) ? <Icons.MessageCircle size={14} /> : <Icons.Hash size={14} />,
            onSelect: () => go.channelSettings(kind, channel.id, "rooms"),
          },
        ]
      : []),
    {
      key: "contacts",
      label: t("chs.contacts"),
      icon: <Icons.Users size={14} />,
      onSelect: () => go.channelSettings(kind, channel.id, "contacts"),
    },
    {
      key: "settings",
      label: settingsLabel,
      icon: <Icons.Settings size={14} />,
      onSelect: () => go.channelSettings(kind, channel.id, "account"),
    },
  ];
}
