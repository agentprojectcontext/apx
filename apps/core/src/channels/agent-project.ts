// A channel's chats live where the agent that answers them works: a project's head brings its team, folders and memory.
import type { Thread } from "@apx/protocol";
import { OWNER_ID } from "../domain/persons.ts";
import type { Store } from "../domain/store.ts";
import { type ChannelConfig, contactAgentOf } from "./types.ts";

/** The project of the agent a channel hands its chats to; undefined for the super-agent and global agents. */
export const agentProject = (store: Store, agentId: string): string | undefined =>
  store.agents.get(agentId)?.project_id;

/** Who talks with the owner on an account: of an agent that is a hat now, its project's one agent, with that hat on. */
export const ownersAgent = (store: Store, agentId: string): string => store.agents.wearerOf(agentId) ?? agentId;

/** Makes the owner's own chat on an account, with whoever the account is given to. */
export function openOwnersChat(
  store: Store,
  cfg: Pick<ChannelConfig, "id" | "agent_id">,
  title: string,
  conversation: string,
): Thread {
  const agent = ownersAgent(store, cfg.agent_id);
  return store.tx(() => {
    const thread = store.threads.create({
      kind: "channel",
      title,
      agent_ids: [agent],
      project_id: agentProject(store, agent),
      channel: { id: cfg.id, conversation, person_id: OWNER_ID },
    });
    if (agent !== cfg.agent_id) store.threads.mergeContext(thread.id, { hat: cfg.agent_id });
    return store.threads.get(thread.id) ?? thread;
  });
}

/** Home is the super-agent's one conversation with the owner: only a channel it answers may take the owner there. */
export const answersInHome = (store: Store, agentId: string): boolean =>
  store.agents.get(agentId)?.kind === "secretary";

/**
 * Who answers a contact on this channel: the agent the owner gave that person, while it exists, else the account's
 * contacts agent.
 */
export const contactAnswerer = (
  store: Store,
  cfg: Pick<ChannelConfig, "agent_id" | "contacts_agent_id">,
  person: { agent_id?: string | undefined } | undefined,
): string => (person?.agent_id && store.agents.get(person.agent_id) ? person.agent_id : contactAgentOf(cfg));

/** Who answers a room: the agent the owner gave that room, while it exists, else the account's contacts agent. */
export const roomAnswerer = (
  store: Store,
  cfg: Pick<ChannelConfig, "agent_id" | "contacts_agent_id">,
  room: { agent_id?: string | undefined } | undefined,
): string => (room?.agent_id && store.agents.get(room.agent_id) ? room.agent_id : contactAgentOf(cfg));
