// What a contact may do stopped being set person by person in the app (DECISIONS.md#d-341-contacts). Read once at start: a yes of
// a person's own that all their accounts already give goes, so taking it from the account takes it from them too. No
// right is given, a no is never touched, and what each person may do on each account stays exactly as it was.
import type { PersonPerms } from "@apx/protocol";
import type { Store } from "../domain/store.ts";

const DONE = "contact_rights_settled";
const YES_NO = ["requests", "notes", "any_hour"] as const;

/** The person's own rights that say no more than every one of these accounts does. */
export function repeated(own: PersonPerms, accounts: readonly (PersonPerms | undefined)[]): (keyof PersonPerms)[] {
  if (!accounts.length) return [];
  return [
    ...YES_NO.filter((k) => own[k] === true && accounts.every((a) => a?.[k] === true)),
    // Only the most there is to give: a "note" of their own keeps them out of the calendar if the account books later.
    ...(own.appointments === "book" && accounts.every((a) => a?.appointments === "book")
      ? (["appointments"] as const)
      : []),
  ];
}

export function settleContactRights(store: Store): void {
  if (store.settings.get(DONE)) return;
  const saved = store.settings.read("channels");
  // Accounts there but not readable now are left alone, and this waits for a start that can read them.
  if (!saved.length && ![undefined, "[]"].includes(store.settings.get("channels"))) return;
  store.tx(() => {
    const accounts = saved.map((account) => {
      // "At any hour" with no hours says nothing today and would silently undo hours set later.
      if (account.hours || account.contacts?.any_hour === undefined) return account;
      const { any_hour: _said, ...contacts } = account.contacts;
      return { ...account, contacts };
    });
    store.settings.write("channels", accounts);
    for (const p of store.persons.list()) {
      const on = new Set(p.addresses.map((a) => a.channel));
      const drop = repeated(
        p.perms,
        accounts.filter((a) => on.has(a.id)).map((a) => a.contacts),
      );
      if (drop.length) store.persons.update(p.id, { perms: Object.fromEntries(drop.map((k) => [k, null])) });
    }
    store.settings.set(DONE, "1");
  });
}
