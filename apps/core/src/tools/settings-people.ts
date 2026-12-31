// apx_settings, the people the owner talks to and how: contacts, channels and their stickers, the owner's own profile
// and when they are notified. A channel's sign-in and what its sealed chats may do stay the owner's (DECISIONS.md#d-138).
import { CHANNEL_DEFAULTS, type ChannelHours, type Person } from "@apx/protocol";
import { kindFixed } from "../channels/accounts.ts";
import { autoApproves } from "../channels/stickers.ts";
import { attentionGrants } from "../domain/attention-grants.ts";
import { holdersFor } from "../domain/attention-identity.ts";
import { contactBookings } from "../domain/contact-bookings.ts";
import { noticePrefs } from "../domain/notices.ts";
import { ownerIdentity, ownerTimeZone } from "../domain/owner.ts";
import type { Store } from "../domain/store.ts";
import { workOfferPrefs } from "../domain/work-offers.ts";
import { hoursText } from "./directory.ts";
import { inlineName } from "./result.ts";
import { merged, ownersField, type Params, type Setting, str } from "./settings-kit.ts";

const personOf = (p: Params, store: Store) => (typeof p.id === "string" ? store.persons.get(p.id) : undefined);

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** One line per contact with everything the owner edits on their card, and each address's id (contacts.claim). */
function contactLine(p: Person): string {
  const on = p.addresses.map((a) => `${a.channel} (${a.id})`).join(", ") || "no channel";
  const flags = [
    p.muted ? "silenced" : "",
    p.supervised ? "supervised" : "",
    p.agent_id ? `answered by agent ${p.agent_id}` : "",
    // Only what the owner set for this person; the rest follows the account they write on.
    ...Object.entries(p.perms).map(([k, on]) => `${on ? "may" : "may not"}: ${k}`),
  ].filter(Boolean);
  const bits = [
    p.role !== "contact" ? p.role : "",
    p.relation ?? "",
    p.nickname ? `nickname "${inlineName(p.nickname)}"` : "",
    `on ${on}`,
    ...flags,
  ].filter(Boolean);
  const text = [p.note ? `note: ${p.note}` : "", p.rules ? `rules: ${p.rules}` : ""].filter(Boolean).join("; ");
  return `- ${inlineName(p.name) || "someone"} [${p.id}] (${bits.join(", ")})${text ? ` ${text.slice(0, 600)}` : ""}`;
}

const SHOWN_CONTACTS = 100;

/** The owner's own record or one of their addresses: who the owner is stays on their card (DECISIONS.md#d-144). */
const ownersOwn = (p: Params, store: Store) =>
  personOf(p, store)?.role === "owner" ||
  store.persons.list().some((x) => x.role === "owner" && x.addresses.some((a) => a.id === p.address));

/** A contact changes like a message to them; making someone the owner, or the owner someone else, keeps its card. */
const contactAsks = (p: Params, { store }: { store: Store }) => {
  const cur = personOf(p, store);
  // Opening a project to a contact shares it like a document grant: the owner's card even in Total (DECISIONS.md#d-263).
  const opensProject = (p.perms as { project_reading?: unknown } | undefined)?.project_reading === true;
  // An agent or an account with tools for other people starts answering this one: whom it serves is the owner's to say.
  const serving = (who: Partial<Person> | undefined) =>
    !who || who.muted || who.supervised || who.unreviewed || who.role === "blocked"
      ? []
      : holdersFor(store, { agent_id: who.agent_id, addresses: who.addresses ?? [] }).filter(
          (a) => attentionGrants(store).of(a).length > 0,
        );
  const before = serving(cur);
  const after = {
    ...cur,
    ...(p as Partial<Person>),
    agent_id: (p.agent_id === undefined ? cur?.agent_id : p.agent_id) as string | undefined,
  };
  const serves = serving({ ...after, unreviewed: false }).some((a) => !before.includes(a));
  return ownersOwn(p, store) || (p.role === "owner" && cur?.role !== "owner") || opensProject || serves
    ? "card"
    : "untrusted";
};

const channelsOf = (store: Store) => store.settings.read("channels").map(kindFixed);
type Channel = ReturnType<typeof channelsOf>[number];
const channelOf = (store: Store, id: unknown) => channelsOf(store).find((c) => c.id === id);
/** A channel's settings without its id, as channels.set takes them. */
const channelNow = (store: Store, id: unknown): Params | undefined => {
  const ch = channelOf(store, id);
  if (!ch) return undefined;
  const { id: _, ...rest } = ch;
  return rest;
};

