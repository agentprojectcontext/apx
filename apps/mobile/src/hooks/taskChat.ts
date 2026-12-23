// The owner goes on with a task themselves, in a chat of theirs (DECISIONS.md#d-331).
import { randomUUID } from "expo-crypto";
import { type ApxClient, ApxError } from "../protocol";
import type { Task, Thread } from "./useWorkspace";

export type TakeRefusal = "busy" | "agent_inactive" | "project_moving" | "no_work" | "other";
const KNOWN = new Set<string>(["busy", "agent_inactive", "project_moving", "no_work"]);

export type TakeResult = { ok: true; thread: Thread } | { ok: false; reason: TakeRefusal };

// One key per task until the core answers: pressed again after a lost answer, it is the same attempt.
const attempts = new Map<string, string>();

/** The chat to go on in: made if the task has none that knows all it did; an open task stops. */
export async function takeToChat(client: Pick<ApxClient, "call">, task: string): Promise<TakeResult> {
  const key = attempts.get(task) ?? randomUUID();
  attempts.set(task, key);
  try {
    const chat = await client.call("tasks.to_chat", { task }, key);
    attempts.delete(task);
    return { ok: true, thread: chat as Thread };
  } catch (error) {
    if (error instanceof ApxError) attempts.delete(task);
    const said = error instanceof ApxError ? (error.detail as { reason?: unknown } | undefined)?.reason : undefined;
    return { ok: false, reason: typeof said === "string" && KNOWN.has(said) ? (said as TakeRefusal) : "other" };
  }
}

/** The chat where the owner goes on with this task: the latest one, unless the task went on since. */
export function taskChat(task: Task, threads: Thread[]): Thread | undefined {
  if (task.state === "open" && !task.paused_at) return undefined;
  const taken = threads
    .filter((chat) => chat.from_task === task.id)
    .reduce<Thread | undefined>((a, b) => (a && (a.created_at ?? "") >= (b.created_at ?? "") ? a : b), undefined);
  return taken && threads.some((chat) => chat.task_id === task.id && chat.updated_at > (taken.created_at ?? ""))
    ? undefined
    : taken;
}
