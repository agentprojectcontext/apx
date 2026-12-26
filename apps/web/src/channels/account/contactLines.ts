import type { ChannelBlock, Person, Thread } from "@apx/protocol";
import { accountPeople, type Seen } from "./seen.ts";

/** How someone stands on the account: one word each, and with it what can be done about them. */
export type Standing = "waiting" | "answered" | "blocked" | "wrote" | "owner";

/** One line of an account's contacts: someone on file, someone who only wrote in a room, or only a blocked address. */
export type ContactLine = {
  key: string;
  name: string;
  address: string | undefined;
  person: Person | undefined;
  /** Where they last wrote, when only that is known, and the name of that place. */
  seen: (Seen & { where: string }) | undefined;
  block: ChannelBlock | undefined;
  chat: string | undefined;
  /** Their last message here, in private or in a room. */
  at: string | undefined;
  state: Standing;
};

export function contactLines({
  channel,
  persons,
  seen,
  blocks,
  threads,
}: {
  channel: string;
  persons: Person[];
  seen: Seen[];
  blocks: readonly ChannelBlock[];
  threads: readonly Pick<Thread, "id" | "channel" | "title" | "updated_at">[];
}): ContactLine[] {
  const chats = new Map<string, { id: string; at: string }>();
  for (const th of threads)
    if (th.channel?.id === channel && th.channel.person_id)
      chats.set(th.channel.person_id, { id: th.id, at: th.updated_at });
  const titles = new Map(threads.map((th) => [th.id, th.title]));
  const wrote = new Map(seen.map((s) => [s.address, s]));
  const blockOf = new Map(blocks.map((b) => [b.address, b]));
  const latest = (...at: (string | undefined)[]) => at.filter(Boolean).sort().at(-1);
  const { onFile, wroteOnly } = accountPeople(persons, seen, channel);
  const standing = (p: Person, block: ChannelBlock | undefined): Standing =>
    p.role === "owner" ? "owner" : p.role === "blocked" || block ? "blocked" : p.unreviewed ? "waiting" : "answered";
  const out: ContactLine[] = onFile.map((p) => {
    const here = p.addresses.filter((a) => a.channel === channel).map((a) => a.external_id);
    const chat = chats.get(p.id);
    const block = here.map((a) => blockOf.get(a)).find(Boolean);
    return {
      key: p.id,
      name: p.name,
      address: here[0],
      person: p,
      seen: undefined,
      block,
      chat: chat?.id,
      at: latest(chat?.at, ...here.map((a) => wrote.get(a)?.last_at)),
      state: standing(p, block),
    };
  });
  for (const s of wroteOnly) {
    const block = blockOf.get(s.address);
    out.push({
      key: `seen:${s.address}`,
      name: s.name || s.address,
      address: s.address,
      person: undefined,
      seen: { ...s, where: titles.get(s.thread_id) ?? "" },
      block,
      chat: undefined,
      at: s.last_at,
      state: block ? "blocked" : "wrote",
    });
  }
  const listed = new Set([
    ...onFile.flatMap((p) => p.addresses.filter((a) => a.channel === channel).map((a) => a.external_id)),
    ...wroteOnly.map((s) => s.address),
  ]);
  for (const b of blocks)
    if (!listed.has(b.address))
      out.push({
        key: `block:${b.id}`,
        name: b.name ?? b.address,
        address: b.address,
        person: undefined,
        seen: undefined,
        block: b,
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
