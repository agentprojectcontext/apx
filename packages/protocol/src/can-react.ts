import type { Message } from "./domain-messages.ts";

/** Only the agent's words count. Notices, questions and attachments neither qualify nor veto a reply. */
export function canReact(
  thread: { kind: string; engine?: string | undefined; owner_writes?: boolean | undefined },
  message: Message,
) {
  return (
    !thread.engine &&
    thread.owner_writes !== false &&
    ["home", "agent", "loose", "group", "code"].includes(thread.kind) &&
    message.author.kind === "agent" &&
    !message.via &&
    message.parts.some((p) => p.type === "text" && !p.response && p.text.trim())
  );
}
