import type { Thread } from "@apx/protocol";
import type { AgentRecord } from "./agents.ts";
import { HOME_THREAD_ID } from "./seed.ts";
import type { Store } from "./store.ts";

export const canFollowUpFromHome = (agent: AgentRecord, thread: string): boolean =>
  agent.kind === "secretary" && thread === HOME_THREAD_ID;

/** An owner's individual project chat, not a delegated worker or a channel's conversation. */
export function projectSession(store: Store, thread: Thread): boolean {
  const ctx = store.threads.context(thread.id);
  return Boolean(
    thread.project_id &&
      !thread.parent_id &&
      !thread.channel &&
      thread.owner_writes !== false &&
      ["code", "agent", "loose"].includes(thread.kind) &&
      !ctx.client &&
      !ctx.flow_step &&
      !ctx.group &&
      !ctx.room &&
      !store.tasks.byThread(thread.id) &&
      !store.projectProtection.list().some((entry) => entry.project === thread.project_id),
  );
}
