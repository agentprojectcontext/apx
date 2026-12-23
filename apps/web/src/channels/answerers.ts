import type { Agent, ChannelInfo, Person, Thread } from "@apx/protocol";
import type { T } from "../i18n/index.ts";

/** Who answers on an account: the agent the owner talks to, and the one for contacts only when it is another. */
export type Answerers = { owner: Agent | undefined; contacts: { agent: Agent | undefined } | undefined };

export function answerersOf(channel: ChannelInfo, agents: Record<string, Agent>): Answerers {
  const contactsId = channel.contacts_agent_id;
  return {
    owner: agents[channel.agent_id],
    contacts: contactsId && contactsId !== channel.agent_id ? { agent: agents[contactsId] } : undefined,
  };
}

/** Who answers one contact's chat: the agent it was handed to, else the contact's own, else the account's contacts agent. */
export const chatAgentId = (
  channel: Pick<ChannelInfo, "agent_id" | "contacts_agent_id">,
  person: Pick<Person, "agent_id"> | undefined,
  thread: Pick<Thread, "agent_ids"> | undefined,
): string => thread?.agent_ids[0] ?? person?.agent_id ?? channel.contacts_agent_id ?? channel.agent_id;

/** The agent's name, or words for one that was removed; lowercase so it reads inside a sentence. */
export const agentName = (agent: Agent | undefined, t: T): string => agent?.name ?? t("ch.agentGone");

/** A text that may start with a placeholder name, with its first letter capital. */
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Whether this agent leaves other people unanswered: the super-agent, while it answers only the owner. */
export const onlyForOwner = (agent: Agent | undefined, forOthers: boolean | undefined): boolean =>
  forOthers === false && agent?.kind === "secretary";

/**
 * One line: who answers, or who the owner talks to and who answers the contacts. `forOthers`: whether the super-agent
 * answers people other than the owner.
 */
export function answersLine(a: Answerers, t: T, forOthers?: boolean): string {
  const agent = agentName(a.owner, t);
  if (onlyForOwner(a.contacts ? a.contacts.agent : a.owner, forOthers))
    return sentence(t("ch.answersYouOnly", { agent }));
  if (!a.contacts) return sentence(t("ch.answersBy", { agent }));
  return sentence(t("ch.answersSplit", { agent, contacts: agentName(a.contacts.agent, t) }));
}
