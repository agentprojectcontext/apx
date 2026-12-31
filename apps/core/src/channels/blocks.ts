// The owner's blocked list, applied where a channel hands something over: what a blocked person sends is dropped before
// anything is made of it (no contact, chat, notice, code, turn, file or memory) and nothing is answered. Only the owner
// changes the list. See DECISIONS.md#d-323
import type { ChannelBlock, Person } from "@apx/protocol";
import { setRole } from "../domain/blocked-tasks.ts";
import type { Origin } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import type { InternalCall } from "../rpc/internal.ts";
import { learnedKeys, type Sender, senderKeys, typedBlock } from "./block-keys.ts";
import { countryOf } from "./phone.ts";
import type { ChannelConfig } from "./types.ts";

type Account = Pick<ChannelConfig, "id" | "type">;

/** An address as the owner reads it: a WhatsApp number as a number. */
const shownAddress = (external: string) => external.replace(/^(\d+)@s\.whatsapp\.net$/, "+$1");
/** What one person is blocked by, never everyone at their domain. */
const personalKeys = (type: string, id: string) => senderKeys(type, { id }).filter((k) => !k.startsWith("domain:"));
/** Someone who wrote, by the id the app knows them by: digits are that id here, never a username. */
function seenBlock(type: string, id: string): ReturnType<typeof typedBlock> {
  const keys = personalKeys(type, id);
  return keys.length ? { address: shownAddress(id), keys } : { problem: `"${id}" cannot be blocked here` };
}

