// People and their addresses on channels. The owner is the person with role "owner" (one, created on first use);
// who someone is on a channel is decided only by an exact address match, never by a name.
import {
  type Address,
  type AppointmentMode,
  type Person,
  PersonPerms,
  PersonRelation,
  type PersonRole,
} from "@apx/protocol";
import { type Selectable, sql } from "kysely";
import type { AddressesTable, PersonsTable } from "../db/schema.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";

export const OWNER_ID = "owner";
/** How an agent names the owner as whom to write to ("me" in message_contact). */
export const meansOwner = (to: string): boolean => /^(me|owner|yo|a mi|a mí)$/i.test(to.trim());

const toAddress = (r: Selectable<AddressesTable>): Address => ({
  id: r.id,
  person_id: r.person_id,
  channel: r.channel,
  external_id: r.external_id,
  ...opt("label", r.label),
});

/** The rights the owner set for them; anything unreadable meaning none (they follow the account). */
function permsOf(text: string | null): PersonPerms {
  try {
    return PersonPerms.parse(JSON.parse(text ?? "{}"));
  } catch {
    return {};
  }
}

/** The rights set after a change: a value sets one, null gives it back to the account, undefined keeps it. */
function permsAfter(cur: PersonPerms, change: PersonDetails["perms"]): PersonPerms {
  const next: Record<string, unknown> = { ...cur };
  for (const [k, v] of Object.entries(change ?? {})) {
    if (v === null) delete next[k];
    else if (v !== undefined) next[k] = v;
  }
  return PersonPerms.parse(next);
}

/** What the owner may change about a person besides name and role. */
export type PersonDetails = {
  note?: string | undefined;
  nickname?: string | undefined;
  relation?: PersonRelation | null | undefined;
  rules?: string | undefined;
  muted?: boolean | undefined;
  supervised?: boolean | undefined;
  perms?: { [K in keyof PersonPerms]?: PersonPerms[K] | null } | undefined;
  /** Who answers them instead of each account's contacts agent; null gives them back to the account's. */
  agent_id?: string | null | undefined;
};

/** Someone who wrote on a channel account: their address there, the name they last signed with, when and where. */
export type Seen = {
  address: string;
  name: string;
  last_at: string;
  thread_id: string;
  messages: number;
  person_id?: string;
};
/** Enough for a community's regulars; the rest wrote longest ago. */
const SEEN_LIMIT = 1000;

type Decision = Pick<Person, "role" | "muted" | "supervised" | "unreviewed" | "perms">;

/**
 * The stricter of two people's own rights: off when either set it off, on only when both set it on, else unset (it
 * follows the account, as it did for the one that never set it).
 */
function stricterRights(a: PersonPerms, b: PersonPerms): PersonPerms {
  const out: PersonPerms = {};
  for (const k of ["requests", "notes", "any_hour", "project_reading"] as const) {
    if (a[k] === false || b[k] === false) out[k] = false;
    else if (a[k] === true && b[k] === true) out[k] = true;
  }
  const [x, y] = [a.appointments, b.appointments];
  if (x === "off" || y === "off") out.appointments = "off";
  else if (x && y) out.appointments = APPOINTMENT_ORDER.indexOf(x) < APPOINTMENT_ORDER.indexOf(y) ? x : y;
  return out;
}

/** Appointment modes from the least a contact may do to the most. */
const APPOINTMENT_ORDER: readonly AppointmentMode[] = ["off", "note", "book"];

/**
 * How one person known as two is answered: what the owner decided about either (a stranger's defaults are no
 * decision), the stricter of each when they decided about both, so joining never answers anyone more than before.
 */
function stricter(a: Person, b: Person): Decision {
  const decided = [a, b].filter((p) => !p.unreviewed);
  const [first, second] = decided;
  if (!first) return a;
  if (!second) return first;
  const muted = first.muted || second.muted;
  return {
    role: first.role === "blocked" || second.role === "blocked" ? "blocked" : first.role,
    muted,
    // Silenced and supervised exclude each other: silenced answers less.
    supervised: !muted && (first.supervised || second.supervised),
    unreviewed: false,
    perms: stricterRights(first.perms, second.perms),
  };
}

