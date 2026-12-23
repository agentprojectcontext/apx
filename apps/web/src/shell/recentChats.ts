import type { Thread } from "@apx/protocol";

/** Chats the sidebar keeps in sight. */
export const RECENT_CHATS = 5;

/**
 * The last chats to show in the sidebar, newest first. The super-agent's own chat is in the top bar, and a channel's
 * would push everything else out with each message that arrives.
 */
export function recentChats<T extends Pick<Thread, "kind" | "channel" | "updated_at">>(listed: readonly T[]): T[] {
  return listed
    .filter((t) => t.kind !== "home" && !t.channel)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, RECENT_CHATS);
}
