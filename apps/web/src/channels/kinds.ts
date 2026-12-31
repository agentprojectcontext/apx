import type { ChannelInfo } from "@apx/protocol";
import type { MessageKey } from "../i18n/index.ts";

/**
 * The kinds of channel APX knows, in the order they are offered; `soon` ones cannot be connected yet. The list follows
 * what openclaw and hermes connect to.
 */
export const CHANNEL_KINDS = {
  telegram: { name: "channel.telegram.name", text: "channel.telegram.text", tone: "info", soon: false },
  whatsapp: { name: "channel.whatsapp.name", text: "channel.whatsapp.text", tone: "brand", soon: false },
  discord: { name: "channel.discord.name", text: "channel.discord.text", tone: "violet", soon: false },
  slack: { name: "channel.slack.name", text: "channel.slack.text", tone: "warning", soon: false },
  signal: { name: "channel.signal.name", text: "channel.signal.text", tone: "info", soon: false },
  imessage: { name: "channel.imessage.name", text: "channel.imessage.text", tone: "brand", soon: false },
  matrix: { name: "channel.matrix.name", text: "channel.matrix.text", tone: "neutral", soon: false },
  googlechat: { name: "channel.googlechat.name", text: "channel.googlechat.text", tone: "brand", soon: false },
  mattermost: { name: "channel.mattermost.name", text: "channel.mattermost.text", tone: "info", soon: false },
  email: { name: "channel.email.name", text: "channel.email.text", tone: "neutral", soon: false },
  sms: { name: "channel.sms.name", text: "channel.sms.text", tone: "danger", soon: false },
  ntfy: { name: "channel.ntfy.name", text: "channel.ntfy.text", tone: "brand", soon: false },
  nextcloud: { name: "channel.nextcloud.name", text: "channel.nextcloud.text", tone: "info", soon: false },
  irc: { name: "channel.irc.name", text: "channel.irc.text", tone: "neutral", soon: false },
  twitch: { name: "channel.twitch.name", text: "channel.twitch.text", tone: "violet", soon: false },
  instagram: { name: "channel.instagram.name", text: "channel.instagram.text", tone: "violet", soon: false },
  // These deliver only to a webhook: they need the public address (shown in their account settings, and in Settings › Devices).
  teams: { name: "channel.teams.name", text: "channel.teams.text", tone: "violet", soon: false },
  line: { name: "channel.line.name", text: "channel.line.text", tone: "brand", soon: false },
} as const satisfies Record<string, { name: MessageKey; text: MessageKey; tone: string; soon: boolean }>;

export type ChannelKind = keyof typeof CHANNEL_KINDS;
export const CHANNEL_KIND_IDS = Object.keys(CHANNEL_KINDS) as ChannelKind[];

export const isChannelKind = (v: string): v is ChannelKind => Object.hasOwn(CHANNEL_KINDS, v);

/** The kinds whose account lists rooms or groups the agent reads and may speak in. */
const ROOMS_KINDS = [
  "discord",
  "telegram",
  "whatsapp",
  "googlechat",
  "nextcloud",
  "irc",
  "twitch",
  "teams",
  "instagram",
  "line",
] as const;
export type RoomsKind = (typeof ROOMS_KINDS)[number];
export const isRoomsKind = (k: string): k is RoomsKind => (ROOMS_KINDS as readonly string[]).includes(k);

/** What the app's people call its shared places: WhatsApp's groups, Google Chat's spaces, and channels ("rooms") on Discord. */
export type RoomsWord = "groups" | "spaces" | "rooms";
const WORD: Readonly<Record<string, RoomsWord>> = {
  whatsapp: "groups",
  telegram: "groups",
  line: "groups",
  signal: "groups",
  nextcloud: "groups",
  googlechat: "spaces",
};
export const roomsWord = (kind: string): RoomsWord => WORD[kind] ?? "rooms";

const OPEN_KEY = {
  groups: "ch.groups.open",
  spaces: "ch.spaces.open",
  rooms: "ch.rooms.open",
} as const satisfies Record<RoomsWord, MessageKey>;
const ONE_KEY = { groups: "ch.card.group", spaces: "ch.card.space", rooms: "ch.card.room" } as const satisfies Record<
  RoomsWord,
  MessageKey
>;

/** Whether the account's public side is comments on its posts: each person has a chat, there are no rooms to list. */
export const hasComments = (kind: string): boolean => kind === "instagram";

/** The button to an account's rooms, in the app's word ("Groups", "Spaces", "Channels", "Comments"). */
export const roomsOpenKey = (kind: string): MessageKey =>
  hasComments(kind) ? "ch.comments.open" : OPEN_KEY[roomsWord(kind)];

/** One group's or room's chat, in the app's word ("Group", "Space", "Channel"). */
export const roomWord = (channel: ChannelInfo): MessageKey => ONE_KEY[roomsWord(channel.type)];