export function personsRepo({ one, all, run, tx }: Sql) {
  const addressesOf = (id: string) =>
    all(qb.selectFrom("addresses").selectAll().where("person_id", "=", id).orderBy("created_at")).map(toAddress);
  const toPerson = (r: Selectable<PersonsTable>): Person => {
    const relation = PersonRelation.safeParse(r.relation);
    return {
      id: r.id,
      name: r.name,
      role: r.role as PersonRole,
      ...opt("note", r.note),
      ...opt("nickname", r.nickname),
      ...(relation.success ? { relation: relation.data } : {}),
      ...opt("rules", r.rules),
      muted: r.muted === 1,
      unreviewed: r.unreviewed === 1,
      supervised: r.supervised === 1,
      perms: permsOf(r.perms),
      ...opt("agent_id", r.agent_id),
      addresses: addressesOf(r.id),
      created_at: r.created_at,
    };
  };
  const repo = {
    list(): Person[] {
      return all(
        qb
          .selectFrom("persons")
          .selectAll()
          .orderBy((eb) => eb("role", "=", "owner"), "desc")
          .orderBy("name"),
      ).map(toPerson);
    },
    get(id: string): Person | undefined {
      const r = one(qb.selectFrom("persons").selectAll().where("id", "=", id));
      return r ? toPerson(r) : undefined;
    },
    /** The owner as a person, created the first time it is needed. */
    owner(name = "Owner"): Person {
      if (!repo.get(OWNER_ID)) {
        const at = now();
        run(qb.insertInto("persons").values({ id: OWNER_ID, name, role: "owner", created_at: at, updated_at: at }));
      }
      return repo.get(OWNER_ID) as Person;
    },
    /** `unreviewed`: someone who wrote first, kept silenced until the owner decides. */
    create(p: {
      name: string;
      role: Exclude<PersonRole, "owner">;
      note?: string | undefined;
      unreviewed?: boolean | undefined;
    }): Person {
      const id = newId("per");
      const at = now();
      const held = p.unreviewed ? 1 : 0;
      run(
        qb.insertInto("persons").values({
          id,
          name: p.name,
          role: p.role,
          note: p.note ?? null,
          muted: held,
          unreviewed: held,
          created_at: at,
          updated_at: at,
        }),
      );
      return repo.get(id) as Person;
    },
    update(id: string, p: { name?: string; role?: PersonRole } & PersonDetails): Person | undefined {
      const cur = repo.get(id);
      if (!cur) return undefined;
      // The owner's role never changes, and nobody else becomes the owner by an edit.
      const role = cur.role === "owner" ? "owner" : p.role === "owner" ? cur.role : (p.role ?? cur.role);
      // undefined keeps a field; "" (or null for the relation) clears it.
      const text = (next: string | undefined, prev: string | undefined) =>
        next === undefined ? (prev ?? null) : next || null;
      // Silenced and supervised are two ways of not answering on their own: turning one on turns the other off.
      const muted = p.muted ?? (p.supervised ? false : cur.muted);
      const supervised = p.supervised ?? (p.muted ? false : cur.supervised);
      const agentId = role === "owner" ? null : p.agent_id === undefined ? (cur.agent_id ?? null) : p.agent_id;
      const perms = permsAfter(cur.perms, p.perms);
      // A new assignment needs a new explicit decision, not the former agent's permission.
      if (
        perms.project_reading === true &&
        (!agentId || (agentId !== (cur.agent_id ?? null) && p.perms?.project_reading !== true))
      )
        perms.project_reading = false;
      run(
        qb
          .updateTable("persons")
          .set({
            name: p.name ?? cur.name,
            role,
            note: text(p.note, cur.note),
            nickname: text(p.nickname, cur.nickname),
            relation: p.relation === undefined ? (cur.relation ?? null) : p.relation,
            rules: text(p.rules, cur.rules),
            muted: muted ? 1 : 0,
            supervised: supervised ? 1 : 0,
            // Deciding whether they are answered (or who they are) is the owner's review; blocking and letting in is not.
            unreviewed:
              cur.unreviewed &&
              p.muted === undefined &&
              p.supervised === undefined &&
              (p.role === undefined || p.role === "blocked" || cur.role === "blocked")
                ? 1
                : 0,
            perms: JSON.stringify(perms),
            // The owner is answered by each account's own agent, never by one of their own.
            agent_id: agentId,
            updated_at: now(),
          })
          .where("id", "=", id),
      );
      return repo.get(id);
    },
    remove(id: string): boolean {
      if (id === OWNER_ID) return false;
      // Their commitments stay as plain tasks: no task keeps pointing at someone who is gone.
      return tx(() => {
        run(qb.updateTable("tasks").set({ person_id: null, owed_by: null }).where("person_id", "=", id));
        return run(qb.deleteFrom("persons").where("id", "=", id)) > 0;
      });
    },
    /** Who this channel address belongs to. */
    byAddress(channel: string, externalId: string): Person | undefined {
      const r = one(
        qb
          .selectFrom("addresses")
          .select("person_id")
          .where("channel", "=", channel)
          .where("external_id", "=", externalId),
      );
      return r ? repo.get(r.person_id) : undefined;
    },
    /**
     * Links an address to a person; an address belongs to one person only (relinking moves it, and its chat with it:
     * whoever writes from there is that person now, the owner included).
     */
    link(personId: string, a: { channel: string; external_id: string; label?: string | undefined }): Address {
      run(qb.deleteFrom("addresses").where("channel", "=", a.channel).where("external_id", "=", a.external_id));
      run(
        qb
          .updateTable("threads")
          .set({ person_id: personId })
          .where("channel", "=", a.channel)
          .where("conversation", "=", a.external_id)
          .where("person_id", "is not", null),
      );
      const id = newId("adr");
      run(
        qb.insertInto("addresses").values({
          id,
          person_id: personId,
          channel: a.channel,
          external_id: a.external_id,
          label: a.label ?? null,
          created_at: now(),
        }),
      );
      return toAddress(one(qb.selectFrom("addresses").selectAll().where("id", "=", id)) as Selectable<AddressesTable>);
    },
    /** An address written another way by its platform (a number given its country code): the same person under it. */
    readdress(channel: string, from: string, to: string): void {
      if (repo.byAddress(channel, to))
        run(qb.deleteFrom("addresses").where("channel", "=", channel).where("external_id", "=", from));
      else
        run(
          qb
            .updateTable("addresses")
            .set({ external_id: to })
            .where("channel", "=", channel)
            .where("external_id", "=", from),
        );
    },
    /** Every address known on a channel. */
    addressesOn(channel: string): string[] {
      return all(qb.selectFrom("addresses").select("external_id").where("channel", "=", channel)).map(
        (r) => r.external_id,
      );
    },
    /**
     * One person their platform knew under two addresses (a private id and the number it stands for): whoever has
     * `from` becomes whoever has `to` (the owner always stays), with their addresses, chats and commitments. What the
     * kept one lacks comes from the other; how they are answered is the owner's decision about either over a stranger's
     * defaults, and the stricter of the two when the owner decided about both. Nobody has `to`: `from`'s person takes
     * it too. False when nothing changed.
     */
    joinPeople(channel: string, from: string, to: string): boolean {
      return tx(() => {
        const a = repo.byAddress(channel, from);
        if (!a) return false;
        const b = repo.byAddress(channel, to);
        if (!b) {
          const label = a.addresses.find((x) => x.channel === channel && x.external_id === from)?.label;
          repo.link(a.id, { channel, external_id: to, label });
          return true;
        }
        if (a.id === b.id) return false;
        const [keep, gone] = a.role === "owner" ? [a, b] : [b, a];
        for (const table of ["addresses", "threads", "tasks", "suggestions", "channel_held"] as const)
          run(qb.updateTable(table).set({ person_id: keep.id }).where("person_id", "=", gone.id));
        // What they wrote is signed by the one person they are now.
        run(
          qb
            .updateTable("messages")
            .set({ author: sql<string>`json_set(author, '$.id', ${keep.id})` })
            .where("thread_id", "in", qb.selectFrom("threads").select("id").where("person_id", "=", keep.id))
            .where(sql<string>`json_extract(author, '$.id')`, "=", gone.id),
        );
        const decided = stricter(keep, gone);
        run(
          qb
            .updateTable("persons")
            .set({
              note: keep.note ?? gone.note ?? null,
              nickname: keep.nickname ?? gone.nickname ?? null,
              relation: keep.relation ?? gone.relation ?? null,
              rules: keep.rules ?? gone.rules ?? null,
              ...(keep.role === "owner"
                ? {}
                : {
                    role: decided.role,
                    muted: decided.muted ? 1 : 0,
                    supervised: decided.supervised ? 1 : 0,
                    unreviewed: decided.unreviewed ? 1 : 0,
                    perms: JSON.stringify(
                      keep.agent_id !== gone.agent_id && decided.perms.project_reading
                        ? { ...decided.perms, project_reading: false }
                        : decided.perms,
                    ),
                    agent_id: keep.agent_id ?? gone.agent_id ?? null,
                  }),
              updated_at: now(),
            })
            .where("id", "=", keep.id),
        );
        run(qb.deleteFrom("persons").where("id", "=", gone.id));
        return true;
      });
    },
    /**
     * "This account is mine": an address approved as someone else's becomes the owner's. Its chats on that channel
     * become the owner's own, and the person, left with no address, is removed (their commitments stay as tasks).
     */
    giveToOwner(addressId: string): boolean {
      return tx(() => {
        const a = one(qb.selectFrom("addresses").selectAll().where("id", "=", addressId));
        if (!a || a.person_id === OWNER_ID) return false;
        repo.owner();
        run(qb.updateTable("addresses").set({ person_id: OWNER_ID }).where("id", "=", addressId));
        run(
          qb
            .updateTable("threads")
            .set({ person_id: OWNER_ID })
            .where("channel", "=", a.channel)
            .where("person_id", "=", a.person_id),
        );
        if (!addressesOf(a.person_id).length) repo.remove(a.person_id);
        return true;
      });
    },
    /**
     * "This is not me": one of the owner's addresses becomes a new contact's, unreviewed (silenced until the owner
     * decides). With no other owner address on that channel, the owner's chats there go with it, as `giveToOwner`
     * brought them.
     */
    takeFromOwner(addressId: string, name: string): Person | undefined {
      return tx(() => {
        const a = one(qb.selectFrom("addresses").selectAll().where("id", "=", addressId));
        if (a?.person_id !== OWNER_ID) return undefined;
        const p = repo.create({ name, role: "contact", unreviewed: true });
        run(qb.updateTable("addresses").set({ person_id: p.id }).where("id", "=", addressId));
        const stays = addressesOf(OWNER_ID).some((x) => x.channel === a.channel);
        if (!stays)
          run(
            qb
              .updateTable("threads")
              .set({ person_id: p.id })
              .where("channel", "=", a.channel)
              .where("person_id", "=", OWNER_ID),
          );
        return repo.get(p.id);
      });
    },
    /**
     * Everyone who wrote on a channel account, in its rooms or in private, newest first. A room speaker with no person
     * on file signs as `<platform>:<address>`; one on file signs with their person id, read back to their address.
     */
    seenOn(channel: string, platform: string, limit = SEEN_LIMIT): Seen[] {
      const rows = all(
        qb
          .selectFrom("messages as m")
          .innerJoin("threads as t", "t.id", "m.thread_id")
          .where("t.channel", "=", channel)
          .where(sql<string>`json_extract(m.author, '$.kind')`, "=", "person")
          .groupBy(sql`json_extract(m.author, '$.id')`)
          // SQLite takes the bare columns from the row max() picked: the latest name and chat.
          .select([
            sql<string>`json_extract(m.author, '$.id')`.as("author"),
            sql<string>`max(m.created_at)`.as("last_at"),
            sql<string | null>`json_extract(m.author, '$.name')`.as("name"),
            "m.thread_id",
            sql<number>`count(*)`.as("messages"),
          ])
          .orderBy("last_at", "desc")
          .limit(limit),
      );
      const prefix = `${platform}:`;
      const byAddress = new Map<string, Seen>();
      for (const r of rows) {
        const address = r.author.startsWith(prefix)
          ? r.author.slice(prefix.length)
          : repo.get(r.author)?.addresses.find((x) => x.channel === channel)?.external_id;
        if (!address) continue;
        const was = byAddress.get(address);
        // Rows come newest first: a second one for the same address only adds its count.
        if (was) was.messages += r.messages;
        else
          byAddress.set(address, {
            address,
            name: r.name || address,
            last_at: r.last_at,
            thread_id: r.thread_id,
            messages: r.messages,
          });
      }
      return [...byAddress.values()].map((s) => {
        const id = repo.byAddress(channel, s.address)?.id;
        return id ? { ...s, person_id: id } : s;
      });
    },
    unlink(addressId: string): boolean {
      return run(qb.deleteFrom("addresses").where("id", "=", addressId)) > 0;
    },
    /** The owner's address on a channel, to reach them there. */
    ownerAddress(channel: string): Address | undefined {
      const r = one(
        qb
          .selectFrom("addresses")
          .selectAll()
          .where("person_id", "=", OWNER_ID)
          .where("channel", "=", channel)
          .orderBy("created_at")
          .limit(1),
      );
      return r ? toAddress(r) : undefined;
    },
  };
  return repo;
}
