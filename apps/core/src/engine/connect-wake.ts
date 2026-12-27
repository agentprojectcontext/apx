// The owner connected an app or channel an agent offered on a card: that agent gets a turn to go on with what they
// asked, wherever the owner connected it from (the card, Settings, the terminal) and however the chat moved on.
import type { HatPlan, Message } from "@apx/protocol";
import type { Store } from "../domain/store.ts";
import type { AdmitFn } from "./engine.ts";
import { chatAtWork } from "./task-next-stage.ts";

/** An offer older than this is not waiting anymore: connecting it then is the owner's own business. */
const WAITING_MS = 2 * 24 * 60 * 60 * 1000;

export type Connected = { what: "integration" | "channel"; id: string };

export function wakeAfterConnect(store: Store, admit: AdmitFn, c: Connected, at = Date.now()): void {
  const since = new Date(at - WAITING_MS).toISOString();
  const woken = new Set<string>();
  for (const m of store.messages.withConnectOffer(c.what, c.id, since)) {
    // The newest card in each chat speaks for it; a chat is woken once.
    if (woken.has(m.thread_id)) continue;
    woken.add(m.thread_id);
    if (m.author.kind !== "agent") continue;
    const agent = store.agents.get(m.author.id);
    const thread = store.threads.get(m.thread_id);
    if (!agent || !thread || thread.archived) continue;
    // Its task may have gone on in another chat since: that one goes on with it.
    const chat = chatAtWork(store, thread);
    // Connected again (signed in once more, a second account): the card was already answered.
    const answered = store.runs
      .list(chat, 50)
      .some((r) => r.input?.origin.kind === "connected" && r.input.origin.message_id === m.id);
    if (answered) continue;
    const offer = m.parts
      .flatMap((p) => (p.type === "connect" ? p.offers : []))
      .find((o) => o.kind === c.what && o.id === c.id);
    const label = offer?.label ?? c.id;
    admit({
      thread_id: chat,
      agent_id: agent.id,
      // The owner's own step, like answering a question the agent asked.
      trigger: "user",
      origin: { kind: "connected", what: c.what, id: c.id, label, message_id: m.id },
      text: `Connected: ${label}`,
    });
  }
}

/** The owner saved on its card a hat they had asked for: the agent that wrote it goes on with the rest. */
export function wakeAfterHat(store: Store, admit: AdmitFn, message: Message, hat: HatPlan): void {
  if (!hat.goes_on || !hat.hat || message.author.kind !== "agent") return;
  const agent = store.agents.get(message.author.id);
  const thread = store.threads.get(message.thread_id);
  if (!agent || !thread || thread.archived) return;
  admit({
    thread_id: chatAtWork(store, thread),
    agent_id: agent.id,
    trigger: "user",
    origin: { kind: "connected", what: "hat", id: hat.hat, label: hat.name, message_id: message.id },
    text: `Saved: ${hat.name}`,
  });
}
