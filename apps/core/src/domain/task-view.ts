// Which of the owner's lists an entry belongs to, and where an agent's task stands: read from what is stored, never kept
// (DECISIONS.md#d-323).
import type { Task } from "@apx/protocol";

type Entry = Omit<Task, "list" | "view">;

/**
 * Work was done on it, so it stays a task when nobody is assigned any more. What an agent only wrote about it (stages, a
 * line on where it stands) is not work: a saved idea stays one.
 */
const worked = (t: Entry): boolean =>
  t.status === "doing" || t.status === "review" || t.chats > 0 || Boolean(t.parent_id);

export function taskListOf(t: Entry): NonNullable<Task["list"]> {
  // Whatever it would become, what waits for the owner's yes is an idea until they give it.
  if (t.proposed) return "ideas";
  if (t.kind === "commitment") return "commitments";
  if (t.kind === "errand") return "errands";
  if (t.assignee || worked(t)) return "tasks";
  // A reminder with no agent is something the owner has to do; an errand is only what is done on the way.
  return t.due_at || t.remind_at || t.start_at ? "commitments" : "ideas";
}

export function taskViewOf(t: Entry, now = Date.now()): NonNullable<Task["view"]> {
  if (t.state !== "open") return "closed";
  if (t.paused_at) return "paused";
  if (t.proposed || t.awaits_owner || (t.status === "review" && !t.reviewer)) return "waiting";
  if (t.status === "doing" || t.status === "review") return "working";
  return t.start_at && Date.parse(t.start_at) > now ? "scheduled" : "queued";
}
