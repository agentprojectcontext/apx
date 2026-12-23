// The owner's yes in words to work an agent offered on a card in the same chat (DECISIONS.md#d-322). Only their own
// messages count, and only for a card that was already there when they wrote.
import type { Message, Task } from "@apx/protocol";
import { ownerOrigin } from "./runs.ts";
import type { Store } from "./store.ts";
import { type OfferedWork, offersIn, sameWork } from "./work-offers.ts";

/** A plain yes: "sí", "si," or "si" alone, "dale", "ok", "arrancala", "go ahead"; never "Do it here". */
const YES =
  /^\s*(sí(?![\p{L}\p{N}])|sip\b|si\s*([,.!]|$)|(dale|ok|okay|okey|listo|bueno|de una|arranca(la|lo)?|empeza(la|lo)?|yes|yeah|yep|sure|go ahead|start it)\b)/u;
/** Words that turn a yes into a condition or a no ("ok, pero hacelo acá", "bueno, no"). */
const BUT = /\b(no|pero|aca|aqui|here)\b/u;

/** Words that are a plain yes to start something. */
export function saysYes(text: string): boolean {
  const words = text.normalize("NFC").toLowerCase();
  const plain = words.normalize("NFD").replace(/\p{M}/gu, "");
  if (BUT.test(plain)) return false;
  return YES.test(words) || YES.test(plain);
}

type Said = { message: Message; text: string };

/** The owner's own messages in this turn, in order: the one that started it, and those it took while it worked. */
function ownerSpoke(store: Store, runId: string): Said[] {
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

/** The owner's message in this turn that says yes: the last thing they said in it, so a later no wins. */
export function ownerYes(store: Store, runId: string): Message | undefined {
  const last = ownerSpoke(store, runId).at(-1);
  return last && saysYes(last.text) ? last.message : undefined;
}

/** The owner's words in the caller's turn say yes to the open card that offers this session in this chat. */
export function ownerAcceptsSession(store: Store, caller: Caller, session: Omit<OfferedWork, "kind">): boolean {
  const yes = ownerYes(store, caller.run_id);
  if (!yes || yes.thread_id !== caller.thread_id) return false;
  return offersIn(store, caller.thread_id).some(
    (o) =>
      o.part.state === "offered" &&
      o.message.run_id !== caller.run_id &&
      o.message.seq < yes.seq &&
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
export function ownerAccepts(store: Store, caller: Caller, task: Task): boolean {
  const yes = ownerYes(store, caller.run_id);
  if (!yes || yes.thread_id !== caller.thread_id || task.updated_at > yes.created_at) return false;
  return proposalCards(store, caller.thread_id, task).some((m) => m.run_id !== caller.run_id && m.seq < yes.seq);
}