export function createBlocks(deps: {
  store: Store;
  log: Log;
  call: InternalCall;
  configs(): ChannelConfig[];
  /** The tray notice of someone's request to talk. */
  pairingRef(code: string): string;
}) {
  const { store, log } = deps;
  const blocks = store.channelBlocks;

  const isOwner = (channel: string, who: Sender) =>
    [who.id, ...(who.also ?? [])].some((id) => id && store.persons.byAddress(channel, id)?.role === "owner");

  /** The block this sender falls under; the owner's own addresses never do. */
  function match(cfg: Account, who: Sender): ChannelBlock | undefined {
    const found = blocks.match(cfg.id, senderKeys(cfg.type, who));
    return found && !isOwner(cfg.id, who) ? found : undefined;
  }

  /** Someone set to blocked before there was a list. A mailbox keeps such mail marked instead ("Never read"). */
  const markedBlocked = (cfg: Account, who: Sender) =>
    cfg.type !== "email" && store.persons.byAddress(cfg.id, who.id)?.role === "blocked";

  /** Whether what this sender sent is dropped; it counts as one more dropped, and nothing else of it is kept. */
  function drops(cfg: Account, who: Sender): boolean {
    const block = match(cfg, who);
    if (!block) return markedBlocked(cfg, who);
    blocks.dropped(block.id);
    const known = learnedKeys(cfg.type, who);
    if (known.some((k) => !blocks.match(cfg.id, [k]))) {
      blocks.learn(cfg.id, block.id, known);
      settle(cfg, block);
    }
    return true;
  }

  const addressesOn = (p: Person, channel: string) => p.addresses.filter((a) => a.channel === channel);
  /** A contact's address with the username it was labelled with, "Ana (@ana)". */
  const asSender = (a: Person["addresses"][number]): Sender => ({
    id: a.external_id,
    handle: /\(@([^\s()]+)\)$/.exec(a.label ?? "")?.[1],
  });
  const typeOf = (channel: string) => deps.configs().find((c) => c.id === channel)?.type;

  /** Whether an address is blocked, without counting anything. */
  function blocked(channel: string, who: string | Sender): boolean {
    const type = typeOf(channel);
    return Boolean(type && match({ id: channel, type }, typeof who === "string" ? { id: who } : who));
  }

  /** Whether the person whose message started a turn was blocked since: a room's chat is nobody's own. */
  function askerBlocked(origin: Origin | undefined): boolean {
    if (origin?.kind !== "channel" || origin.role === "owner") return false;
    const row = origin.source_message && store.channels.inbox.get(origin.channel, origin.source_message);
    if (row && blocked(origin.channel, row.payload.sender)) return true;
    return store.persons.get(origin.person_id)?.role === "blocked";
  }

  /** Whether nothing may go out in this contact's chat: they, or every address of theirs there, are blocked. */
  function silenced(thread: {
    channel?: { id: string; conversation: string; person_id?: string | undefined } | undefined;
  }): boolean {
    const ch = thread.channel;
    if (!ch?.person_id) return false;
    const person = store.persons.get(ch.person_id);
    if (!person || person.role === "owner") return false;
    if (person.role === "blocked" || blocked(ch.id, ch.conversation)) return true;
    const mine = addressesOn(person, ch.id);
    return mine.length > 0 && mine.every((a) => blocked(ch.id, a.external_id));
  }

  /** What was there of a person just blocked: their request closed, their chat stopped and archived, never deleted. */
  function settle(cfg: Account, block: ChannelBlock): void {
    const hit = (who: Sender) => match(cfg, who)?.id === block.id;
    const stop: string[] = [];
    store.tx(() => {
      for (const r of store.channels.pairing.open())
        if (r.channel === cfg.id && hit({ id: r.external_id, handle: /\(@([^\s()]+)\)$/.exec(r.name)?.[1] })) {
          store.channels.pairing.close(r.code, "denied");
          store.notifications.resolve("channel", deps.pairingRef(r.code));
        }
      for (const p of store.persons.list()) {
        if (p.role === "owner") continue;
        const theirs = addressesOn(p, cfg.id).filter((a) => hit(asSender(a)));
        if (!theirs.length) continue;
        blocks.learn(
          cfg.id,
          block.id,
          theirs.flatMap((a) => senderKeys(cfg.type, { id: a.external_id }).filter((k) => !k.startsWith("domain:"))),
        );
        const everywhere = p.addresses.every((a) => blocked(a.channel, a.external_id));
        if (everywhere && p.role !== "blocked") setRole(store, p.id, "blocked");
        const chats = store.threads.ofPerson(cfg.id, p.id).filter((t) => silenced(t));
        for (const t of chats) {
          stop.push(t.id);
          store.channels.held.clear(t.id);
          store.channels.outbox.withdrawThread(t.id, "they are blocked");
          for (const s of store.suggestions.pendingIn(t.id)) store.suggestions.decide(s.id, "discarded");
        }
        // What was drafted for them among a post's comments goes too; the post's chat stays, it is everyone's.
        if (theirs.length === addressesOn(p, cfg.id).length)
          for (const s of store.suggestions.list({ state: "pending", person: p.id, limit: 200 }))
            if (s.channel === cfg.id && store.suggestions.decide(s.id, "discarded"))
              store.notifications.resolve("channel", `suggestion:${s.id}`);
        const shown = chats.filter((t) => !t.archived).map((t) => t.id);
        store.notifications.dropThreads(chats.map((t) => t.id));
        blocks.keepArchived(block.id, shown);
        for (const id of shown) store.threads.arrange(id, { archived: true });
      }
      // What they sent and nobody read yet: told by who sent it, not by how the block is shown to the owner.
      for (const row of store.channels.inbox.unhandled(cfg.id))
        if (hit(row.payload.sender)) {
          blocks.learn(cfg.id, block.id, learnedKeys(cfg.type, row.payload.sender));
          store.channels.inbox.forget(row.id);
        }
    });
    for (const thread of stop)
      void deps
        .call("threads.cancel", { thread }, { actor: "human" })
        .catch((err: unknown) =>
          log.warn({ thread, err: errorMessage(err, 200) }, "a blocked contact's turn not stopped"),
        );
  }

  function add(channel: string, typed: string[], ids = false) {
    const cfg = deps.configs().find((c) => c.id === channel);
    if (!cfg) throw new Error(`no channel ${channel}`);
    // A number typed without its country code is read in the owner's country.
    const country = store.persons
      .owner()
      .addresses.map((a) => (/^(\+\d{6,15}|\d{6,15}@s\.whatsapp\.net)$/.test(a.external_id) ? a.external_id : ""))
      .map(countryOf)
      .find(Boolean);
    const added = new Map<string, ChannelBlock>();
    const refused: Array<{ address: string; reason: string }> = [];
    const mine = new Set(addressesOn(store.persons.owner(), cfg.id).flatMap((a) => senderKeys(cfg.type, asSender(a))));
    for (const text of [...new Set(typed.map((x) => x.trim()).filter(Boolean))]) {
      const t = ids ? seenBlock(cfg.type, text) : typedBlock(cfg.type, text, country);
      if ("problem" in t) refused.push({ address: text, reason: t.problem });
      else if (t.keys.some((k) => mine.has(k) && !k.startsWith("domain:")))
        refused.push({ address: text, reason: "this address is yours" });
      else {
        const block = blocks.add({ channel: cfg.id, address: t.address, keys: t.keys, name: nameFor(cfg, t.keys) });
        settle(cfg, block);
        added.set(block.id, block);
      }
    }
    return { blocks: [...added.values()], refused };
  }

  /** The name of the contact, or of who asked to talk, behind these keys. */
  function nameFor(cfg: Account, keys: string[]): string | undefined {
    if (keys.some((k) => k.startsWith("domain:"))) return undefined;
    const has = (who: Sender) => senderKeys(cfg.type, who).some((k) => keys.includes(k));
    return (
      store.persons.list().find((p) => p.role !== "owner" && addressesOn(p, cfg.id).some((a) => has(asSender(a))))
        ?.name ?? store.channels.pairing.open().find((r) => r.channel === cfg.id && has({ id: r.external_id }))?.name
    );
  }

  /** Lifts a block: the chats it archived come back and its people are contacts again. */
  function remove(id: string): boolean {
    const block = blocks.get(id);
    if (!block) return false;
    const type = typeOf(block.channel);
    return store.tx(() => {
      const theirs = type
        ? store.persons
            .list()
            .filter(
              (p) =>
                p.role === "blocked" &&
                addressesOn(p, block.channel).some((a) => match({ id: block.channel, type }, asSender(a))?.id === id),
            )
        : [];
      const chats = blocks.archived(id);
      blocks.remove(id);
      for (const p of theirs) setRole(store, p.id, "contact");
      for (const t of chats) if (store.threads.get(t)?.archived) store.threads.arrange(t, { archived: false });
      return true;
    });
  }

  /** The block each contact's address on an account falls under. */
  function covers(channel: string): Record<string, string> {
    const type = typeOf(channel);
    if (!type) return {};
    const found = store.persons.list().flatMap((p) =>
      addressesOn(p, channel).flatMap((a) => {
        const block = match({ id: channel, type }, asSender(a));
        return block ? [[a.external_id, block.id] as const] : [];
      }),
    );
    return Object.fromEntries(found);
  }

  /** A contact blocked on every account they are on, or let in again. */
  function person(id: string, on: boolean): Person {
    const p = store.persons.get(id);
    if (!p) throw new Error(`no person ${id}`);
    if (p.role === "owner") throw new Error("you cannot block yourself");
    const known = p.addresses.flatMap((a) => {
      const cfg = deps.configs().find((c) => c.id === a.channel);
      return cfg ? [{ cfg, id: a.external_id }] : [];
    });
    if (on) {
      for (const { cfg, id: address } of known) {
        const keys = personalKeys(cfg.type, address);
        settle(cfg, blocks.add({ channel: cfg.id, address: shownAddress(address), name: p.name, keys }));
      }
      return setRole(store, id, "blocked") as Person;
    }
    // Every address is let in or none: a domain's block is not this person's to lift.
    const found = known.flatMap(({ cfg, id: address }) => match(cfg, { id: address }) ?? []);
    const domain = found.find((b) => b.address.startsWith("@") && typeOf(b.channel) === "email");
    if (domain) throw new Error(`everyone at ${domain.address} is blocked: take that off the list first`);
    return store.tx(() => {
      for (const b of found) remove(b.id);
      // Lifting their block already made them a contact again, one still to be looked at if they were.
      const now = store.persons.get(id) as Person;
      return now.role === "blocked" ? (setRole(store, id, "contact") as Person) : now;
    });
  }

  /** People set to blocked before there was a list are put on it, so the owner sees them and can let them in. */
  function adopt(): void {
    for (const p of store.persons.list()) {
      if (p.role !== "blocked") continue;
      for (const a of p.addresses) {
        const cfg = deps.configs().find((c) => c.id === a.channel);
        if (!cfg || cfg.type === "email" || match(cfg, { id: a.external_id })) continue;
        settle(
          cfg,
          blocks.add({
            channel: cfg.id,
            address: shownAddress(a.external_id),
            name: p.name,
            keys: senderKeys(cfg.type, { id: a.external_id }),
          }),
        );
      }
    }
  }

  return { adopt, drops, blocked, askerBlocked, silenced, add, remove, person, covers, list: blocks.list };
}

export type Blocks = ReturnType<typeof createBlocks>;
