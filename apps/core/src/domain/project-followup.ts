import type { Thread } from "@apx/protocol";
import { engineLabel } from "../harness/labels.ts";
import type { AgentRecord } from "./agents.ts";
import { asksToContinueSession } from "./owner-intent.ts";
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

export function sessionSender(store: Store, source: Thread, agent: AgentRecord) {
  const name = source.engine ? engineLabel(store, source.engine) : agent.name;
  return {
    name,
    author: {
      kind: "agent" as const,
      id: agent.id,
      ...(source.id === HOME_THREAD_ID
        ? { from_home: { name } }
        : { from_session: { name, project: store.projects.get(source.project_id ?? "")?.name ?? source.title } }),
    },
  };
}

/** The words for a named recipient don't authorize sending to another kind of session. */
export function asksSessionPeer(store: Store, text: string, target?: Thread): boolean {
  if (!target || target.id === HOME_THREAD_ID) {
    const home = target ?? store.threads.get(HOME_THREAD_ID);
    const homeName = store.agents.get(home?.agent_ids[0] ?? "")?.name;
    return asksToContinueSession(text, { homeName });
  }
  return asksToContinueSession(text, target.engine === "claude" ? { claude: true } : undefined);
}

export function sessionStopped(store: Store, thread: Thread): boolean {
  const latest = store.runs.get(store.runs.latestId(thread.id) ?? "");
  return thread.state === "canceled" || latest?.state === "canceled";
}
