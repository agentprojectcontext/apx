import type { Thread } from "@apx/protocol";
import { engineLabel } from "../harness/labels.ts";
import type { AgentRecord } from "./agents.ts";
import { HOME_THREAD_ID } from "./seed.ts";
import type { Store } from "./store.ts";

export const canFollowUpFromHome = (agent: AgentRecord, thread: string): boolean =>
  agent.kind === "secretary" && thread === HOME_THREAD_ID;

/** An owner's individual chat, in a project or in none: not a delegated worker, a channel's or a task's conversation. */
export function openSession(store: Store, thread: Thread): boolean {
  const ctx = store.threads.context(thread.id);
  return Boolean(
    !thread.parent_id &&
      !thread.channel &&
      thread.owner_writes !== false &&
      ["code", "agent", "loose"].includes(thread.kind) &&
      !ctx.client &&
      !ctx.moved_to &&
      !ctx.flow_step &&
      !ctx.group &&
      !ctx.room &&
      !store.tasks.byThread(thread.id) &&
      !store.projectProtection.list().some((entry) => entry.project === thread.project_id),
  );
}

/**
 * Whether an agent in `source` may message `target`: Home and any of the owner's sessions, in any project
 * (DECISIONS.md#d-362). An agent the owner keeps from acting outside stays in its project.
 */
export function sessionPeer(store: Store, source: Thread, target: Thread): boolean {
  if (source.id === target.id) return false;
  const reaches = (thread: Thread) => thread.id === HOME_THREAD_ID || openSession(store, thread);
  if (!reaches(source) || !reaches(target)) return false;
  if (source.id === HOME_THREAD_ID || (source.project_id && source.project_id === target.project_id)) return true;
  return store.agents.get(source.agent_ids[0] ?? "")?.rules?.outside !== "off";
}

export function sessionSender(store: Store, source: Thread, agent: AgentRecord) {
  const name = source.engine ? engineLabel(store, source.engine) : agent.name;
  return {
    name,
    author: {
      kind: "agent" as const,
      id: agent.id,
      ...(source.id === HOME_THREAD_ID
        ? { from_home: { name } }
        : {
            from_session: {
              name,
              project: store.projects.get(source.project_id ?? "")?.name ?? "",
              title: source.title,
              thread: source.id,
            },
          }),
    },
  };
}

export function sessionStopped(store: Store, thread: Thread): boolean {
  const latest = store.runs.get(store.runs.latestId(thread.id) ?? "");
  return thread.state === "canceled" || latest?.state === "canceled";
}
