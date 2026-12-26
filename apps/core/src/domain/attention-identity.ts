// Who a contact is for a connected service, from the chat they write in and never from what they or a model say: the
// address their messages come from, or the code the owner wrote on their card (DECISIONS.md#d-336).
import type { AttentionChoice, AttentionTool, ContactIdentity, Person, Thread } from "@apx/protocol";
import { accountHolder, codeFor } from "./attention-grants.ts";
import { ownerActsOn } from "./channels.ts";
import type { RunInput } from "./runs.ts";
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

type Asked = { input?: Pick<RunInput, "origin"> | undefined };

/** Who wrote what a turn answers; for the owner's answer to a card, who the turn that asked was answering. */
function sender(store: Store, run: Asked | undefined, depth = 0): { id: string | undefined } | undefined {
  const from = run?.input?.origin;
  if (from?.kind === "input_answer" && depth < 5) {
    const asked = store.inputs.get(from.input_id)?.run_id;
    return sender(store, asked ? store.runs.get(asked) : undefined, depth + 1);
  }
  if (!from) return undefined;
  if ("person_id" in from) return { id: from.person_id };
  return undefined;
}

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
  const from = sender(store, run);
  if (from && from.id !== person.id) return undefined;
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
export function answering(
  store: Store,
  person: { agent_id?: string | null | undefined; addresses: Person["addresses"] },
): string[] {
  if (person.agent_id) return [person.agent_id];
  const on = new Set(person.addresses.map((a) => a.channel));
  const accounts = store.settings.read("channels").filter((c) => on.has(c.id));
  return [...new Set(accounts.map((c) => c.contacts_agent_id ?? c.agent_id))];
}

/** Who holds the tools a person is answered with: their agents, and the accounts they write on. */
export const holdersFor = (store: Store, person: Parameters<typeof answering>[1]): string[] => [
  ...answering(store, person),
  ...new Set(person.addresses.map((a) => accountHolder(a.channel))),
];

/** Everything a tool needs to know of who is writing. */
export const identitiesOf = (c: AttentionChoice): ContactIdentity[] => [
  ...c.bind.map((b) => b.from),
  ...(c.proof ? [c.proof.from] : []),
];

/** The accounts an agent answers other people on: all who write there, or only someone given to it. */
export function accountsOf(store: Store, agent: string) {
  const own = store.persons.list().filter((p) => p.role === "contact" && p.agent_id === agent);
  const theirs = new Set(own.flatMap((p) => p.addresses.map((a) => a.channel)));
  return store.settings
    .read("channels")
    .filter((c) => (!c.owner_only && (c.contacts_agent_id ?? c.agent_id) === agent) || theirs.has(c.id));
}

/** How a tool goes on each of those accounts. */
export function accountsFor(
  accounts: ReadonlyArray<{ id: string; label: string; type: string }>,
  choice: AttentionChoice,
): AttentionTool["accounts"] {
  return accounts.map((c) => ({
    id: c.id,
    label: c.label,
    how: !identitiesOf(choice).every((from) => saysOn(c.type, from))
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
