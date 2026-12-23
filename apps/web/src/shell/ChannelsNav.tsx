import { IconButton, Icons, NavItem } from "@apx/ui";
import { useMemo } from "react";
import { useAccountCounts } from "../channels/counts.ts";
import { markAllRead } from "../data/actions.ts";
import { useChannels } from "../data/channels.ts";
import { setPrefs, usePrefs } from "../data/prefs.ts";
import { useData } from "../data/state.ts";
import { useT } from "../i18n/index.ts";
import { unreadWhere } from "../inbox/groupThreads.ts";
import { soleFilter, useInboxFilter } from "../inbox/inboxFilter.ts";
import { ChannelNavRow } from "./ChannelNavRow.tsx";
import { go, useNav } from "./nav.ts";
import { SidebarSection } from "./SidebarSection.tsx";

/** Channels and, beside the row, every account: the most recently active first; a manual order lasts until newer activity arrives. */
export function ChannelsNav({ rail }: { rail: boolean }) {
  const t = useT();
  const channels = useChannels((s) => s.channels);
  const saved = usePrefs((s) => s.channelOrder);
  const orderAt = usePrefs((s) => s.channelOrderAt);
  const threads = useData((s) => s.threads);
  const view = useNav((s) => s.view);
  const ordered = useMemo(() => {
    const byId = new Map(channels.map((channel) => [channel.id, channel]));
    const ids = [...new Set([...saved, ...channels.map((channel) => channel.id)])];
    const lastActivity = new Map<string, string>();
    for (const thread of Object.values(threads))
      if (thread.channel && thread.updated_at > (lastActivity.get(thread.channel.id) ?? ""))
        lastActivity.set(thread.channel.id, thread.updated_at);
    const recent = (id: string) => {
      const at = lastActivity.get(id) ?? "";
      return at > orderAt ? at : "";
    };
    ids.sort((a, b) => recent(b).localeCompare(recent(a)));
    return ids.flatMap((id) => {
      const channel = byId.get(id);
      return channel ? [channel] : [];
    });
  }, [channels, saved, threads, orderAt]);
  const accountCounts = useAccountCounts();
  const counts = useMemo(() => new Map([...accountCounts].map(([id, c]) => [id, c.unread])), [accountCounts]);
  // An account opens the Inbox narrowed to it.
  const filtered = useInboxFilter((f) => {
    const sole = soleFilter(f);
    return sole?.kind === "accounts" ? sole.id : undefined;
  });
  const unreadIds = useMemo(() => unreadWhere(threads, (thread) => !!thread.channel), [threads]);
  const totalUnread = ordered.reduce((sum, channel) => sum + (counts.get(channel.id) ?? 0), 0);

  const move = (id: string, index: number) => {
    const ids = ordered.map((channel) => channel.id);
    const from = ids.indexOf(id);
    if (from < 0) return;
    ids.splice(from, 1);
    ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
    const channelOrderAt = Object.values(threads).reduce(
      (latest, thread) =>
        thread.channel && ids.includes(thread.channel.id) && thread.updated_at > latest ? thread.updated_at : latest,
      "",
    );
    setPrefs({ channelOrder: ids, channelOrderAt });
  };
  const order = ordered.map((channel) => channel.id);
  const row = (channel: (typeof ordered)[number]) => (
    <ChannelNavRow
      key={channel.id}
      channel={channel}
      order={order}
      count={counts.get(channel.id) ?? 0}
      waiting={accountCounts.get(channel.id)?.waiting ?? 0}
      onMove={move}
    />
  );
  const add = (
    <IconButton
      size="sm"
      className="sidebar__add"
      label={t("chs.new")}
      icon={<Icons.Plus size={14} />}
      onClick={() => go.newChannel()}
    />
  );
  return (
    <SidebarSection
      rail={rail}
      title={t("nav.channels")}
      action={add}
      icon={<Icons.Send size={16} />}
      count={ordered.length}
      active={view === "channel" || view === "channels" || (view === "inbox" && filtered !== undefined)}
      unread={totalUnread}
      menu={[
        {
          label: t("inbox.markAllRead"),
          icon: <Icons.CheckCheck />,
          disabled: unreadIds.length === 0,
          onSelect: () => markAllRead(unreadIds),
        },
      ]}
    >
      <NavItem
        className="channelsnav__manage"
        icon={<Icons.LayoutGrid />}
        label={t("nav.manageChannels")}
        active={view === "channels"}
        onClick={() => go.view("channels")}
      />
      <div className="channelsnav__shown">{ordered.map(row)}</div>
    </SidebarSection>
  );
}
