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