function channelLine(store: Store, c: Channel): string {
  const rooms = (c.rooms?.rooms ?? []).map((r) => `#${inlineName(r.name || r.id)} (${r.mode})`).join(", ");
  const bits = [
    c.type,
    c.enabled ? "on" : "off",
    `owner's messages: ${c.owner_thread === "own" ? "its own chat" : "Home"}`,
    `answered by ${inlineName(store.agents.get(c.agent_id)?.name ?? c.agent_id)}`,
    ...(c.contacts_agent_id && c.contacts_agent_id !== c.agent_id
      ? [`contacts answered by ${inlineName(store.agents.get(c.contacts_agent_id)?.name ?? c.contacts_agent_id)}`]
      : []),
    `strangers: ${c.strangers}`,
    `reactions: ${(c.reactions ?? CHANNEL_DEFAULTS.reactions) ? "on" : "off"}`,
    `research: ${c.research ?? CHANNEL_DEFAULTS.research}`,
    c.hours ? `hours ${hoursText(c.hours)}` : "any hour",
    ...(c.quiet ? ["notices silenced"] : []),
    ...Object.entries(c.contacts ?? {})
      .filter(([, on]) => on)
      .map(([k]) => `contacts may: ${k}`),
    c.owner_only ? "answers only the owner" : "",
    c.knowledge?.trim() ? "has notes for everyone on it" : "",
    c.rules?.trim() ? "has rules for everyone on it" : "",
    limitsText(c.limits ?? CHANNEL_DEFAULTS.limits),
  ].filter(Boolean);
  return `- ${inlineName(c.label ?? c.id)} [${c.id}] (${bits.join(", ")})${rooms ? `; rooms: ${rooms}` : ""}`;
}

/** Its caps on automatic answers to contacts, as the agent reads them. */
const limitsText = (l: { per_contact_hour: number; per_account_hour: number }) =>
  `up to ${l.per_contact_hour} answers per contact an hour${l.per_account_hour ? `, ${l.per_account_hour} in all` : ""}`;

/** A channel's hours as the owner reads them on the card; none: back to any hour. */
const hoursWords = (v: unknown, { store }: { store: Store }) =>
  v
    ? `Answers contacts ${hoursText(v as ChannelHours)} (${ownerTimeZone(store) ?? "this computer's time zone"}); outside them they wait until the hours begin`
    : "Answers contacts at any hour";

const LETS_IN = "who may reach them is theirs to open, in Channels";
const SIGN_IN = "it carries the channel's sign-in, which the owner types in Channels";

/** A contact's right as the owner reads it on the card: theirs on or off, or back to what the account says. */
const right =
  (on: string, off: string, account: string) =>
  (v: unknown): string =>
    v === null ? account : v ? on : off;
const RIGHT_WORDS = {
  "perms.any_hour": right("Answered at any hour", "Waits for the hours like everyone", "Hours as the account says"),
  "perms.appointments": (v: unknown) =>
    v === null
      ? "Appointments as the account says"
      : v === "book"
        ? "Books appointments on your calendar"
        : v === "note"
          ? "Notes appointments for you to confirm"
          : "May not ask for appointments",
  "perms.requests": right("May leave requests", "May not leave requests", "Requests as the account says"),
  "perms.notes": right("Answered from your notes", "Not answered from your notes", "Your notes as the account says"),
  "perms.project_reading": right(
    "Answered from their agent's project and the documents you referenced there",
    "Not answered from their agent's project",
    "No reading of their agent's project",
  ),
};

const stickerOf = (p: Params, store: Store) => (typeof p.id === "string" ? store.stickers.get(p.id) : undefined);

/** One line per kept sticker: what it means, how often it came and was sent, and whether the agent may send it. */
const stickerLine = (s: {
  id: string;
  meaning?: string;
  hint?: string;
  seen: number;
  sent: number;
  blocked: boolean;
  pending: boolean;
  adult: boolean;
}) => {
  const state = s.blocked ? ", you may not send it" : s.pending ? ", waits for the owner's OK" : "";
  const name = s.meaning ? `"${inlineName(s.meaning)}"` : "not named yet";
  return `- [${s.id}] ${name}${s.hint ? ` ${s.hint}` : ""}${s.adult ? " (18+)" : ""} (arrived ${s.seen}, sent ${s.sent}${state})`;
};

