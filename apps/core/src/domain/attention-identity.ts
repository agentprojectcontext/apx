// Who a contact is for a connected service, from the chat they write in and never from what they or a model say: the
// address their messages come from, or the code the owner wrote on their card (DECISIONS.md#d-331).
import type { AttentionChoice, AttentionTool, ContactIdentity, Person, Thread } from "@apx/protocol";
import { codeFor } from "./attention-grants.ts";
import { ownerActsOn } from "./channels.ts";
import type { Store } from "./store.ts";

/** Kinds of account that know people by phone number. */
const BY_PHONE: ReadonlySet<string> = new Set(["whatsapp", "signal", "sms", "imessage"]);

export type Writer = {
  person: Person;
  channel: string;
  /** The account's name, as the owner gave it. */
  label: string;
  type: string;
  address: string | undefined;
};

/** Who wrote what a turn answers, when it came from a channel. */
type Asked = { input?: { origin?: { kind: string; person_id?: string | undefined } | undefined } | undefined };

/**
 * The contact a private chat is with, as it stands now; none for the owner, a room or a chat of the app, nor when what
 * is being answered was written there by someone else.
 */
export function writerIn(store: Store, threadId: string, run?: Asked): Writer | undefined {
  const thread: Thread | undefined = store.threads.get(threadId);
  const ch = thread?.channel;
  if (!ch?.person_id || store.threads.context(threadId).room) return undefined;
  const person = store.persons.get(ch.person_id);
  const account = store.settings.read("channels").find((c) => c.id === ch.id);
  if (person?.role !== "contact" || !account) return undefined;
  const from = run?.input?.origin;
  if (from?.kind === "channel" && from.person_id !== person.id) return undefined;
  const here = person.addresses.filter((a) => a.channel === ch.id);
  // The address this chat goes to; with several and none that is it, nobody can say which one is writing.
  const address = (here.find((a) => a.external_id === ch.conversation) ?? (here.length === 1 ? here[0] : undefined))
    ?.external_id;
  return { person, channel: ch.id, label: account.label, type: account.type, address };
}

/** Whether the platform proves who sends: elsewhere a sender can be made up, so nothing of theirs is shown unasked. */
export const provenWriter = (w: Writer): boolean => ownerActsOn(w.type);

function phoneOf(w: Writer): string | undefined {
  if (!BY_PHONE.has(w.type) || !w.address) return undefined;
  const [number, host] = w.address.split("@");
  if (host !== undefined && host !== "s.whatsapp.net") return undefined;
  const digits = (number ?? "").replace(/[\s().-]/g, "").replace(/^\+/, "");
  return /^\d{6,16}$/.test(digits) ? digits : undefined;
}

/** Whether an account of this type can say it at all; a code is the owner's, so any can once it is on the card. */
const saysOn = (type: string, from: ContactIdentity): boolean => {
  if (from === "phone" || from === "phone_digits") return BY_PHONE.has(type);
  return from === "email" ? type === "email" : true;
};

/** The agents that answer a person, on any account they write from. */
export function answering(store: Store, person: Person): string[] {
  if (person.agent_id) return [person.agent_id];
  const on = new Set(person.addresses.map((a) => a.channel));
  const accounts = store.settings.read("channels").filter((c) => on.has(c.id));
  return [...new Set(accounts.map((c) => c.contacts_agent_id ?? c.agent_id))];
}

/** How a tool goes on each account its agent answers other people on. */
export function accountsFor(store: Store, agent: string, choice: AttentionChoice): AttentionTool["accounts"] {
  const own = store.persons.list().filter((p) => p.role === "contact" && p.agent_id === agent);
  const theirs = new Set(own.flatMap((p) => p.addresses.map((a) => a.channel)));
  return store.settings
    .read("channels")
    .filter((c) => (c.contacts_agent_id ?? c.agent_id) === agent || theirs.has(c.id))
    .map((c) => ({
      id: c.id,
      label: c.label,
      how: !choice.bind.every((b) => saysOn(c.type, b.from))
        ? "unknown"
        : choice.mode === "ask" || (choice.data === "own" && !ownerActsOn(c.type))
          ? "asks"
          : "alone",
    }));
}

/** What the service is told of who is writing; undefined when this chat does not say it. */
export function identityOf(store: Store, w: Writer, from: ContactIdentity): string | undefined {
  switch (from) {
    case "phone": {
      const digits = phoneOf(w);
      return digits && `+${digits}`;
    }
    case "phone_digits":
      return phoneOf(w);
    case "email":
      return w.type === "email" && w.address && /^[^\s<>@]+@[^\s<>@]+$/.test(w.address)
        ? w.address.toLowerCase()
        : undefined;
    case "address":
      return w.address || undefined;
    case "code":
      return (w.address && codeFor(store, w.person.id, w.channel, w.address)) || undefined;
  }
}
