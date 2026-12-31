// The owner's yes in words to work an agent offered on a card in the same chat (DECISIONS.md#d-322). Only their own
// messages count, and only for a card that was already there when they wrote.
import type { Message, Task } from "@apx/protocol";
import { saysYes } from "./owner-intent.ts";
import { ownerOrigin } from "./runs.ts";
import type { Store } from "./store.ts";
import { type OfferedWork, offersIn, sameWork } from "./work-offers.ts";

type Said = { message: Message; text: string };

/** The owner's own messages in this turn, in order: the one that started it, and those it took while it worked. */
export function ownerSpoke(store: Store, runId: string): Said[] {
  const input = store.runs.get(runId)?.input;
  const origin = input?.origin;
  const start = ownerOrigin(origin) && "message_id" in origin ? origin.message_id : undefined;
  return [start, ...(input?.owner_messages ?? [])].flatMap((id) => {
    const message = typeof id === "string" ? store.messages.get(id) : undefined;
    if (message?.author.kind !== "user") return [];
    const text = message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    // A voice note's words are in the turn's input, not in the message's text parts.
    return [{ message, text: text || (id === start ? (input?.text ?? "") : "") }];
  });
}

/**
 * The owner's message in this turn that says yes: the last thing they said in it, so a later no wins. `agents` may be
 * named in it as who does the work. `meant`: a light model read a yes in it, whatever words it has (DECISIONS.md#d-365).
 */
export function ownerYes(store: Store, runId: string, agents: string[] = [], meant = false): Message | undefined {
  const origin = store.runs.get(runId)?.input?.origin;
  // Said about a task they picked, it answers that task's news: no card here is accepted by it (DECISIONS.md#d-326).
  // In the chat about the task everything is, so a yes there is one unless the task itself waits for it.
  const about = origin?.kind === "user" ? origin.about_task : undefined;
  const thread = store.runs.get(runId)?.thread_id ?? "";
  if (about && (store.threads.context(thread).about_task !== about || store.tasks.get(about)?.awaits_owner))
    return undefined;
  const last = ownerSpoke(store, runId).at(-1);
  return last && (meant || saysYes(last.text, agents)) ? last.message : undefined;
}

/** The owner's words in the caller's turn say yes to the open card that offers this session in this chat. */
export function ownerAcceptsSession(store: Store, caller: Caller, session: Omit<OfferedWork, "kind">): boolean {
  const yes = ownerYes(store, caller.run_id, [store.agents.get(session.agent_id ?? "")?.name ?? ""]);
  if (!yes || yes.thread_id !== caller.thread_id) return false;
  return offersIn(store, caller.thread_id).some(
    (o) =>
      o.part.state === "offered" &&
      o.message.run_id !== caller.run_id &&
      o.message.seq < yes.seq &&
      o.part.hat === session.hat &&
      sameWork(o.part, { ...session, kind: "session" }),
  );
}

type Caller = { thread_id: string; run_id: string };

/** The messages of a chat with this proposal's card still waiting and showing the task as it is now, newest first. */
export function proposalCards(store: Store, threadId: string, task: Task): Message[] {
  // A `task` part shows the task live, so it counts while nothing changed after the turn that left it.
  const left = (m: Message) => (m.run_id && store.runs.get(m.run_id)?.ended_at) || m.created_at;
  return (["task", "work_offer"] as const).flatMap((type) =>
    store.messages
      .withPart(threadId, type)
      .filter((m) =>
        m.parts.some(
          (p) =>
            (p.type === "task" && p.task_id === task.id && task.updated_at <= left(m)) ||
            (p.type === "work_offer" &&
              p.task_id === task.id &&
              p.state === "offered" &&
              p.task_updated_at === task.updated_at),
        ),
      ),
  );
}

/**
 * The owner's words in the caller's turn accept this proposal: a yes, to a card for it that an earlier turn left in
 * this chat before they wrote, on a task nobody changed since.
 */
export function ownerAccepts(store: Store, caller: Caller, task: Task, meant = false): boolean {
  const agents = store.agents.list().map((a) => a.name);
  const yes = ownerYes(store, caller.run_id, agents, meant);
  if (!yes || yes.thread_id !== caller.thread_id || task.updated_at > yes.created_at) return false;
  return proposalCards(store, caller.thread_id, task).some((m) => m.run_id !== caller.run_id && m.seq < yes.seq);
}
