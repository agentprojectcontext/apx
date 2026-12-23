// Synced from apps/web/src/tasks/taskLists.ts by scripts/sync-design-assets.mjs.
// The Tasks screen's four lists and the one filter they and the search share. Pure, so it is tested on its own and the
// phone reads the same rules (DECISIONS.md#d-326).

export const TASK_LISTS = ["tasks", "errands", "ideas", "commitments"] as const;
export type TaskListId = (typeof TASK_LISTS)[number];

/** Where an entry is, in the owner's words: it is their turn, an agent is on it, they stopped it, or it ended. */
export const TASK_STANDS = ["pending", "working", "paused", "closed"] as const;
export type TaskStand = (typeof TASK_STANDS)[number];

/** `stand` "open": everything that has not ended, with the ended ones folded apart. */
export type TaskFilter = { stand: TaskStand | "open"; project?: string | undefined; agent?: string | undefined };
export const NO_FILTER: TaskFilter = { stand: "open" };

/** What the lists read of a task: the panel's and the phone's have it. */
type Entry = {
  title: string;
  state: string;
  kind: string;
  activity_at: string;
  list?: string | undefined;
  view?: string | undefined;
  outcome?: string | undefined;
  paused_at?: string | undefined;
  awaits_owner?: boolean | undefined;
  proposed?: boolean | undefined;
  due_at?: string | undefined;
  remind_at?: string | undefined;
  assignee?: string | undefined;
  summary?: string | undefined;
  goal?: string | undefined;
  description?: string | undefined;
  person_name?: string | undefined;
  tags?: readonly string[] | undefined;
};

/** The core says the list; one from before it knew any is read by its kind. */
export const listOf = (t: Entry): TaskListId =>
  TASK_LISTS.find((l) => l === t.list) ??
  (t.kind === "errand" ? "errands" : t.kind === "commitment" ? "commitments" : "tasks");

/**
 * An open idea, errand or commitment is always the owner's turn, stopped or not; a task only while it waits for them.
 * A core from before the views is read by what it had.
 */
export function standOf(t: Entry): TaskStand {
  if (t.state !== "open") return "closed";
  if (listOf(t) !== "tasks") return "pending";
  if (t.view ? t.view === "paused" : t.paused_at) return "paused";
  return (t.view ? t.view === "waiting" : t.awaits_owner || t.proposed) ? "pending" : "working";
}

/** Where one task stands, for its chip in a chat. */
export type TaskMark =
  | "waiting"
  | "paused"
  | "scheduled"
  | "queued"
  | "working"
  | "pending"
  | "done"
  | "dropped"
  | "expired";

export function markOf(t: Entry): TaskMark {
  if (t.state !== "open") return t.state === "done" ? "done" : t.outcome === "expired" ? "expired" : "dropped";
  const stand = standOf(t);
  if (stand === "paused") return "paused";
  if (stand === "pending") return listOf(t) === "tasks" ? "waiting" : "pending";
  return t.view === "scheduled" || t.view === "queued" ? t.view : "working";
}

/** The tasks an answer's steps read or changed, each once, in order. */
export const stepTasks = (parts: ReadonlyArray<{ type: string; task?: string | undefined }>): string[] => [
  ...new Set(parts.flatMap((p) => (p.type === "tool" && p.task ? [p.task] : []))),
];

/** The owner's own words an answer's steps handed to a task, as they went. */
export const wordsPassed = (parts: ReadonlyArray<{ type: string; passed?: string | undefined }>): string[] => [
  ...new Set(parts.flatMap((p) => (p.type === "tool" && p.passed ? [p.passed] : []))),
];

// Moments sort as text; the locale's rules are slow on a phone.
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byActivity = (a: Entry, b: Entry) => order(b.activity_at, a.activity_at);
/** What waits for the owner first, then the latest to move. */
const byTurn = (a: Entry, b: Entry) => Number(b.view === "waiting") - Number(a.view === "waiting") || byActivity(a, b);
/** What is due first, then what has no date. */
const byDate = (a: Entry, b: Entry) =>
  order(a.due_at ?? a.remind_at ?? "9999", b.due_at ?? b.remind_at ?? "9999") || byActivity(a, b);
const ORDER = { tasks: byTurn, errands: byDate, ideas: byActivity, commitments: byDate };

/** Lowercase and without accents, so "catalogo" finds "Catálogo". */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Whether every word typed is somewhere in what the entry says: its title, where it stands, its brief, who, tags. */
export function matchesWords(t: Entry, words: string): boolean {
  const wanted = plain(words).split(/\s+/).filter(Boolean);
  if (!wanted.length) return true;
  const said = plain(
    [t.title, t.summary, t.goal, t.description, t.person_name, ...(t.tags ?? [])].filter(Boolean).join("\n"),
  );
  return wanted.every((w) => said.includes(w));
}

type Lists<T> = Record<TaskListId, T[]>;
const perList = <T>(of: (list: TaskListId) => T[]): Lists<T> => ({
  tasks: of("tasks"),
  errands: of("errands"),
  ideas: of("ideas"),
  commitments: of("commitments"),
});

/**
 * The four lists as the filter and the words typed leave them. `folded`: the ended ones of each, latest first, while the
 * filter asks for what is open. `counts`: how many of the four each stand would show, whatever stand is picked.
 */
export function sortLists<T extends Entry>(
  all: readonly T[],
  filter: TaskFilter = NO_FILTER,
  words = "",
  inProject: (t: T, project: string) => boolean = () => true,
): { shown: Lists<T>; folded: Lists<T>; counts: Record<TaskStand | "open", number> } {
  const kept = all.filter(
    (t) =>
      (!filter.agent || t.assignee === filter.agent) &&
      (!filter.project || inProject(t, filter.project)) &&
      matchesWords(t, words),
  );
  const count = (stand: TaskStand) => kept.filter((t) => standOf(t) === stand).length;
  const counts = {
    pending: count("pending"),
    working: count("working"),
    paused: count("paused"),
    closed: count("closed"),
  };
  const of = (list: TaskListId, fits: (stand: TaskStand) => boolean) =>
    kept.filter((t) => listOf(t) === list && fits(standOf(t)));
  const { stand } = filter;
  return {
    shown: perList((l) =>
      stand === "open"
        ? of(l, (s) => s !== "closed").sort(ORDER[l])
        : of(l, (s) => s === stand).sort(stand === "closed" ? byActivity : ORDER[l]),
    ),
    folded: perList((l) => (stand === "open" ? of(l, (s) => s === "closed").sort(byActivity) : [])),
    counts: { ...counts, open: counts.pending + counts.working + counts.paused },
  };
}

/** Whether a task is read as progress (an agent keeps it) rather than as an entry of the owner's. */
export const agentKeeps = (t: Entry): boolean => listOf(t) === "tasks";
