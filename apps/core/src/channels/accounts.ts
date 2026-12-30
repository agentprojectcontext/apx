// A channel's accounts: how a new one is named and what it starts with, and the new ones not connected yet, which a
// restart drops (the panel closed while one was added). See DECISIONS.md#d-205

import { randomBytes } from "node:crypto";
import {
  CHANNEL_DEFAULTS,
  type ChannelInfo,
  ChannelRooms,
  type ChannelType,
  channelKindRules,
  NEW_ACCOUNT,
} from "@apx/protocol";
import { accountHolder, attentionGrants } from "../domain/attention-grants.ts";
import { forgetSetup } from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { CHANNEL_CATALOG } from "./catalog.ts";
import type { ChannelConfig } from "./types.ts";

type Saved = Pick<ChannelConfig, "id" | "type" | "label">;
const hex = (chars: number) =>
  randomBytes(Math.ceil(chars / 2))
    .toString("hex")
    .slice(0, chars);

/**
 * A new account's id: the app's name for the first one (as the setup and `apx channels add` make it), a random suffix
 * after it, never its number, address or token. A mailbox always gets one of its own: its signatures are kept by it.
 */
export function newAccountId(type: ChannelType, saved: readonly Pick<Saved, "id">[]): string {
  if (type === "email") return `email-${hex(24)}`;
  return saved.some((c) => c.id === type) ? `${type}-${hex(10)}` : type;
}

/** Why another account of `type` cannot be added, when it cannot: iMessage reads this Mac's one Messages. */
export function cannotAdd(type: ChannelType, saved: readonly Saved[], id?: string): string | undefined {
  if (type === "imessage" && saved.some((c) => c.type === "imessage" && c.id !== id))
    return "iMessage is one per Mac, and it is already set up: change it in its settings";
  return undefined;
}

