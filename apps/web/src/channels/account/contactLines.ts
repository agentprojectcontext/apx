import type { ChannelBlock, Person, Thread } from "@apx/protocol";
import type { Blocked } from "../blocks.ts";
import type { Seen } from "./seen.ts";

/** How someone stands on the account: one word each, and with it what can be done about them. */
type Standing = "waiting" | "answered" | "blocked" | "wrote" | "owner";

/** One line of an account's contacts: someone on file, someone who only wrote in a room, or only a blocked address. */
export type ContactLine = {
  key: string;
  name: string;
  address: string | undefined;
  person: Person | undefined;
  /** Where they last wrote, when only that is known, and the name of that place. */
  seen: (Seen & { where: string }) | undefined;
  /** The block they are under, and every one that is theirs alone: lifting them lets this person in. */
  block: ChannelBlock | undefined;
  lifts: string[];
  chat: string | undefined;
  /** Their last message here, in private or in a room. */
  at: string | undefined;
  state: Standing;
};

/** The people an account lists: those on file with an address on it, and whoever wrote there and is not. */
export function accountPeople(persons: Person[], seen: Seen[], channel: string) {
  const onFile = persons.filter((p) => p.addresses.some((a) => a.channel === channel));
  const known = new Set(
    onFile.flatMap((p) => p.addresses.filter((a) => a.channel === channel).map((a) => a.external_id)),
  );
  return { onFile, wroteOnly: seen.filter((s) => !known.has(s.address)) };
}

export function contactLines({
  channel,
  email,
  persons,
  seen,
  blocked: { blocks, covers },
  threads,
}: {
  channel: string;
  /** The account is a mailbox, where an address may be everyone's at a domain. */
  email: boolean;
  persons: Person[];
  seen: Seen[];
  blocked: Blocked;
  threads: readonly Pick<Thread, "id" | "channel" | "title" | "updated_at">[];
}): ContactLine[] {
  const chats = new Map<string, { id: string; at: string }>();
  for (const th of threads)
    if (th.channel?.id === channel && th.channel.person_id)
      chats.set(th.channel.person_id, { id: th.id, at: th.updated_at });
  const titles = new Map(threads.map((th) => [th.id, th.title]));
  const wrote = new Map(seen.map((s) => [s.address, s]));
  const byId = new Map(blocks.map((b) => [b.id, b]));
  // A whole mail domain is a line of its own: letting one person in never opens it.
  const wide = (b: ChannelBlock) => email && b.address.startsWith("@");
  const latest = (...at: (string | undefined)[]) => at.filter(Boolean).sort().at(-1);
  const { onFile, wroteOnly } = accountPeople(persons, seen, channel);
  const standing = (p: Person, block: ChannelBlock | undefined): Standing =>
    p.role === "owner" ? "owner" : p.role === "blocked" || block ? "blocked" : p.unreviewed ? "waiting" : "answered";
  /** The blocks shown with their person. */
  const listed = new Set<string>();
  const out: ContactLine[] = onFile.map((p) => {
    const here = p.addresses.filter((a) => a.channel === channel).map((a) => a.external_id);
    const chat = chats.get(p.id);
    const under = here.map((a) => byId.get(covers[a] ?? "")).filter((b) => b !== undefined);
    // Blocked is every address of theirs here: with one still answered, the blocked one is a line apart.
    const block = under.length === here.length || p.role === "blocked" ? under[0] : undefined;
    const lifts = block ? under.filter((b) => !wide(b)).map((b) => b.id) : [];
    for (const id of lifts) listed.add(id);
    return {
      key: p.id,
      name: p.name,
      address: here[0],
      person: p,
      seen: undefined,
      block,
      lifts,
      chat: chat?.id,
      at: latest(chat?.at, ...here.map((a) => wrote.get(a)?.last_at)),
      state: standing(p, block),
    };
  });
  for (const s of wroteOnly)
    out.push({
      key: `seen:${s.address}`,
      name: s.name || s.address,
      address: s.address,
      person: undefined,
      seen: { ...s, where: titles.get(s.thread_id) ?? "" },
      block: undefined,
      lifts: [],
      chat: undefined,
      at: s.last_at,
      state: "wrote",
    });
  for (const b of blocks)
    if (!listed.has(b.id))
      out.push({
        key: `block:${b.id}`,
        name: b.name ?? b.address,
        address: b.address,
        person: undefined,
        seen: undefined,
        block: b,
        lifts: [b.id],
        chat: undefined,
        at: b.last_dropped_at,
        state: "blocked",
      });
  return out.sort(
    (a, b) =>
      Number(b.state === "owner") - Number(a.state === "owner") ||
      Number(a.state === "blocked") - Number(b.state === "blocked") ||
      (b.at ?? "").localeCompare(a.at ?? "") ||
      a.name.localeCompare(b.name),
  );
}
