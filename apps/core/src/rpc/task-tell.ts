// The owner's words reaching who works a task, in its session: heard by the turn working there, or by its next one.
import type { Task } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { tree } from "../engine/breaker.ts";
import type { Engine } from "../engine/engine.ts";
import { answersOwner } from "../engine/task-inbox.ts";
import { sessionFor, startHeld } from "../engine/task-work.ts";
import { postWords } from "./post-words.ts";

/** Never a second turn beside the one at work; `queue` waits for that one to end (DECISIONS.md#d-101). */
export function tellTask(
  store: Store,
  engine: Engine,
  task: Task & { assignee: string },
  text: string,
  mode: "steer" | "queue" = "steer",
) {
  return store.tx(() => {
    const work = sessionFor(store, task, task.assignee);
    const sent = postWords(store, engine, work.id, text, { kind: "user" }, mode === "steer", {
      agent_id: task.assignee,
      trigger: "user",
      origin: { kind: "user" },
    });
    // Its answer comes back on the task, with any of the owner's comments still waiting.
    if (!sent.steered) answersOwner(store, task, sent.run);
    // As in any chat the owner writes in, a paused chain goes on (DECISIONS.md#d-082).
    startHeld(store, engine.admit, tree(store, work.id));
    return { ...sent, thread: work.id };
  });
}
