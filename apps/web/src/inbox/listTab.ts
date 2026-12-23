import type { Thread } from "@apx/protocol";
import type { InboxTab } from "../data/prefs.ts";
import { isDelegated, ofTask } from "./groupThreads.ts";

/** The row a chat shows under: itself, or the chat it was delegated from (and so on up), as the Inbox nests them. */
export function listRoot(threads: Record<string, Thread>, id: string): Thread | undefined {
  const seen = new Set<string>();
  let at = threads[id];
  while (at && isDelegated(at) && !seen.has(at.id)) {
    seen.add(at.id);
    const parent = threads[at.parent_id as string];
    if (!parent) break;
    at = parent;
  }
  return at;
}

/**
 * The Inbox tab whose list holds a chat: a routine's runs in Routines, the rest (archived ones too, under their fold)
 * in Chats. Null for a task's chat, listed in no tab; undefined while the chat is not loaded.
 */
export function listTab(
  threads: Record<string, Thread>,
  id: string | undefined,
  taskHomes?: ReadonlySet<string>,
): InboxTab | null | undefined {
  const root = id ? listRoot(threads, id) : undefined;
  if (!root) return undefined;
  if (ofTask(root, threads, taskHomes)) return null;
  return root.kind === "routine" && root.routine_id ? "routines" : "chats";
}
