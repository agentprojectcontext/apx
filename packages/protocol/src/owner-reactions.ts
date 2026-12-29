import type { Message } from "./domain-messages.ts";
import { isRestartNotice } from "./restart-notice.ts";

export const OWNER_REACTIONS = ["👍", "👎", "❤️", "😂", "🔥", "🤔"] as const;

/** A normal answer in an owner's own chat, not a channel, delegated session or automatic notice. */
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
    !message.parts.some((p) => p.type === "input" || (p.type === "notice" && !isRestartNotice(p))) &&
    message.parts.some((p) => p.type === "text" && p.text.trim())
  );
}
