// The owner's words inside a task's work. No app writes there any more (DECISIONS.md#d-331): they come through the
// owner's agent, a card's answer or a line written before. Tests of what a session does with them use this door.
import type { Params } from "@apx/protocol";
import type { ApxClient } from "@apx/protocol/client";
import { tree } from "../engine/breaker.ts";
import { answersOwner } from "../engine/task-inbox.ts";
import { assignedTaskOf, sessionFor, startHeld } from "../engine/task-work.ts";
import { attachedFiles, postWords } from "../rpc/post-words.ts";
import type { createCore } from "../server.ts";

type Env = { client: ApxClient; core: Awaited<ReturnType<typeof createCore>> };

/** `threads.send`, also into a task's work or its old conversation. */
export async function taskWords(env: Env, p: Params<"threads.send">) {
  const { store, engine } = env.core;
  const chat = store.threads.get(p.thread);
  const task = assignedTaskOf(store, p.thread);
  if (!task && !chat?.task_id) return env.client.call("threads.send", p);
  const work = task ? sessionFor(store, task, task.assignee) : chat;
  const agent_id = work?.agent_ids[0];
  if (!work || !agent_id) throw new Error(`no work in ${p.thread}`);
  if (p.mode === "interrupt") engine.interrupt(work.id);
  // Written in the task they join the turn at work; written in its session, only when asked to.
  const steer = task ? p.mode !== "interrupt" : p.mode === "steer";
  const files = p.attachments?.length ? attachedFiles(store, p.thread, p.attachments) : undefined;
  const sent = postWords(store, engine, work.id, p.text, { kind: "user" }, steer, {
    agent_id,
    trigger: "user",
    origin: { kind: "user" },
    ...(files ? { attachments: files } : {}),
  });
  if (task && !sent.steered) answersOwner(store, task, sent.run);
  startHeld(store, engine.admit, tree(store, work.id));
  return { steered: false, ...sent };
}
