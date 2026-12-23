import type { Message } from "@apx/protocol";
import { isInMessageQueue } from "@apx/protocol/message-queue";

/** The chat with the messages being sent now already in it, in the place they will take. */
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
