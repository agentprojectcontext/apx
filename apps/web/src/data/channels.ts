// Channels the owner runs (channels.*), the people on them (contacts.*) and who waits for approval (pairing.*).
import type { ChannelInfo, NoticePrefs, OutboxItem, PairingRequest, Person, Thread } from "@apx/protocol";
import { t } from "../i18n/index.ts";
import { loadThread } from "./actions.ts";
import { client } from "./client.ts";
import { createStore, useSlice } from "./createStore.ts";
import { notify } from "./notices.ts";
import { data } from "./state.ts";

type State = {
  channels: ChannelInfo[];
  persons: Person[];
  pairing: PairingRequest[];
  outbox: OutboxItem[];
  notices: NoticePrefs | undefined;
  /** iMessage as tools on this Mac: whether this machine has it, and whether the owner turned it on. */
  imessage: { available: boolean; on: boolean } | undefined;
  ready: boolean;
};
const store = createStore<State>({
  channels: [],
  persons: [],
  pairing: [],
  outbox: [],
  notices: undefined,
  imessage: undefined,
  ready: false,
});

export const useChannels = <T>(select: (s: State) => T): T => useSlice(store, select);

/** The channel a pairing request came on, while it still waits. */
export const pairingChannel = (code: string) => store.get().pairing.find((r) => r.code === code)?.channel;

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function loadChannels(): Promise<void> {
  try {
    const [c, p, r, o, n, im] = await Promise.all([
      client.call("channels.list", {}),
      client.call("contacts.list", {}),
      client.call("pairing.list", {}),
      client.call("channels.outbox", { limit: 20 }),
      client.call("notices.get", {}),
      client.call("imessage.get", {}),
    ]);
    store.set({
      channels: c.channels,
      persons: p.persons,
      pairing: r.requests,
      outbox: o.items,
      notices: n,
      imessage: im,
      ready: true,
    });
  } catch (e) {
    store.set({ ready: true });
    notify(t("error.channels", { error: errText(e) }));
  }
}

export type ChannelDraft = {
  type?: ChannelInfo["type"];
  label?: string;
  agent_id: string;
  /** Who answers the contacts and rooms, when it is not `agent_id` (kept on every save, or it would be dropped). */
  contacts_agent_id?: string | undefined;
  enabled: boolean;
  strangers: ChannelInfo["strangers"];
  concurrency: ChannelInfo["concurrency"];
  owner_thread: ChannelInfo["owner_thread"];
  self_owner?: boolean | undefined;
  /** Discord: the server rooms it reads and may speak in (kept on every save, or they would be dropped). */
  rooms?: ChannelInfo["rooms"];
  /** Silence or an emoji for a message that needs no answer (kept on every save). */
  reactions?: ChannelInfo["reactions"];
  /** Who may have its rooms and contacts' chats search the web (kept on every save). */
  research?: ChannelInfo["research"];
  /** The sites that search reaches (kept on every save). */
  web_sites?: ChannelInfo["web_sites"] | undefined;
  /** When it answers contacts; none: at any hour (kept on every save). */
  hours?: ChannelInfo["hours"] | undefined;
  /** Its notices silenced (kept on every save). */
  quiet?: boolean | undefined;
  /** Email: the mailbox and its servers (kept on every save). */
  email?: ChannelInfo["email"];
  /** What its contacts' chats may do unless set for one of them (kept on every save). */
  contacts?: ChannelInfo["contacts"];
  /** How long an appointment its contacts book lasts (kept on every save). */
  appointment_minutes?: ChannelInfo["appointment_minutes"];
  /** The owner's notes and rules for everyone on it, and whether only the owner is answered (kept on every save). */
  knowledge?: string | undefined;
  rules?: string | undefined;
  owner_only?: boolean | undefined;
  /** Automatic answers to its contacts per hour (kept on every save). */
  limits?: ChannelInfo["limits"];
};

/** An account as it is now, outside a view. */
export const channelNow = (id: string): ChannelInfo | undefined => store.get().channels.find((c) => c.id === id);

/** What a save sends for an account as it is now: every setting it keeps, so a change of one drops none. */
export const draftOf = (c: ChannelInfo): ChannelDraft => ({
  label: c.label,
  agent_id: c.agent_id,
  contacts_agent_id: c.contacts_agent_id,
  enabled: c.enabled,
  strangers: c.strangers,
  concurrency: c.concurrency,
  owner_thread: c.owner_thread,
  ...(c.self_owner !== undefined ? { self_owner: c.self_owner } : {}),
  ...(c.rooms ? { rooms: c.rooms } : {}),
  reactions: c.reactions,
  research: c.research,
  ...(c.web_sites ? { web_sites: c.web_sites } : {}),
  hours: c.hours,
  ...(c.quiet ? { quiet: true } : {}),
  ...(c.email ? { email: c.email } : {}),
  ...(c.contacts ? { contacts: c.contacts } : {}),
  ...(c.appointment_minutes ? { appointment_minutes: c.appointment_minutes } : {}),
  ...(c.knowledge ? { knowledge: c.knowledge } : {}),
  ...(c.rules ? { rules: c.rules } : {}),
  ...(c.owner_only ? { owner_only: true } : {}),
  ...(c.limits ? { limits: c.limits } : {}),
});

