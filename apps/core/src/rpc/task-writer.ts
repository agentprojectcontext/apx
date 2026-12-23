// Who may change a task, and what its agent keeping its plan or stages says about it: shared by tasks.* handlers.
import type { Task } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { boardScope, columnsOf, visibleTask } from "../domain/tasks.ts";
import { ancestors } from "../engine/ancestry.ts";
import { unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";

/** A task the caller may change: one it sees, and not one it only helps with. `get`: where it is (the deleted ones). */
export function writableTask(store: Store, id: string, ctx: CallContext, get?: (id: string) => Task | undefined): Task {
  const task = visibleTask(store, id, boardScope(store, ctx.agent, ctx), get);
  const here = ctx.agent && store.threads.get(ctx.agent.thread_id);
  const lineage = here ? [here, ...ancestors(store, here.id)] : [];
  const helping = lineage.some((t) => t.task_id === id || store.tasks.byThread(t.id)?.id === id);
  const childTask = here?.task_id ? store.tasks.get(here.task_id) : undefined;
  if (
    (here?.kind === "a2a" && helping) ||
    (here?.task_id === id && ctx.agent?.id !== task.assignee) ||
    (childTask?.parent_id === id && childTask.id !== id)
  )
    throw unauthorized("a helper reports to the responsible agent; it cannot change the task");
  return task;
}

/** Its agent writing the plan or the stages is working on it: the card moves to doing without a call of its own. */
export function startsDoing(store: Store, task: Task, ctx: CallContext): boolean {
  const columns = columnsOf(store).map((c) => c.id);
  return (
    Boolean(ctx.agent) &&
    ctx.agent?.id === task.assignee &&
    task.state === "open" &&
    columns.indexOf(task.status) < columns.indexOf("doing")
  );
}
