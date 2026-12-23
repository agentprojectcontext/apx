// The owner goes on with a task themselves, in a chat of theirs (DECISIONS.md#d-331).
import type { Task, Thread } from "@apx/protocol";
import { ApxError, secureRequestKey } from "@apx/protocol/client";
import { type MessageKey, t } from "../i18n/index.ts";
import { go } from "../shell/nav.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { data, useData } from "./state.ts";

const REFUSED: Record<string, MessageKey> = {
  busy: "taskPanel.take.busy",
  agent_inactive: "taskPanel.take.agentInactive",
  project_moving: "taskPanel.take.projectMoving",
  no_work: "taskPanel.take.noWork",
};

// One key per task until the core answers: pressed again after a lost answer, it is the same attempt.
const attempts = new Map<string, string>();

/** Opens that chat, making it if the task has none that knows all it did; an open task stops. */
export async function takeToChat(task: string): Promise<void> {
  const key = attempts.get(task) ?? secureRequestKey();
  attempts.set(task, key);
  try {
    const chat = await client.call("tasks.to_chat", { task }, key);
    attempts.delete(task);
    data.set((s) => ({ threads: { ...s.threads, [chat.id]: chat } }));
    go.inboxThread(chat.id);
  } catch (e) {
    if (e instanceof ApxError) attempts.delete(task);
    const reason = e instanceof ApxError ? (e.detail as { reason?: unknown } | undefined)?.reason : undefined;
    notify(t((typeof reason === "string" && REFUSED[reason]) || "taskPanel.take.failed"));
  }
}

/** The chat where the owner goes on with this task: the latest one, unless the task went on since. */
export function useTaskChat(task: Task | undefined): Thread | undefined {
  return useData((s) => {
    if (!task || (task.state === "open" && !task.paused_at)) return undefined;
    let last: Thread | undefined;
    for (const th of Object.values(s.threads))
      if (th.from_task === task.id && (!last || th.created_at > last.created_at)) last = th;
    const taken = last;
    return taken && Object.values(s.threads).some((th) => th.task_id === task.id && th.updated_at > taken.created_at)
      ? undefined
      : taken;
  });
}
