import type { ChannelInfo, Person } from "@apx/protocol";
import { Icons, Tooltip } from "@apx/ui";
import type { ReactNode } from "react";
import { useChannels } from "../data/channels.ts";
import { type MessageKey, useT } from "../i18n/index.ts";

/** Something set for a contact or an account, shown as a small mark with its words on hover. */
export type Flag = { key: string; icon: ReactNode; label: string };

type Rights = NonNullable<ChannelInfo["contacts"]>;

/** What of the owner's reaches a chat: their calendar, the appointments they are sent, their notes. */
const reachOf = (rights: Rights | Person["perms"]): Array<{ key: string; icon: ReactNode; label: MessageKey }> => [
  ...(rights.appointments === "book"
    ? [{ key: "appointments", icon: <Icons.Calendar size={12} />, label: "ch.flag.books" as const }]
    : rights.appointments === "note"
      ? [{ key: "appointments", icon: <Icons.Calendar size={12} />, label: "ch.flag.appointments" as const }]
      : []),
  ...(rights.notes ? [{ key: "notes", icon: <Icons.BookOpen size={12} />, label: "ch.flag.notes" as const }] : []),
];

/** What an account sets for everyone on it, as the same small marks: who it answers, when, and what reaches its chats. */
export function useAccountFlags(channel: ChannelInfo | undefined): Flag[] {
  const t = useT();
  if (!channel) return [];
  const quiet = channel.quiet
    ? [{ key: "quiet", icon: <Icons.BellOff size={12} />, label: t("ch.acctFlag.quiet") }]
    : [];
  // Nobody else is answered: what reaches their chats does not apply.
  if (channel.owner_only)
    return [{ key: "owner_only", icon: <Icons.Lock size={12} />, label: t("ch.acctFlag.ownerOnly") }, ...quiet];
  return [
    ...quiet,
    ...(channel.hours && !channel.contacts?.any_hour
      ? [{ key: "hours", icon: <Icons.Clock size={12} />, label: t("ch.acctFlag.hours") }]
      : []),
    ...(channel.rules?.trim()
      ? [{ key: "rules", icon: <Icons.FileText size={12} />, label: t("ch.acctFlag.rules") }]
      : []),
    ...reachOf(channel.contacts ?? {}).map((f) => ({ ...f, label: t(f.label) })),
  ];
}

export function ContactFlags({ flags, className }: { flags: Flag[]; className?: string }) {
  if (!flags.length) return null;
  return (
    <span className={className ? `chan__flags ${className}` : "chan__flags"}>
      {flags.map((f) => (
        <Tooltip key={f.key} content={f.label}>
          <span className="chan__flag" role="img" aria-label={f.label}>
            {f.icon}
          </span>
        </Tooltip>
      ))}
    </span>
  );
}

/** What is set for a contact, as small marks: silenced, rules of their own, and what of the owner's reaches it. */
export function useContactFlags(person: Person | undefined, channelId: string): Flag[] {
  const t = useT();
  const defaults = useChannels((s) => s.channels.find((c) => c.id === channelId)?.contacts);
  if (!person) return [];
  // What their chat may do on this account: what is set for them, else what the account sets.
  const rights = { ...defaults, ...person.perms };
  return [
    // Someone who wrote first stays silenced until the owner reviews them.
    ...(person.muted
      ? [
          {
            key: "muted",
            icon: <Icons.BellOff size={12} />,
            label: t(person.unreviewed ? "ch.unreviewed" : "ch.muted"),
          },
        ]
      : []),
    ...(person.supervised ? [{ key: "supervised", icon: <Icons.Eye size={12} />, label: t("ch.supervised") }] : []),
    ...(person.rules?.trim() ? [{ key: "rules", icon: <Icons.FileText size={12} />, label: t("ch.flag.rules") }] : []),
    ...reachOf(rights).map((f) => ({ ...f, label: t(f.label) })),
    ...(rights.project_reading
      ? [{ key: "project_reading", icon: <Icons.Folder size={12} />, label: t("ch.flag.project") }]
      : []),
  ];
}
