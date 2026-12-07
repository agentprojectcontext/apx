import type { Message } from "@apx/protocol";
import type { Origin } from "./runs.ts";
import { isSkip } from "./text-signals.ts";

/** Fills a visible page across quiet records so an all-quiet raw page cannot strand older answers. */
export function mailMessagePage(
  list: (limit: number, before?: number) => Message[],
  originFor: (run: string) => Origin | undefined,
  limit: number,
  before?: number,
): { messages: Message[]; more: boolean } {
  const origins = new Map<string, Origin | undefined>();
  const origin = (id: string) => {
    if (!origins.has(id)) origins.set(id, originFor(id));
    return origins.get(id);
  };
  const messages: Message[] = [];
  let cursor = before;
  while (messages.length <= limit) {
    const raw = list(limit + 1, cursor);
    if (!raw.length) break;
    messages.unshift(...mailDisplayPage(raw, origin));
    cursor = raw[0]?.seq;
    if (raw.length < limit + 1) break;
  }
  return { messages: messages.slice(-limit), more: messages.length > limit };
}

/** Mail checks keep their raw history; operators see only what needs the owner's attention. */
export function mailDisplayPage(messages: Message[], originFor: (run: string) => Origin | undefined): Message[] {
  const origins = new Map<string, Origin | undefined>();
  return messages.flatMap((message) => {
    if (
      message.author.kind !== "agent" ||
      !message.run_id ||
      (message.parts.length > 0 &&
        !message.parts.some((part) => part.type === "skills" || (part.type === "text" && isSkip(part.text))))
    )
      return [message];
    if (!origins.has(message.run_id)) origins.set(message.run_id, originFor(message.run_id));
    if (origins.get(message.run_id)?.kind !== "mail") return [message];
    const parts = message.parts.filter(
      (part) => part.type !== "skills" && !(part.type === "text" && (!part.text.trim() || isSkip(part.text))),
    );
    return parts.length ? [{ ...message, parts }] : [];
  });
}
