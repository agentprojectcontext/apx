// Synced from apps/web/src/tasks/taskLists.ts by scripts/sync-design-assets.mjs.
// The two halves of the Tasks screen: what an agent keeps, and what the owner has pending (ideas, errands,
// commitments). Pure, so it is tested on its own (DECISIONS.md#d-326).

export const PENDING_LISTS = ["ideas", "errands", "commitments"] as const;
export type PendingList = (typeof PENDING_LISTS)[number];

/** What the lists read of a task: the panel's and the phone's have it. */
type Entry = {
  state: string;
  kind: string;
  activity_at: string;
  list?: string | undefined;
  view?: string | undefined;
  due_at?: string | undefined;
  remind_at?: string | undefined;
};

/** The core says the list; one from before it knew any is read by its kind. */
const listOf = (t: Entry) =>
  t.list ?? (t.kind === "errand" ? "errands" : t.kind === "commitment" ? "commitments" : "tasks");

// Moments sort as text; the locale's rules are slow on a phone.
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byActivity = (a: Entry, b: Entry) => order(b.activity_at, a.activity_at);
/** What waits for the owner first, then the latest to move. */
const byTurn = (a: Entry, b: Entry) => Number(b.view === "waiting") - Number(a.view === "waiting") || byActivity(a, b);
/** What is due first, then what has no date. */
const byDate = (a: Entry, b: Entry) =>
  order(a.due_at ?? a.remind_at ?? "9999", b.due_at ?? b.remind_at ?? "9999") || byActivity(a, b);

export function splitLists<T extends Entry>(
  all: readonly T[],
): {
  tasks: T[];
  pending: Record<PendingList, T[]>;
  pendingCount: number;
  /** Closed ones of each half, latest first. */
  closed: { tasks: T[]; pending: T[] };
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
export const agentKeeps = (t: Entry): boolean => listOf(t) === "tasks";
