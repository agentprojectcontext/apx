// What a right click on a channel account offers, the same in the Channels screen and in the sidebar.
import type { ChannelInfo, Thread } from "@apx/protocol";
import { newAccountLine } from "@apx/protocol/new-account";
import { Icons, type MenuEntry } from "@apx/ui";
import { markAllRead } from "../data/actions.ts";
import { openSetup } from "../data/channelSetup.ts";
import { draftOf, saveChannel } from "../data/channels.ts";
import type { T } from "../i18n/index.ts";
import { unreadWhere } from "../inbox/groupThreads.ts";
import { go } from "../shell/nav.ts";
import { quickItem } from "../shell/quickItem.tsx";
import { askRemove } from "./account/removeAsk.ts";
import { accountName, accountWhere, appName } from "./accountName.ts";
import { hasComments, isChannelKind, roomsWord } from "./kinds.ts";

export function accountItems(
  channel: ChannelInfo,
  t: T,
  waiting: number,
  threads: Record<string, Thread>,
): MenuEntry[] {
  const unread = unreadWhere(threads, (thread) => thread.channel?.id === channel.id);
  const kind = isChannelKind(channel.type) ? channel.type : undefined;
  return [
    { label: t("nav.open"), icon: <Icons.MessageCircle />, onSelect: () => go.channel(channel.id) },
    quickItem("account", channel.id),
    ...(kind && newAccountLine(kind) !== "owner"
      ? [{ label: t("chs.setup"), icon: <Icons.Sparkles />, onSelect: () => void openSetup(channel.id) }]
      : []),
    ...(kind
      ? [
          {
            label: t("chs.menu.edit"),
            icon: <Icons.Pencil />,
            onSelect: () => go.channelSettings(kind, channel.id),
          },
          {
            label: t("chs.menu.contacts"),
            icon: <Icons.Users />,
            onSelect: () => go.channelSettings(kind, channel.id, "contacts"),
          },
          ...(waiting
            ? [
                {
                  label: t("chs.waiting", { n: waiting }),
                  icon: <Icons.Check />,
                  onSelect: () => go.channelSettings(kind, channel.id, "contacts"),
                },
              ]
            : []),
        ]
      : []),
    {
      label: t(channel.quiet ? "chs.menu.unquiet" : "chs.menu.quiet"),
      icon: channel.quiet ? <Icons.Bell /> : <Icons.BellOff />,
      onSelect: () => void saveChannel(channel.id, { ...draftOf(channel), quiet: !channel.quiet }),
    },
    {
      label: t(channel.enabled ? "chs.turnOff" : "chs.turnOn"),
      icon: <Icons.Power />,
      onSelect: () => void saveChannel(channel.id, { ...draftOf(channel), enabled: !channel.enabled }),
    },
    {
      label: t("inbox.markAllRead"),
      icon: <Icons.CheckCheck />,
      disabled: unread.length === 0,
      onSelect: () => markAllRead(unread),
    },
    ...(kind
      ? [
          { type: "separator" as const },
          {
            label: t("chs.menu.disconnect"),
            icon: <Icons.X />,
            danger: true,
            onSelect: () => {
              askRemove(channel.id);
              go.channelSettings(kind, channel.id);
            },
          },
        ]
      : []),
  ];
}

/** The account's line under its name: the number or bot it runs as and its rooms (its icon says the app). */
export function accountLine(channel: ChannelInfo, t: T): string {
  const rooms = hasComments(channel.type) ? 0 : (channel.rooms?.rooms.length ?? 0);
  const line = [
    accountWhere(channel, accountName(channel, t)),
    rooms ? t(`chs.${roomsWord(channel.type)}.${rooms === 1 ? "one" : "other"}`, { n: rooms }) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  // Named after its app with nothing else to say yet (still connecting): no line that repeats the name.
  const app = appName(channel, t);
  return line || (accountName(channel, t) === app ? "" : app);
}
