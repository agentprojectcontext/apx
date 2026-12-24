import type { ChannelHours, ChannelInfo, Person, RoomMode } from "@apx/protocol";
import type { AccountPane } from "../../shell/nav.ts";

/** Something set in the full settings that the simple ones do not show, and the part it is in. */
export type SimpleNote =
  | { kind: "waiting" | "own"; count: number; pane: AccountPane }
  | { kind: "boss"; agent: string; pane: AccountPane };

/** What makes the simple settings say less than the truth about who is answered and by whom. */
export function simpleNotes(
  channel: Pick<ChannelInfo, "id" | "agent_id" | "contacts_agent_id">,
  persons: readonly Person[],
  waiting: number,
  /** The super-agent, who answers the owner unless they chose somebody else. */
  boss: string | undefined,
): SimpleNote[] {
  const own = persons.filter(
    (p) =>
      p.role === "contact" &&
      p.addresses.some((a) => a.channel === channel.id) &&
      !p.unreviewed &&
      (p.agent_id !== undefined || p.muted || p.supervised === true || Boolean(p.rules)),
  ).length;
  const unread = persons.filter((p) => p.unreviewed && p.addresses.some((a) => a.channel === channel.id)).length;
  const wait = waiting + unread;
  return [
    ...(waiting ? [{ kind: "waiting" as const, count: wait, pane: "approvals" as const }] : []),
    ...(!waiting && unread ? [{ kind: "waiting" as const, count: wait, pane: "contacts" as const }] : []),
    ...(own ? [{ kind: "own" as const, count: own, pane: "contacts" as const }] : []),
    ...(boss && channel.agent_id !== boss
      ? [{ kind: "boss" as const, agent: channel.agent_id, pane: "behavior" as const }]
      : []),
  ];
}

/** The mode every listed place shares, to say it once. */
export function sharedMode(rooms: readonly { mode: RoomMode }[]): RoomMode | undefined {
  const first = rooms[0]?.mode;
  return first && rooms.every((r) => r.mode === first) ? first : undefined;
}

export const everyDay = (hours: ChannelHours): boolean => new Set(hours.days).size === 7;
