// A task APX left waiting for the owner only because nobody was working on it (task-stall.ts): once they write about it
// that notice has done its job, and whoever they wrote to says what comes next. See DECISIONS.md#d-343
import type { Task } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { manualTaskWait, taskWaiting } from "../domain/task-input-wait.ts";
import { STALL_BY } from "./home-news.ts";

type Hold = { at: string; by: string; on: boolean; note: string };

/** Each time the task began or stopped waiting for the owner, oldest first. */
const holdsOf = (store: Store, id: string): Hold[] =>
  store.tasks.events(id).flatMap((e) =>
    e.data.awaits_owner === undefined
      ? []
      : [
          {
            at: e.at,
            by: e.by,
            on: e.data.awaits_owner === true,
            note: typeof e.data.note === "string" ? e.data.note.trim() : "",
          },
        ],
  );

const isNotice = (h: Hold | undefined): h is Hold => Boolean(h?.on && h.by === STALL_BY && h.note);

/** The owner wrote about it: the notice goes. One that asks them something stays until that is answered. */
export function endStuckNotice(store: Store, id: string): void {
  const task = store.tasks.get(id);
  if (task?.state !== "open" || !task.awaits_owner) return;
  const waiting = taskWaiting(store, task);
  const last = holdsOf(store, id).at(-1);
  if (waiting.length !== 1 || waiting[0]?.kind !== "hold" || !isNotice(last) || last.note.endsWith("?")) return;
  store.tasks.change(id, { awaits_owner: manualTaskWait(store, task, false) }, "owner");
}

/** What that notice said, while nobody took the task up after the owner wrote about it. */
export function stuckNote(store: Store, task: Task): string | undefined {
  if (task.state !== "open" || task.awaits_owner || task.paused_at) return undefined;
  const [before, last] = holdsOf(store, task.id).slice(-2);
  if (!isNotice(before) || !last || last.on || last.by !== "owner") return undefined;
  const worked = store.threads
    .byTask(task.id)
    .some((t) => store.runs.list(t.id, 1).some((r) => !r.ended_at || r.started_at > last.at));
  return worked ? undefined : before.note;
}

/** When somebody else last settled what it waited for: its agent may be asked to go on again from then. */
export function settledAt(store: Store, task: Task): string {
  const holds = holdsOf(store, task.id);
  const settled = holds.findLast((h, i) => {
    const was = holds[i - 1];
    return !h.on && was?.on && was.by !== h.by && h.by !== STALL_BY && h.by !== task.assignee;
  });
  return settled?.at ?? "";
}
