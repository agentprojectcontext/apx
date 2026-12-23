// A blocked person's commitments and requests stop asking for the owner, and do again once they are let in: nothing of
// the task itself changes. What is shown meanwhile is `store.tasks.shown`. See DECISIONS.md#d-323
import type { Person, PersonRole } from "@apx/protocol";
import type { Store } from "./store.ts";
import { noticeTaskWaiting } from "./task-attention.ts";

/** Everything open with one person: a page of the list is not all of it. */
const ALL = 10_000;

/** Gives a contact their role; becoming blocked, or not any more, quiets or brings back what is open with them. */
export function setRole(store: Store, id: string, role: PersonRole): Person | undefined {
  return store.tx(() => {
    const was = store.persons.get(id)?.role;
    const person = store.persons.update(id, { role });
    if (!person || (was === "blocked") === (person.role === "blocked")) return person;
    if (person.role !== "blocked") store.tasks.remindAgain(id);
    for (const t of store.tasks.list({ person: id, state: "open", limit: ALL })) {
      if (person.role === "blocked") {
        store.notifications.resolve("task", t.id);
        store.notifications.resolve("due", t.id);
      } else noticeTaskWaiting(store, { ...t, awaits_owner: false }, t.awaits_owner);
      store.tasks.announce(t.id);
    }
    return person;
  });
}
