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
      !ctx.moved_to &&
      !ctx.flow_step &&
      !ctx.group &&
      !ctx.room &&
      !store.tasks.byThread(thread.id) &&
      !store.projectProtection.list().some((entry) => entry.project === thread.project_id),
  );
}

export function sessionPeer(store: Store, source: Thread, target: Thread): boolean {
  if (source.id === target.id) return false;
  if (source.id === HOME_THREAD_ID) return projectSession(store, target);
  return (
    projectSession(store, source) &&
    ((target.id === HOME_THREAD_ID && store.agents.get(source.agent_ids[0] ?? "")?.rules?.outside !== "off") ||
      (source.project_id === target.project_id && projectSession(store, target)))
  );
}

export function sessionAuthor(store: Store, source: Thread, agent: AgentRecord) {
  if (source.id === HOME_THREAD_ID) return { kind: "agent" as const, id: agent.id, from_home: { name: agent.name } };
  return {
    kind: "agent" as const,
    id: agent.id,
    from_session: { name: agent.name, project: store.projects.get(source.project_id ?? "")?.name ?? source.title },
  };
}

export function sessionStopped(store: Store, thread: Thread): boolean {
  const latest = store.runs.get(store.runs.latestId(thread.id) ?? "");
  return thread.state === "canceled" || latest?.state === "canceled";
}
