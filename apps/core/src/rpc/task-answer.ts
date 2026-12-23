// The owner answers a task from another chat: their own words reach it, never an agent's version of them
// (DECISIONS.md#d-326).
import type { TaskAsked } from "@apx/protocol";
import { ownerAgentOf } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { ownerWordsOf } from "../domain/task-asked.ts";
import { manualTaskWait, taskWaiting } from "../domain/task-input-wait.ts";
import type { Engine } from "../engine/engine.ts";
import { type Asker, ask, startsLater } from "../engine/task-work.ts";
import { badRequest, unauthorized } from "../errors.ts";
import type { CallContext } from "./context.ts";
import type { Handlers } from "./router.ts";
import { tellTask } from "./task-tell.ts";
import { writableTask } from "./task-writer.ts";

export function taskAnswerHandlers(store: Store, engine: Engine) {
  /**
   * The message about this task that started the caller's turn. What the owner wrote into the turn later may be about
   * anything, so it never goes.
   */
  const wordsAbout = (id: string, ctx: CallContext): { said: TaskAsked; message_id: string; files: string[] } => {
    const run = ctx.agent && store.runs.get(ctx.agent.run_id);
    const origin = run?.input?.origin;
    if (!run || !ownerAgentOf(store, ctx) || origin?.kind !== "user" || origin.about_task !== id || !origin.message_id)
      throw unauthorized("only a message the owner wrote about this task answers it");
    const said = ownerWordsOf(store, run.id).at(-1);
    if (!said) throw badRequest("their message has no words: ask them to write the answer");
    const files = (store.messages.get(origin.message_id)?.parts ?? []).flatMap((p) =>
      "media_id" in p && typeof p.media_id === "string" ? [p.media_id] : [],
    );
    return { said, message_id: origin.message_id, files };
  };

  return {
    "tasks.answer": ({ task: id }, ctx) => {
      const { said, message_id, files } = wordsAbout(id, ctx);
      const cur = writableTask(store, id, ctx);
      const waiting = taskWaiting(store, cur);
      const [only, ...others] = waiting;
      const { assignee } = cur;
      const kept = (why?: "late" | "held") => ({
        task: store.tasks.shown(cur),
        waiting,
        ...(why ? { kept: why } : {}),
      });
      // One message answers one question: with several open, or a card to approve, the owner picks on the card itself.
      if (others.length || only?.kind === "card") return kept();
      // Asked after they wrote: they never saw it, so these words are not its answer.
      if (only && only.at > said.at) return kept("late");
      // Nobody works it now, or it is not to go on yet: the words stay on the task, and nothing starts.
      if (cur.state !== "open") return kept();
      const changes = cur.status === "review" && !only;
      if (!assignee || cur.proposed || cur.paused_at || (cur.status === "review" && !changes) || startsLater(cur))
        return kept("held");
      const passed = {
        passed: said.text,
        ...(files.length ? { files } : {}),
      };
      // Asked again in the same turn: these words are there already.
      if (!only && store.threads.context(cur.thread_id).told === message_id)
        return { task: store.tasks.shown(cur), ...passed, waiting };
      store.threads.mergeContext(cur.thread_id, { told: message_id });
      // It waits for nothing: who works it hears them now, in the turn at work or in one that goes on. A delivery the
      // owner wants changed goes back to work with them.
      if (!only)
        store.tx(() => {
          const task = changes ? (store.tasks.change(id, { status: "doing" }, "owner") ?? cur) : cur;
          tellTask(store, engine, { ...task, assignee }, said.text);
        });
      // The same door as their answer on the card, which delivers it once and ends that wait.
      else if (only.input) engine.respond(only.input, { text: said.text });
      else
        store.tx(() => {
          const waits = manualTaskWait(store, cur, false);
          const task = waits ? cur : (store.tasks.change(id, { awaits_owner: false }, "owner") ?? cur);
          // A card they answered while the hold was on waited for it to end: its answer goes now too.
          engine.releaseTaskInputs(id);
          engine.thawTask(id, false);
          const from: Asker = { kind: "owner", message_id };
          ask(store, engine.admit, task, assignee, said.text, from, { kind: "user" });
        });
      const task = store.tasks.get(id) ?? cur;
      return {
        task: store.tasks.shown(task),
        ...passed,
        waiting: taskWaiting(store, task),
      };
    },
  } satisfies Partial<Handlers>;
}
