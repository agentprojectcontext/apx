import type { Task, TaskEvent, Thread } from "@apx/protocol";
import { looksAgain } from "./taskStands.ts";

/** The one time fact beside a task's state: when it was proposed, started, delivered or closed (and how long it took). */
export type TaskMoment =
  | { key: "proposed"; at: string; by: string }
  | { key: "started" | "created" | "delivered"; at: string }
  | { key: "closed"; at: string; took: number };

export function taskMoment(
  task: Task,
  events: readonly TaskEvent[],
  sessions: readonly Thread[] = [],
  deliveredAt?: string,
): TaskMoment | undefined {
  const created = events.find((e) => e.op === "create");
  if (task.state !== "open") {
    const close = events.findLast((e) => e.op === "done" || e.op === "drop");
    if (!close) return undefined;
    const took = created ? Date.parse(close.at) - Date.parse(created.at) : 0;
    return { key: "closed", at: close.at, took: Math.max(0, took) };
  }
  if (task.proposed) {
    const at = events.findLast((e) => e.data.proposed === true)?.at ?? created?.at;
    return at ? { key: "proposed", at, by: task.proposed_by ?? created?.by ?? "" } : undefined;
  }
  if (task.status === "review") {
    const at = deliveredAt ?? events.findLast((e) => e.op === "move" && e.data.status === "review")?.at;
    if (at) return { key: "delivered", at };
  }
  const started = startedAt(events, sessions);
  if (started) return { key: "started", at: started };
  return created ? { key: "created", at: created.at } : undefined;
}

/** When its work began: it moved to be worked, or its first chat opened. */
const startedAt = (events: readonly TaskEvent[], sessions: readonly Thread[]): string | undefined =>
  [events.find((e) => e.op === "move" && e.data.status === "doing")?.at, ...sessions.map((s) => s.created_at)]
    .filter((x): x is string => Boolean(x))
    .sort()[0];

export type TaskDateKey = "created" | "starts" | "started" | "moved" | "next" | "reminder" | "due" | "ended";

/** The dates a task has, oldest kind first; only those it has. Without its events, what the task itself says. */
export function taskDates(
  task: Task,
  events: readonly TaskEvent[] = [],
  sessions: readonly Thread[] = [],
  now = Date.now(),
): { key: TaskDateKey; at: string }[] {
  const open = task.state === "open";
  const started = startedAt(events, sessions);
  const waits = open && !started && task.start_at && Date.parse(task.start_at) > now ? task.start_at : undefined;
  const ended = open ? undefined : (events.findLast((e) => e.op === "done" || e.op === "drop")?.at ?? task.activity_at);
  const all: [TaskDateKey, string | undefined][] = [
    ["created", task.created_at],
    ["starts", waits],
    ["started", started],
    ["moved", open ? task.activity_at : undefined],
    ["next", looksAgain(task, now)],
    ["reminder", open ? task.remind_at : undefined],
    ["due", task.due_at],
    ["ended", ended],
  ];
  return all.flatMap(([key, at]) => (at ? [{ key, at }] : []));
}
