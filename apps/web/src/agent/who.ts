// What an agent is for and what it has on, told the same wherever it shows.
import type { Agent, ChannelInfo, Thread } from "@apx/protocol";

/** "channel": it answers people on the owner's accounts and has no project; "free": it has neither yet. */
export type AgentRole = "super" | "project" | "channel" | "free";

export const answers = (agent: Agent, channels: readonly ChannelInfo[]): ChannelInfo[] =>
  channels.filter((c) => (c.contacts_agent_id ?? c.agent_id) === agent.id || c.agent_id === agent.id);

export function agentRole(agent: Agent, channels: readonly ChannelInfo[]): AgentRole {
  if (agent.kind === "secretary") return "super";
  if (agent.serving) return "channel";
  if (agent.project_id) return "project";
  return answers(agent, channels).length ? "channel" : "free";
}

/** The hat it has on: the one of the chat it was last in, since each chat keeps its own. */
export function hatNow(agent: string, threads: Readonly<Record<string, Thread>>): string | undefined {
  let last: Thread | undefined;
  for (const th of Object.values(threads))
    if (th.agent_ids[0] === agent && !th.parent_id && !th.channel && (!last || th.updated_at > last.updated_at))
      last = th;
  return last?.hat;
}
