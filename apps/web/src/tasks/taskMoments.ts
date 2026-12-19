import type { Task, TaskEvent, Thread } from "@apx/protocol";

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
  const moved = events.find((e) => e.op === "move" && e.data.status === "doing")?.at;
  const opened = sessions.map((s) => s.created_at).sort()[0];
  const started = [moved, opened].filter((x): x is string => Boolean(x)).sort()[0];
  if (started) return { key: "started", at: started };
  return created ? { key: "created", at: created.at } : undefined;
}

/** What the task waits on the owner for: the latest "waits for you" mark and the words that came with it. */
export function waitingAsk(task: Task, events: readonly TaskEvent[]): { at: string; text: string } | undefined {
  if (!task.awaits_owner || task.state !== "open") return undefined;
  const mark = events.findLast((e) => e.data.awaits_owner !== undefined);
  if (mark?.data.awaits_owner !== true) return undefined;
  return { at: mark.at, text: typeof mark.data.note === "string" ? mark.data.note.trim() : "" };
}
