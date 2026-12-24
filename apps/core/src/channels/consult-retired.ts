// Accounts, rooms and contacts that could ask the super-agent before an agent had tools of its own for other people
// (DECISIONS.md#d-332). Read once at start as they were saved: a contact there leaves the owner a request instead,
// unless the owner had said no to that, and one notice names the accounts it changed.

import type { Db } from "../db/db.ts";
import type { Store } from "../domain/store.ts";
import { inlineName } from "../tools/result.ts";

const REF = "consult-retired";
const KEY = "audience_consult";
/** The apps where it could be allowed. */
const HAD_IT = new Set(["discord", "telegram", "whatsapp"]);

type Saved = Record<string, unknown>;
const object = (v: unknown): Saved => (v && typeof v === "object" && !Array.isArray(v) ? (v as Saved) : {});
const parsed = (text: unknown): unknown => {
  try {
    return JSON.parse(String(text ?? "null"));
  } catch {
    return undefined;
  }
};

export function retireConsult(store: Store, db: Db): void {
  store.tx(() => {
    const raw = store.settings.get("channels");
    const people = db.prepare("SELECT id, perms FROM persons WHERE perms LIKE ?").all(`%"${KEY}"%`) as Array<{
      id: string;
      perms: string;
    }>;
    if (!raw?.includes(`"${KEY}"`) && !people.length) return;
    const accounts = parsed(raw);
    const saved = Array.isArray(accounts) ? accounts.map(object) : [];
    /** Where the owner had said no to requests, and where they are taken from now on. */
    const refused = new Set(saved.flatMap((a) => (object(a.contacts).requests === false ? [String(a.id)] : [])));
    const opened = new Set(
      saved.flatMap((a) => (a[KEY] === true && object(a.contacts).requests === undefined ? [String(a.id)] : [])),
    );
    const taken = new Set(saved.flatMap((a) => (object(a.contacts).requests === true ? [String(a.id)] : [])));
    /** Where nothing kept a contact from the consult. */
    const could = new Set(
      saved.flatMap((a) =>
        HAD_IT.has(String(a.type)) && a[KEY] !== false && !refused.has(String(a.id)) ? [String(a.id)] : [],
      ),
    );
    const allowed = new Set<string>();
    const given = new Set<string>();
    for (const p of people) {
      const { [KEY]: had, ...perms } = object(parsed(p.perms));
      const rows = db.prepare("SELECT DISTINCT channel FROM addresses WHERE person_id = ?").all(p.id);
      const at = rows.map((a) => String(object(a).channel));
      if (had === true) {
        // Theirs alone holds on every account they write on: set only where it gives them nothing they had not.
        if (at.every((id) => could.has(id) || taken.has(id))) perms.requests ??= true;
        for (const id of at) allowed.add(id);
        if (perms.requests === true) for (const id of at) given.add(id);
        // Nor does it take from them what the owner said yes to on another account.
      } else if (had === false && at.some((id) => opened.has(id)) && !at.some((id) => taken.has(id)))
        perms.requests ??= false;
      db.prepare("UPDATE persons SET perms = ? WHERE id = ?").run(JSON.stringify(perms), p.id);
    }
    if (!Array.isArray(accounts)) return;
    const changed: string[] = [];
    let requests = false;
    const next = accounts.map((one) => {
      const { [KEY]: had, ...account } = object(one);
      const rooms = object(account.rooms);
      const list = Array.isArray(rooms.rooms) ? rooms.rooms.map(object) : [];
      const kept = list.map(({ [KEY]: _had, ...room }) => room);
      if (list.length) account.rooms = { ...rooms, rooms: kept };
      if (had === true) account.contacts = { requests: true, ...object(account.contacts) };
      const id = String(account.id);
      const used = had === true || (had !== false && (allowed.has(id) || list.some((r) => r[KEY] === true)));
      if (used && account.enabled !== false && HAD_IT.has(String(account.type))) {
        changed.push(inlineName(String(account.label ?? "") || id));
        requests ||= given.has(id) || object(account.contacts).requests === true;
      }
      return account;
    });
    store.settings.set("channels", JSON.stringify(next));
    if (changed.length) tell(store, changed, requests);
  });
}

function tell(store: Store, accounts: string[], requests: boolean): void {
  const en = store.settings.get("owner_language") === "en";
  const named = new Intl.ListFormat(en ? "en" : "es").format(accounts);
  store.notifications.add({
    kind: "channel",
    ref: REF,
    title: en ? "Your agents answer without the super-agent" : "Tus agentes atienden sin el superagente",
    body: en
      ? `${named}: they keep answering with what they know and what you let them use.${requests ? " What they cannot solve for a contact reaches you as a request." : ""} In a group they say they do not know. Give each agent what it needs under With other people.`
      : `${named}: siguen contestando con lo que saben y lo que les dejás usar.${requests ? " Lo que no puedan resolverle a un contacto te llega como pedido." : ""} En un grupo dicen que no lo saben. En Con otras personas le das a cada agente lo que necesita.`,
  });
}
