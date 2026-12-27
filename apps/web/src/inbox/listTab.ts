import type { Thread } from "@apx/protocol";
import { parseNewChat } from "../data/newChat.ts";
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

/** The task a chat is of, not made yet too, or the one the chat it hangs from is of. */
export function taskOfChat(threads: Record<string, Thread>, id: string | undefined): string | undefined {
  const root = id ? listRoot(threads, id) : undefined;
  return root ? (root.task_id ?? root.about_task) : parseNewChat(id)?.task;
}

/**
 * The Inbox tab whose list holds a chat: a routine's runs in Routines, a channel's in Channels, the rest in Chats
 * (archived ones too, under their tab's fold), a task's own in Tasks, where the task is. Null for one that only hangs from
 * a task's; undefined while the chat is not loaded.
 */
export function listTab(
  threads: Record<string, Thread>,
  id: string | undefined,
  taskHomes?: ReadonlySet<string>,
): InboxTab | null | undefined {
  const root = id ? listRoot(threads, id) : undefined;
  if (taskOfChat(threads, id)) return "tasks";
  if (!root) return undefined;
  if (ofTask(root, threads, taskHomes)) return null;
  if (root.kind === "routine" && root.routine_id) return "routines";
  return root.channel ? "channels" : "chats";
}