export const PEOPLE: Readonly<Record<string, Setting>> = {
  "contacts.list": {
    does: "the contacts with what the owner edits on their card (query narrows by name, nickname or note)",
    read: (p, { store }) => {
      const q = fold(str(p.query).trim());
      const all = store.persons
        .list()
        .filter((x) => x.role !== "owner")
        .filter((x) => !q || [x.name, x.nickname ?? "", x.note ?? ""].some((t) => fold(t).includes(q)));
      if (!all.length) return q ? `no contact matches "${str(p.query)}".` : "no contacts yet.";
      const lines = all.slice(0, SHOWN_CONTACTS).map(contactLine);
      if (all.length > SHOWN_CONTACTS)
        lines.push(`…and ${all.length - SHOWN_CONTACTS} more: narrow it with params.query.`);
      return lines.join("\n");
    },
  },
  "contacts.set": {
    does: "change a contact (id and only what changes: note says who they are, rules how to answer them, perms {appointments off|note|book, requests, notes, any_hour, project_reading true or false} for this person only (project_reading: read-only reading of their assigned agent's project, never set by an account), null to follow the account they write on, agent_id the agent that answers them instead of each account's, null for the account's) or add one",
    asks: contactAsks,
    says: (p, { store }) => {
      const cur = personOf(p, store);
      return cur ? `Change the contact ${inlineName(cur.name)}` : `Add the contact ${inlineName(str(p.name))}`;
    },
    now: (p, { store }) => personOf(p, store),
    words: RIGHT_WORDS,
    keep: (p, { store }) => {
      const cur = personOf(p, store);
      return cur && p.name === undefined ? { ...p, name: cur.name } : p;
    },
    shows: (r) => contactLine(r as Person),
  },
  "contacts.bookings": {
    does: "appointments contacts booked on the owner's calendar from their chat, coming ones first (person narrows, past true adds ended and canceled)",
    read: (p, { store }) => {
      const list = contactBookings(store).list(new Date(), {
        person: typeof p.person === "string" ? p.person : undefined,
        past: p.past === true,
      });
      if (!list.length) return "no appointments booked by contacts.";
      const tz = ownerTimeZone(store);
      return list
        .slice(0, 30)
        .map((b) => {
          const who = store.persons.get(b.person_id)?.name ?? b.person_id;
          return `${b.id} · ${inlineName(who)} · ${new Date(b.start).toLocaleString("en", { timeZone: tz })} · ${b.state}${b.canceled_by ? ` by ${b.canceled_by}` : ""}`;
        })
        .join("\n");
    },
  },
  "contacts.cancel_booking": {
    does: "cancel an appointment a contact booked (id from contacts.bookings): it leaves the calendar and the contact is told, unless tell false",
    asks: "always",
    says: (p, { store }) => {
      const b = typeof p.id === "string" ? contactBookings(store).get(p.id) : undefined;
      const who = b ? (store.persons.get(b.person_id)?.name ?? "") : "";
      return who ? `Cancel the appointment ${inlineName(who)} booked` : "Cancel an appointment a contact booked";
    },
  },
  "contacts.remove": {
    does: "forget a contact (id), or only one of their addresses (address)",
    asks: (p, { store }) => (ownersOwn(p, store) ? "card" : "untrusted"),
    says: (p, { store }) => {
      const cur = personOf(p, store);
      return cur ? `Forget the contact ${inlineName(cur.name)}` : "Forget an address of a contact";
    },
  },
  "contacts.address": {
    does: "add an address (a phone, a username) on a channel to a contact (person), or to the owner with no person",
    asks: (p) => (typeof p.person === "string" ? "untrusted" : "card"),
    named: ["channel", "address", "person"],
    says: (p, { store }) => {
      const who = typeof p.person === "string" ? store.persons.get(p.person) : undefined;
      const on = inlineName(channelOf(store, p.channel)?.label ?? str(p.channel));
      return `Add ${str(p.address)} on ${on} to ${who ? `the contact ${inlineName(who.name)}` : "you"}`;
    },
    shows: (r) => contactLine(r as Person),
  },
  "contacts.never_read": {
    does: "an email account stops reading a contact (scope address) or everyone at their domain (scope domain); the contact is blocked, their card and chat kept; reading them again is the owner's",
    asks: "card",
    named: ["person", "channel"],
    refuse: (p) => (p.undo === true ? `reading them again stays the owner's: ${LETS_IN}` : undefined),
    says: (p, { store }) => {
      const who = typeof p.person === "string" ? store.persons.get(p.person) : undefined;
      const address = who?.addresses.find((a) => a.channel === p.channel)?.external_id ?? "";
      const what = p.scope === "domain" ? `everything from @${address.split("@")[1] ?? ""}` : address || "this sender";
      return `Never read ${inlineName(what)} on ${inlineName(channelOf(store, p.channel)?.label ?? str(p.channel))} again`;
    },
  },
  "contacts.claim": {
    does: "the owner takes an address of a contact as their own (address: its id, as contacts.list shows it)",
    asks: "card",
    named: ["address"],
    says: (p, { store }) => {
      const from = store.persons.list().find((x) => x.addresses.some((a) => a.id === p.address));
      const a = from?.addresses.find((x) => x.id === p.address);
      return a && from
        ? `Take ${a.channel} ${a.external_id}, now ${inlineName(from.name)}'s, as your own address`
        : "Take an address as your own";
    },
  },
  "channels.list": {
    does: "each channel with who answers it, strangers, reactions, research, hours and rooms",
    read: (_p, { store }) =>
      channelsOf(store)
        .map((c) => channelLine(store, c))
        .join("\n") || "no channels set up.",
  },
  "channels.set": {
    does: "change a channel already set up (id, and under channel only what changes: label, owner_thread home|own (home only when the super-agent answers it; email is always own), agent_id (who answers the owner), contacts_agent_id (who answers its contacts and rooms), strangers, rooms, hours when it answers contacts {days 0 = Sunday, from, to HH:MM in the owner's time zone} or null for any hour, contacts {appointments off|note|book (book: on your Google Calendar, inside hours), requests, notes, any_hour} what every contact may do unless set for one, appointment_minutes 15|30|45|60 how long a booked one lasts, knowledge and rules the owner's notes and rules for everyone on it, owner_only true answers only the owner (turning it off is the owner's), limits {per_contact_hour, per_account_hour 0 = no cap}, quiet true to silence its notices…); its sign-in, mail account, research and web_sites stay the owner's. To set up how an account answers people (tools, what it knows, web, comments) use channel_setup and channel_propose instead: one card with everything",
    asks: "card",
    says: (p, { store }) => {
      const now = channelNow(store, p.id);
      const ch = (p.channel ?? {}) as Params;
      const only = (at: Params | undefined, was: Params | undefined) => at?.owner_only === true && !was?.owner_only;
      return [
        `Change the channel ${inlineName(channelOf(store, p.id)?.label ?? str(p.id))}`,
        only(ch, now) ? ": from now on it answers only you, and nobody else who writes" : "",
        only(ch.rooms as Params, now?.rooms as Params) ? ": in its groups it answers only you from now on" : "",
        (ch.rooms as Params | undefined)?.comments_alone === true && !(now?.rooms as Params | undefined)?.comments_alone
          ? ": it publishes its replies to comments without showing you first"
          : "",
      ].join("");
    },
    refuse: (p, { store }) => {
      const now = channelNow(store, p.id);
      if (!now) return `no channel "${str(p.id)}": a new one is connected with channels.add`;
      if (p.token !== undefined) return `token stays the owner's: ${SIGN_IN}`;
      if (p.channel === null)
        return "removing a channel stays the owner's (its sign-in goes with it): enabled: false turns it off";
      const ch = (p.channel ?? {}) as Params;
      const reopens = (at: unknown, was: unknown) =>
        (was as Params | undefined)?.owner_only === true &&
        (at as Params | undefined)?.owner_only !== undefined &&
        (at as Params).owner_only !== true;
      if (reopens(ch, now) || reopens(ch.rooms && { owner_only: false, ...(ch.rooms as Params) }, now.rooms))
        return `answering other people again stays the owner's: ${LETS_IN}`;
      return (
        ownersField(ch, now, "type", "a channel is one app; another one is a new channel") ??
        ownersField(ch, now, "email", SIGN_IN) ??
        ownersField(ch, now, "web_sites", "which sites it may look at for other people is theirs, in Channels") ??
        ownersField(ch, now, "research", "what a channel's sealed chats may do stays the owner's (DECISIONS.md#d-059)")
      );
    },
    now: (p, { store }) => {
      const channel = channelNow(store, p.id);
      return channel ? { id: p.id, channel } : undefined;
    },
    words: { "channel.hours": hoursWords },
    keep: (p, { store }) => {
      if (!p.channel || typeof p.channel !== "object") return p;
      // hours: null is "any hour": the channel is saved without them.
      const { hours, ...channel } = merged(channelNow(store, p.id), p.channel as Params);
      return { ...p, channel: hours === null ? channel : { ...channel, ...(hours ? { hours } : {}) } };
    },
    shows: () => "saved; channels.list shows it now",
  },
  "imessage.set": {
    does: "turn the iMessage channel on or off (on), on a Mac that lets APX read Messages",
    says: (p) => `Turn iMessage ${p.on ? "on" : "off"}`,
    now: (_p, { store }) => ({ on: store.settings.read("imessage").on }),
  },
  "owner.get": {
    does: "the owner's own profile: name, how to call them, about, language, time zone",
    read: (_p, { store }) => {
      const o = ownerIdentity(store);
      return [
        `name: ${inlineName(o.name) || "(none)"}`,
        `call them: ${inlineName(o.call_me) || "(by their name)"}`,
        `language: ${o.language}`,
        `time zone: ${o.timezone || "this computer's"}`,
        `about: ${o.about || "(none)"}`,
      ].join("\n");
    },
  },
  "owner.set": {
    does: "change the owner's own profile (only what changes: name, call_me, about, language, timezone)",
    says: () => "Change your profile",
    now: (_p, { store }) => ownerIdentity(store),
    keep: (p, { store }) => merged(ownerIdentity(store), p),
  },
  "notices.get": {
    does: "when the owner is notified: quiet hours, daily budget, gaps between notices, the channel they reach",
    read: (_p, { store }) =>
      Object.entries(noticePrefs(store))
        .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
        .join("\n"),
  },
  "notices.set": {
    does: 'change when the owner is notified (only what changes: quiet_from/quiet_to, budget_per_day, channel: a channel id or "none" for the app only…)',
    says: () => "Change when you are notified",
    now: (_p, { store }) => noticePrefs(store),
    keep: (p, { store }) => merged(noticePrefs(store), p),
  },
  "offers.prefs": {
    does: "whether work apart from Home the owner did not ask for (a session, a project's task) is asked on a card, always started or done in the chat, per kind",
    read: (_p, { store }) =>
      Object.entries(workOfferPrefs(store))
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n"),
  },
  "offers.set_prefs": {
    does: 'change it per kind (session, task): "ask" (the card; "ask me again"), "start" or "here"',
    says: () => "Change how work apart from Home is asked",
    // Always start lets the agent begin work apart unasked: the owner's card, never the agent's own say-so.
    asks: (p) => (p.session === "start" || p.task === "start" ? "card" : undefined),
    now: (_p, { store }) => workOfferPrefs(store),
    keep: (p, { store }) => merged(workOfferPrefs(store), p),
  },
  "stickers.list": {
    does: "the stickers kept from a channel type (platform: whatsapp or telegram), what each means and if you may send it",
    read: (p, { store }) =>
      `New stickers ${autoApproves(store) ? "are yours to use as they come" : "wait for the owner's OK"}.\n` +
        store.stickers
          .list(String(p.platform ?? ""))
          .slice(0, 100)
          .map(stickerLine)
          .join("\n") || "no stickers kept there yet.",
  },
  "stickers.set": {
    does: "say what a sticker means (id, meaning), or approve it (blocked false) or block it (blocked true)",
    asks: "untrusted",
    says: (p, { store }) => `Change the sticker ${inlineName(stickerOf(p, store)?.meaning ?? str(p.id))}`,
    named: ["id"],
    now: (p, { store }) => {
      const cur = stickerOf(p, store);
      return cur && { meaning: cur.meaning ?? "", blocked: cur.blocked };
    },
    shows: (r) => stickerLine(r as Parameters<typeof stickerLine>[0]),
  },
  "stickers.auto": {
    does: "whether new stickers are yours to use as they come (on), or each waits for the owner's OK; 18+ always waits",
    says: (p) => (p.on ? "Use new stickers as they come" : "Ask me before using each new sticker"),
    now: (_p, { store }) => ({ on: autoApproves(store) }),
  },
  "stickers.remove": {
    does: "forget a sticker and its file (id); if someone sends it again it is kept again",
    asks: "untrusted",
    says: (p, { store }) => `Forget the sticker ${inlineName(stickerOf(p, store)?.meaning ?? str(p.id))}`,
    named: ["id"],
  },
};
