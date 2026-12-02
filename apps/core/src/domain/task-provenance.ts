import type { Task } from "@apx/protocol";
import type { Store } from "./store.ts";

/** An agent passing on a contact's request carries outside text, not the owner's instructions. */
export function taskSide(t: Pick<Task, "created_by" | "person_id">): "owner" | "team" | "outside" {
  if (t.created_by === "owner") return "owner";
  return t.person_id ? "outside" : "team";
}

/** The creator's words, unless an agent rewrote an owner's task and the owner has not rewritten it since. */
export function asWritten(store: Store, t: Task): Task {
  if (t.created_by !== "owner") return t;
  const edit = store.tasks
    .events(t.id)
    .findLast((e) => e.op !== "create" && (Object.hasOwn(e.data, "title") || Object.hasOwn(e.data, "description")));
  return edit && edit.by !== "owner" && store.agents.get(edit.by) ? { ...t, created_by: edit.by } : t;
}
