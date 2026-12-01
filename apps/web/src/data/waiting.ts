// The owner's messages their agent has not taken yet: send one now or take it back, or change or move one in line.
import type { Message } from "@apx/protocol";
import { isInMessageQueue } from "@apx/protocol/message-queue";
import { t } from "../i18n/index.ts";
import { client } from "./client.ts";
import { notify } from "./notices.ts";
import { data, upsertMessage } from "./state.ts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The chat's messages in line for the agent's next turn, in the order they will run. */
export const inLine = (messages: readonly Message[]): Message[] =>
  messages.filter(isInMessageQueue).sort((a, b) => a.seq - b.seq);

function keep(threadId: string, messages: Message[]): void {
  data.set((s) => ({
    messages: { ...s.messages, [threadId]: messages.reduce(keepQueued, s.messages[threadId] ?? []) },
  }));
}

// Edit/reorder acknowledgments cannot move a message back into the queue after a newer event.
function keepQueued(list: Message[], message: Message): Message[] {
  return list.some((m) => m.id === message.id && isInMessageQueue(m)) ? upsertMessage(list, message) : list;
}

export function projectDispatches(messages: Message[], pending: Record<string, number>): Message[] {
  if (!messages.some((m) => pending[m.id] !== undefined && isInMessageQueue(m))) return messages;
  return messages
    .map((m) => {
      const seq = pending[m.id];
      return seq !== undefined && m.waiting && isInMessageQueue(m)
        ? { ...m, seq, waiting: { ...m.waiting, place: "chat" as const } }
        : m;
    })
    .sort((a, b) => a.seq - b.seq);
}

/** Optimism changes only presentation; the canonical message and run keep their identity. */
export async function dispatchQueued(message: Message): Promise<void> {
  const { dispatching, messages } = data.get();
  const list = messages[message.thread_id] ?? [];
  if (dispatching[message.id] !== undefined || !list.some((m) => m.id === message.id && isInMessageQueue(m))) return;
  const seq = (projectDispatches(list, dispatching).at(-1)?.seq ?? 0) + 1;
  data.set({ dispatching: { ...dispatching, [message.id]: seq } });
  try {
    const result = await client.call("runs.dispatch_queued", { message: message.id });
    keep(message.thread_id, [result.message]);
  } catch (e) {
    if (data.get().messages[message.thread_id]?.some((m) => m.id === message.id && isInMessageQueue(m)))
      notify(t("waiting.error", { error: errText(e) }));
  } finally {
    data.set((s) => {
      const { [message.id]: _done, ...rest } = s.dispatching;
      return { dispatching: rest };
    });
  }
}

/** The agent takes it at once: the step in progress stops, or an outside engine's turn does and this one runs. */
export async function sendNow(message: Message): Promise<void> {
  try {
    await client.call("runs.send_now", { message: message.id });
  } catch (e) {
    notify(t("waiting.error", { error: errText(e) }));
  }
}

export async function editInLine(message: Message, text: string): Promise<boolean> {
  const run = message.waiting?.run;
  if (!run) return false;
  try {
    const r = await client.call("runs.update_queued", { run, text });
    keep(message.thread_id, [r.message]);
    return true;
  } catch (e) {
    notify(t("waiting.error", { error: errText(e) }));
    return false;
  }
}

/** Takes a message back before the agent reads it, whether sent into its turn or in line: out of the chat too. */
export async function unsend(message: Message): Promise<void> {
  try {
    await client.call("runs.unsend", { message: message.id });
    data.set((s) => ({
      messages: {
        ...s.messages,
        [message.thread_id]: (s.messages[message.thread_id] ?? []).filter((m) => m.id !== message.id),
      },
    }));
  } catch (e) {
    notify(t("waiting.error", { error: errText(e) }));
  }
}

/** Puts one message in line at `to` (0 is next): the others keep their order around it. */
export async function moveInLine(line: readonly Message[], message: Message, to: number): Promise<void> {
  const at = line.findIndex((m) => m.id === message.id);
  if (at < 0 || to < 0 || to >= line.length || to === at) return;
  const order = line.filter((m) => m.id !== message.id);
  order.splice(to, 0, message);
  const runs = order.flatMap((m) => (m.waiting?.run ? [m.waiting.run] : []));
  try {
    const r = await client.call("runs.reorder", { thread: message.thread_id, runs });
    keep(message.thread_id, r.messages);
  } catch (e) {
    notify(t("waiting.error", { error: errText(e) }));
  }
}
