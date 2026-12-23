import type { MethodName, Params, Result } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import type { ScopedThread } from "../tools/types.ts";

/**
 * The task a tool read or changed, for the step's chip: the owner opens it from there. None for a proposal, which has
 * its own card, nor for the task whose work this chat already is.
 */
export function taskTouched<M extends MethodName>(
  store: Store,
  thread: Pick<ScopedThread, "id" | "task_id">,
  method: M,
  params: Params<M>,
  result: Result<M>,
): string | undefined {
  if (!method.startsWith("tasks.")) return undefined;
  const named = (params as { task?: unknown } | undefined)?.task;
  const id = method === "tasks.create" ? (result as { id?: unknown }).id : named;
  const task = typeof id === "string" ? store.tasks.get(id) : undefined;
  if (!task || task.proposed || task.id === thread.task_id || task.thread_id === thread.id) return undefined;
  return task.id;
}

/** The owner's words a call handed to a task, for its step: what the core sent, never what the agent says it did. */
export const wordsPassed = <M extends MethodName>(method: M, result: Result<M>): string | undefined =>
  method === "tasks.answer" ? (result as Result<"tasks.answer">).passed : undefined;
