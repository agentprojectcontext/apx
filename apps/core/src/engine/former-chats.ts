// The chats of the agents that became hats (DECISIONS.md#d-322): kept to read as they were, and gone on with in a new
// chat with their project's one agent, which is told what was said.
import type { Thread } from "@apx/protocol";
import { hatName } from "@apx/protocol/hat-place";
import type { Store } from "../domain/store.ts";
import { conflict } from "../errors.ts";
import { redactSecrets } from "../redact-secrets.ts";
import { cap, fromTeam, untrusted } from "../tools/result.ts";
import { readOutside } from "./task-handoff.ts";

const SEED_TAG = "earlier_chat";
/** How much of the earlier chat its first turn is told: the last messages, each cut, and all of them together. */
const MESSAGES = 24;
const MESSAGE_CHARS = 1200;
const SEED_CHARS = 9000;

/** The one agent a chat kept to read goes on with, and the hat its only agent became. */
function heir(store: Store, chat: Thread) {
  const hat = chat.agent_ids.find((id) => store.agents.isHat(id));
  const agent = hat && store.agents.get(store.agents.wearerOf(hat) ?? "");
  if (!agent) throw conflict("the agent that would go on with it is no longer active", { reason: "agent_inactive" });
  return { agent, hat: chat.agent_ids.length === 1 ? hat : undefined };
}

/** Opens the chat where one kept to read goes on, and puts that one away with a link to it. No model turn runs. */
export function goOnInNew(store: Store, chat: Thread): Thread {
  const { agent, hat } = heir(store, chat);
  return store.tx(() => {
    const made = store.threads.create({
      kind: chat.cwd ? "code" : "loose",
      title: chat.title,
      agent_ids: [agent.id],
      project_id: chat.project_id,
      ...(chat.cwd ? { cwd: chat.cwd, write: chat.write ?? "ask" } : {}),
    });
    const { model_choice, kept_mode } = store.threads.context(chat.id);
    store.threads.mergeContext(made.id, {
      follows: chat.id,
      // What another agent heard stays out of what the one agent's contacts can be told (contact-project-reading.ts).
      was_with: hat ?? chat.agent_ids[0],
      ...(hat ? { hat } : {}),
      ...(model_choice ? { model_choice } : {}),
      ...(kept_mode ? { kept_mode } : {}),
    });
    store.threads.mergeContext(chat.id, { moved_to: made.id });
    store.threads.arrange(chat.id, { archived: true });
    return store.threads.patch(made.id, { preview: chat.preview });
  });
}

/** For the first turn of a chat that goes on from one kept to read: the last of what was said there, as data. */
export function followsBrief(store: Store, chat: Pick<Thread, "id">): string | undefined {
  const ctx = store.threads.context(chat.id);
  const from = ctx.follows && !ctx.promoted_seeded ? store.threads.get(ctx.follows) : undefined;
  if (!from) return undefined;
  const nameOf = (id: string) => {
    const a = store.agents.get(id);
    return a ? hatName(a) : id;
  };
  const lines = store.messages.list(from.id, MESSAGES).flatMap((m) => {
    const text = m.parts
      .flatMap((p) => (p.type === "text" ? [p.text] : []))
      .join("\n")
      .trim();
    const who = m.author.kind === "user" ? "Owner" : m.author.kind === "agent" ? nameOf(m.author.id) : undefined;
    return text && who ? [`${who}: ${cap(redactSecrets(text), MESSAGE_CHARS)}`] : [];
  });
  // The newest is what they go on from: the oldest ones are what does not fit.
  let room = SEED_CHARS;
  const kept = lines.reverse().filter((l) => {
    room -= l.length;
    return room >= 0;
  });
  const wrap = readOutside(store, from.id) ? untrusted : fromTeam;
  return [
    `This chat goes on from an earlier one of the owner's (chat ${from.id}) with ${from.agent_ids.map(nameOf).join(", ")}, kept only to read since this project works with one agent: you. You were not in it. The last of what was said there:`,
    wrap(SEED_TAG, { chat: from.id }, [`Title: ${from.title}`, ...kept.reverse()].join("\n")),
    `read_chat ${from.id} reads all of it.`,
  ].join("\n");
}

/** Whether a turn's input carries that brief: later turns have it in their history. */
export const briefIn = (input: string, chat: string | undefined): boolean =>
  Boolean(chat) && input.includes(`<${SEED_TAG} chat="${chat}"`);
