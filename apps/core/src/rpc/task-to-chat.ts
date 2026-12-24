// The owner goes on with a task themselves, in a chat of theirs; the task stays stopped with all it did
// (DECISIONS.md#d-331).
import type { Task, Thread } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import { primaryTaskSession } from "../domain/task-session.ts";
import { previewOf } from "../domain/threads.ts";
import type { Engine } from "../engine/engine.ts";
import { badRequest, conflict, unauthorized } from "../errors.ts";
import type { Handlers } from "./router.ts";
import { canBeOwners, ownersCopy, type SessionDeps } from "./sessions.ts";
import { chatsOf, settled, stopWork } from "./task-hold.ts";
import { writableTask } from "./task-writer.ts";

/** The chat the owner already went on with it in, while the task did nothing since that the chat does not know. */
function chatNow(store: Store, task: Task, work: Thread): Thread | undefined {
  const id = store.threads.context(task.thread_id).task_chat;
  const chat = id ? store.threads.get(id) : undefined;
  if (!chat || store.runs.list(work.id, 1).some((r) => r.started_at > chat.created_at)) return undefined;
  return chat;
}

type Parts = ReturnType<Store["messages"]["list"]>[number]["parts"];
/** What was said and sent, without the steps, the cards and the notices of the turn it was said in. */
const said = (parts: Parts): Parts =>
  parts.filter((p) => p.type === "text" || p.type === "image" || p.type === "audio" || p.type === "file");
const textOf = (parts: Parts) => parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

export function taskToChatHandlers(store: Store, engine: Engine, agentIn: SessionDeps["agentIn"]) {
  return {
    "tasks.to_chat": async ({ task: id }, ctx) => {
      if (
        ctx.agent ||
        ctx.client ||
        ctx.flowEvent ||
        ctx.extensionEvent ||
        (ctx.channel && ctx.channel.role !== "owner")
      )
        throw unauthorized("only the owner goes on with a task in a chat of theirs");
      const task = writableTask(store, id, ctx);
      const work = primaryTaskSession(store, task);
      if (!work || !store.runs.list(work.id, 1).length)
        throw badRequest("nobody worked on this task yet", { reason: "no_work" });
      const chats = chatsOf(store, task);
      const goes = task.state === "open" && !task.paused_at;
      // A chat that is theirs already opens whatever became of the agent.
      const theirs = goes || store.threads.turning(chats) ? undefined : chatNow(store, task, work);
      if (theirs) return theirs;
      const agent = canBeOwners(store, work);
      if (goes) stopWork(store, engine, task, { by: "owner" });
      // Only turns at work: what a stopped task keeps for later, or a command left running, holds nothing back.
      if (!(await settled(chats, (ids) => store.threads.turning(ids))))
        throw conflict("something is still finishing in this task: try again in a moment", { reason: "busy" });
      // Looked at once nothing runs: a second press while it stopped finds the chat of the first.
      const had = chatNow(store, task, work);
      if (had) return had;
      return store.tx(() => {
        const chat = ownersCopy(store, agentIn, work, agent);
        store.threads.mergeContext(chat.id, { from_task: task.id });
        store.threads.mergeContext(task.thread_id, { task_chat: chat.id });
        // It opens with where the work stood, in the agent's own words.
        const last = store.messages
          .list(work.id, 50)
          .findLast((m) => m.author.kind === "agent" && textOf(m.parts).trim());
        const stands = last ? textOf(last.parts) : task.summary?.trim();
        if (last) store.messages.copyInto(chat.id, [{ ...last, parts: said(last.parts) }]);
        else if (stands)
          store.messages.add({
            thread_id: chat.id,
            author: { kind: "agent", id: agent.id },
            parts: [{ type: "text", text: stands }],
          });
        return store.threads.patch(chat.id, stands ? { preview: previewOf(stands) } : {});
      });
    },
  } satisfies Partial<Handlers>;
}
