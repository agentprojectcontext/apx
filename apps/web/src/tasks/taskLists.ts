// The two halves of the Tasks screen: what an agent keeps, and what the owner has pending (ideas, errands,
// commitments). Pure, so it is tested on its own (DECISIONS.md#d-326).
import type { Task } from "@apx/protocol";

export const PENDING_LISTS = ["ideas", "errands", "commitments"] as const;
export type PendingList = (typeof PENDING_LISTS)[number];

/** The core says the list; one from before it knew any is read by its kind. */
const listOf = (t: Task) =>
  t.list ?? (t.kind === "errand" ? "errands" : t.kind === "commitment" ? "commitments" : "tasks");

const byActivity = (a: Task, b: Task) => b.activity_at.localeCompare(a.activity_at);
/** What waits for the owner first, then the latest to move. */
const byTurn = (a: Task, b: Task) => Number(b.view === "waiting") - Number(a.view === "waiting") || byActivity(a, b);
/** What is due first, then what has no date. */
const byDate = (a: Task, b: Task) =>
  (a.due_at ?? a.remind_at ?? "9999").localeCompare(b.due_at ?? b.remind_at ?? "9999") || byActivity(a, b);

export function splitLists(all: readonly Task[]): {
  tasks: Task[];
  pending: Record<PendingList, Task[]>;
  pendingCount: number;
  /** Closed ones of each half, latest first. */
  closed: { tasks: Task[]; pending: Task[] };
} {
  const open = all.filter((t) => t.state === "open");
  const closed = all.filter((t) => t.state !== "open").sort(byActivity);
  const pending = {
    ideas: open.filter((t) => listOf(t) === "ideas").sort(byActivity),
    errands: open.filter((t) => listOf(t) === "errands").sort(byDate),
    commitments: open.filter((t) => listOf(t) === "commitments").sort(byDate),
  };
  return {
    tasks: open.filter((t) => listOf(t) === "tasks").sort(byTurn),
    pending,
    pendingCount: PENDING_LISTS.reduce((n, l) => n + pending[l].length, 0),
    closed: {
      tasks: closed.filter((t) => listOf(t) === "tasks"),
      pending: closed.filter((t) => listOf(t) !== "tasks"),
    },
  };
}

/** Whether a task is read as progress (an agent keeps it) rather than as an entry of the owner's. */
export const agentKeeps = (t: Task): boolean => listOf(t) === "tasks";
