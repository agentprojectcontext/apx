import type { Thread } from "@apx/protocol";
import { isWorking } from "../data/identity.ts";

/** Chats the sidebar keeps in sight. */
export const RECENT_CHATS = 8;
const FEWEST = 5;

/** How many fit with `shortcuts` rows of quick access under them: past the first two, each takes a chat's place. */
export const chatsBeside = (shortcuts: number): number => Math.max(FEWEST, RECENT_CHATS - Math.max(0, shortcuts - 2));

/**
 * The last chats to show in the sidebar: the ones working now, then the rest, newest first. A channel's stay out: they
 * would push everything else out with each message that arrives.
 */
export function recentChats<T extends Pick<Thread, "state" | "channel" | "updated_at">>(
  listed: readonly T[],
  most: number = RECENT_CHATS,
): T[] {
  return listed
    .filter((t) => !t.channel)
    .sort((a, b) => Number(isWorking(b.state)) - Number(isWorking(a.state)) || b.updated_at.localeCompare(a.updated_at))
    .slice(0, most);
}