const TYPES = [
  "telegram",
  "whatsapp",
  "discord",
  "slack",
  "matrix",
  "mattermost",
  "signal",
  "email",
  "imessage",
  "googlechat",
  "sms",
  "ntfy",
  "nextcloud",
  "irc",
  "twitch",
  "teams",
  "instagram",
  "line",
] as const satisfies readonly ChannelInfo["type"][];

/** What a change made elsewhere (channels/account/writes.ts) left. */
export const setChannels = (patch: Partial<Pick<State, "channels" | "imessage">>) => store.set(patch);

/** Saves a channel (and its token when one was typed); the core restarts it. */
export async function saveChannel(id: string, draft: ChannelDraft | null, token?: string): Promise<boolean> {
  // A setting shows changed at once; the core's answer confirms it (or a failure puts it back).
  const before = store.get().channels;
  if (draft && before.some((c) => c.id === id))
    store.set({ channels: before.map((c) => (c.id === id ? { ...c, ...draft } : c)) });
  try {
    const r = await client.call("channels.set", {
      id,
      channel: draft
        ? {
            type: before.find((c) => c.id === id)?.type ?? TYPES.find((k) => k === id) ?? "telegram",
            ...draft,
          }
        : null,
      ...(token ? { token } : {}),
    });
    store.set({ channels: r.channels });
    return true;
  } catch (e) {
    store.set({ channels: before });
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

export async function saveNotices(prefs: NoticePrefs): Promise<void> {
  try {
    store.set({ notices: await client.call("notices.set", prefs) });
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
}

/** What the channel view changes about a contact. */
export type ContactDraft = {
  name: string;
  nickname?: string;
  relation?: Person["relation"] | null;
  note?: string;
  rules?: string;
  muted?: boolean;
  supervised?: boolean;
  /** The rights set for this person: a value sets one, null gives it back to the account they write on. */
  perms?: { [K in keyof Person["perms"]]?: Person["perms"][K] | null };
  /** Who answers them instead of the account's contacts agent; null gives them back to the account's. */
  agent_id?: string | null;
};

export async function saveContact(id: string, draft: ContactDraft): Promise<boolean> {
  try {
    const p = await client.call("contacts.set", { id, ...draft });
    store.set((s) => ({ persons: s.persons.map((x) => (x.id === p.id ? p : x)) }));
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

/** The owner writes to the contact themselves, in that contact's chat. */
export async function sendDirect(thread: string, text: string): Promise<boolean> {
  try {
    await client.call("channels.send", { thread, text });
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

/** Asks the agent for the answer that failed once more: it goes out to them when it is ready. */
export async function answerAgain(thread: string): Promise<boolean> {
  try {
    await client.call("channels.answer_again", { thread });
    return true;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return false;
  }
}

/** Asks the channel again for a chat's files that never arrived; the messages update by themselves as they come. */
export async function recoverFiles(thread: string): Promise<void> {
  try {
    const r = await client.call("channels.recover", { thread });
    if (r.recovered.length) notify(t("ch.recover.done", { n: r.recovered.length, total: r.asked }), "info");
    else notify(t("ch.recover.none", { reason: r.reason ?? r.missing[0]?.reason ?? "" }));
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
  }
}

/**
 * A contact's chat on a channel, made empty when they have none yet, ready in the app to write in. Undefined (and a
 * notice) when it could not be opened.
 */
export async function openContactChat(person: string, channel: string): Promise<Thread | undefined> {
  try {
    const thread = await client.call("channels.open", { person, channel });
    data.set((s) => ({ threads: { ...s.threads, [thread.id]: thread } }));
    // Loaded before anything is sent in it: a load landing after the answer would put back an older list.
    await loadThread(thread.id);
    return thread;
  } catch (e) {
    notify(t("error.channels", { error: errText(e) }));
    return undefined;
  }
}

export type PresenceState = { online: boolean; last_seen?: string | undefined };

/** Who of a channel's contacts is online, by person id; empty when the channel does not tell (or is down). */
export async function loadPresence(channel: string): Promise<Record<string, PresenceState>> {
  try {
    const r = await client.call("channels.presence", { channel });
    return Object.fromEntries(r.people.map(({ person_id, ...p }) => [person_id, p]));
  } catch {
    return {};
  }
}