/** The app's name, numbered from the second account of it on ("WhatsApp 2") so the list tells them apart. */
export function defaultLabel(type: ChannelType, id: string, saved: readonly Saved[]): string {
  const name = CHANNEL_CATALOG[type]?.label ?? type;
  const others = new Set(saved.filter((c) => c.type === type && c.id !== id).map((c) => c.label));
  if (!others.size) return name;
  let n = others.size + 1;
  while (others.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

/** What an account is called: the owner's name for it, else the one its app gives it, else the app. */
export const accountTitle = (c: Pick<ChannelInfo, "type" | "label" | "account_name">): string => {
  const app = CHANNEL_CATALOG[c.type]?.label ?? c.type;
  const own = c.label.trim();
  return own && own.toLowerCase() !== app.toLowerCase() && own.toLowerCase() !== c.type ? own : (c.account_name ?? app);
};

/** Someone new is kept for the owner to accept, with no answer and no code: mail lists them, as it always does. */
export const unanswered = (type: ChannelType): ChannelConfig["strangers"] =>
  channelKindRules(type).strangersListed ? "pair" : NEW_ACCOUNT.personal.strangers;

/**
 * What a new account starts with: the super-agent answers its owner, the defaults every channel has, and nobody else is
 * answered, nor sent a code, until the owner finishes it (finish.ts).
 */
export function newAccount(
  type: ChannelType,
  superAgent: string,
  o: Pick<ChannelConfig, "label" | "self_owner" | "email">,
): Omit<ChannelConfig, "id"> {
  const rules = channelKindRules(type);
  return {
    type,
    label: o.label,
    enabled: true,
    agent_id: superAgent,
    strangers: unanswered(type),
    ...(type === "instagram"
      ? {
          owner_only: true,
          rooms: ChannelRooms.parse({
            rooms: [
              { id: "comments", name: `${o.label.slice(0, 56)} · Comments`, mode: "always" },
              { id: "live_comments", name: `${o.label.slice(0, 56)} · Live`, mode: "read" },
              { id: "messages", name: `${o.label.slice(0, 56)} · DM`, mode: "read" },
            ],
            limits: { user_cooldown_s: 0 },
            rules:
              "Produce a short local draft for the current comment only, in its language. Include its #ID. Never claim to have sent it. Do not use other commenters' data. If unsure, mark for review.",
          }),
        }
      : {}),
    concurrency: rules.concurrency ?? CHANNEL_DEFAULTS.concurrency,
    owner_thread: rules.ownerThread ?? CHANNEL_DEFAULTS.owner_thread,
    research: NEW_ACCOUNT.research,
    contacts: { ...NEW_ACCOUNT.contacts },
    ...(o.self_owner !== undefined ? { self_owner: o.self_owner } : {}),
    ...(o.email ? { email: o.email } : {}),
  };
}

/** A saved account with what its kind fixes in place of what was saved (an email account never answers in Home). */
export function kindFixed<C extends Pick<ChannelConfig, "type" | "owner_thread" | "concurrency">>(c: C): C {
  const rules = channelKindRules(c.type);
  return {
    ...c,
    owner_thread: rules.ownerThread ?? c.owner_thread,
    concurrency: rules.concurrency ?? c.concurrency,
  };
}

const UNCONNECTED = "channels_unconnected";
/** New accounts the owner has not said whose they are and who answers yet (channels.finish). */
const UNFINISHED = "channels_unfinished";
type Marks = typeof UNCONNECTED | typeof UNFINISHED;

function marked(store: Store, key: Marks): string[] {
  try {
    const v = JSON.parse(store.settings.get(key) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function mark(store: Store, key: Marks, id: string): void {
  const ids = marked(store, key);
  if (!ids.includes(id)) store.settings.set(key, JSON.stringify([...ids, id]));
}
function unmark(store: Store, key: Marks, id: string): void {
  const ids = marked(store, key);
  if (ids.includes(id)) store.settings.set(key, JSON.stringify(ids.filter((x) => x !== id)));
}

/** A new account is kept only once it connects, and is the owner's to finish. */
export function addedUnconnected(store: Store, id: string): void {
  mark(store, UNCONNECTED, id);
  mark(store, UNFINISHED, id);
}

/** It connected (or the owner saved it as it is): it stays. */
export const keptConnected = (store: Store, id: string): void => unmark(store, UNCONNECTED, id);

export const isUnfinished = (store: Store, id: string): boolean => marked(store, UNFINISHED).includes(id);
/** Finished, or taken out: it never starts over. */
export const finished = (store: Store, id: string): void => unmark(store, UNFINISHED, id);

/** At boot: the new accounts that never connected, taken out of the saved channels (their sign-in is the caller's). */
export function dropUnconnected(store: Store): ChannelConfig[] {
  const ids = new Set(marked(store, UNCONNECTED));
  if (!ids.size) return [];
  const all = store.settings.read("channels");
  store.tx(() => {
    store.settings.write(
      "channels",
      all.filter((c) => !ids.has(c.id)),
    );
    store.settings.set(UNCONNECTED, "[]");
    for (const id of ids) {
      finished(store, id);
      attentionGrants(store).forget(accountHolder(id));
      forgetSetup(store, id);
    }
  });
  return all.filter((c) => ids.has(c.id));
}

/** Whether a settings change needs the channel started again (what its adapter is built with). */
export function restartsFor(a: Omit<ChannelConfig, "id">, b: Omit<ChannelConfig, "id">): boolean {
  // The rooms a bot listens to are part of its connection (Discord subscribes to server messages only with some).
  const rooms = (c: Omit<ChannelConfig, "id">) =>
    (c.rooms?.rooms ?? [])
      .map((r) => r.id)
      .sort()
      .join(",");
  return (
    a.type !== b.type ||
    a.enabled !== b.enabled ||
    Boolean(a.self_owner) !== Boolean(b.self_owner) ||
    rooms(a) !== rooms(b) ||
    JSON.stringify(a.email ?? null) !== JSON.stringify(b.email ?? null)
  );
}
