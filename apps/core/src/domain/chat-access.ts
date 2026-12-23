import type { Memory, Thread } from "@apx/protocol";
import type { AgentRecord } from "./agents.ts";
import { worksForOwner } from "./owner-work.ts";
import { OWNER_ID } from "./persons.ts";
import type { Store } from "./store.ts";

/**
 * The narrow rule: the agent's own chats, its project's chats, or Home's top-level owner chats. A contact's assigned
 * agent reading its project (D-263), automatic recall and turns that work for someone else keep it.
 */
export function canReadOwnScope(store: Store, agent: AgentRecord, thread: Thread): boolean {
  const context = store.threads.context(thread.id);
  if (context.client || context.audience_consult_record) return false;
  if (agent.kind !== "secretary" && store.agentMigrationPending.blocked(agent.id, thread.id)) return false;
  if (agent.kind === "secretary" || thread.agent_ids.includes(agent.id)) return true;
  if (agent.project_id) return !context.group?.listing_only && thread.project_id === agent.project_id;
  return !thread.project_id && !thread.channel && !context.room && !thread.parent_id;
}

/**
 * What one of the owner's agents may read for the owner: any chat that works for the owner, in any project, its
 * sessions included. Outside apps, chats being moved and protected projects, either way, stay walled; contacts'
 * chats and rooms keep the narrow rule (DECISIONS.md#d-271).
 */
export function canReadChat(store: Store, agent: AgentRecord, thread: Thread): boolean {
  if (canReadOwnScope(store, agent, thread)) return true;
  if (store.agentMigrationPending.blocked(agent.id, thread.id) || !worksForOwner(store, thread)) return false;
  const walled = store.projectProtection.list().map((p) => p.project);
  return !walled.some((p) => p === thread.project_id || p === agent.project_id);
}

/** Automatic recall never widens the explicit chat reader's visibility. */
export function canRecallOwnChat(
  store: Store,
  agent: AgentRecord,
  current: Pick<Thread, "id" | "project_id">,
  thread: Thread,
): boolean {
  const context = store.threads.context(thread.id);
  const family = store.threads.context(current.id).memory_family;
  return (
    (thread.id === current.id || !family || family !== context.memory_family) &&
    thread.project_id === current.project_id &&
    thread.agent_ids.includes(agent.id) &&
    canReadOwnScope(store, agent, thread) &&
    !thread.engine &&
    ownersOrNone(thread) &&
    !thread.parent_id &&
    !context.room &&
    !context.client &&
    !context.worker
  );
}

/** A chat on a channel counts as the owner's own only when the person there is the owner (rooms are excluded apart). */
const ownersOrNone = (thread: Thread) => !thread.channel || thread.channel.person_id === OWNER_ID;

export function memoryEligibleChat(store: Store, thread: Thread): boolean {
  if (store.agentMigrationPending.blocked("", thread.id)) return false;
  const context = store.threads.context(thread.id);
  return (
    !thread.engine && ownersOrNone(thread) && !thread.parent_id && !context.room && !context.client && !context.worker
  );
}

/** A fork inherits the knowledge at its branch point, not later memories from sibling conversations. */
export function canUseChatMemory(
  store: Store,
  current: { id?: string; project_id?: string | undefined },
  note: Memory,
): boolean {
  if (note.source === "agent" && note.scope === "agent" && note.agent_id) {
    const view = { agent_id: note.agent_id, project_id: current.project_id };
    if (
      store.memories.excluded(view, note.text, { run_id: note.run_id }) ||
      note.evidence?.some((e) => store.memories.excluded(view, e.quote, { message_id: e.message_id }))
    )
      return false;
  }
  // Learned by another agent or with its hat on: nothing that reaches somebody outside is told from it.
  const here = current.id && note.hat && note.scope === "project" ? store.threads.get(current.id) : undefined;
  if (here && !here.agent_ids.includes(note.hat ?? "") && !worksForOwner(store, here)) return false;
  if (!current.id || !note.thread_id || current.id === note.thread_id) return true;
  const context = store.threads.context(current.id);
  if (!context.memory_family || store.threads.context(note.thread_id).memory_family !== context.memory_family)
    return true;
  if (!context.memory_cutoff || note.updated_at > context.memory_cutoff) return false;
  const evidence = (note.evidence ?? [])
    .map((e) => store.messages.get(e.message_id)?.created_at)
    .filter((at): at is string => !!at);
  const at = evidence.length
    ? evidence.sort().at(-1)
    : note.run_id
      ? store.runs.get(note.run_id)?.started_at
      : note.created_at;
  return !!at && at <= context.memory_cutoff;
}
