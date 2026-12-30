import type { Agent, Thread } from "@apx/protocol";
import { dayLabel } from "../common/format.ts";
import { namedTitle } from "../common/mentionNames.ts";
import type { T } from "../i18n/index.ts";

/**
 * A chat's name on screen: a call is named by when it began ("Call · Today · 14:18"), never by its stored title. In a
 * list row the time is already beside it, so a call is only "Call" there. A request said by name is a "Voice request".
 */
export function chatTitle(thread: Pick<Thread, "kind" | "title" | "created_at" | "call">, t: T, row = false): string {
  if (thread.kind !== "call") return thread.title;
  const quick = thread.call?.mode === "quick";
  if (row) return t(quick ? "call.quickName" : "call.name");
  return t(quick ? "call.quickTitled" : "call.titled", { when: dayLabel(thread.created_at) });
}

/** The same title in the chat header and in the title bar of a split window. */
export function chatHeaderTitle(thread: Thread, agents: Record<string, Agent>, t: T): string {
  if (thread.channel) return thread.title;
  if (!thread.engine && (thread.kind === "a2a" || thread.parent_id != null))
    return namedTitle(thread.title, agents, thread.agent_ids[0]);
  return chatTitle(thread, t);
}
