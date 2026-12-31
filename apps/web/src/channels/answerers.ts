import type { Agent, ChannelInfo, Person, Thread } from "@apx/protocol";
import type { T } from "../i18n/index.ts";
import { hasComments } from "./kinds.ts";

/** Who answers on an account: the agent the owner talks to, and the one for contacts only when it is another. */
export type Answerers = { owner: Agent | undefined; contacts: { agent: Agent | undefined } | undefined };

export function answerersOf(channel: ChannelInfo, agents: Record<string, Agent>): Answerers {
  const contactsId = channel.contacts_agent_id;
  // The owner has no chat of their own where people only comment: who answers them is who answers.
  if (hasComments(channel.type)) return { owner: agents[contactsId ?? channel.agent_id], contacts: undefined };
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

/** Only the names, for a narrow place: the owner's agent, and the contacts' one when it is another and answers them. */
export const answerNames = (
  account: Pick<ChannelInfo, "agent_id"> & {
    contacts_agent_id?: string | undefined;
    owner_only?: boolean | undefined;
    type?: string | undefined;
  },
  agents: Record<string, Agent>,
): string =>
  [
    ...new Set([
      account.type && hasComments(account.type) && account.contacts_agent_id ? undefined : account.agent_id,
      account.owner_only ? undefined : account.contacts_agent_id,
    ]),
  ]
    .flatMap((id) => (id && agents[id]?.name) || [])
    .join(" · ");

/** One line: who answers, or who the owner talks to and who answers the contacts. */
export function answersLine(a: Answerers, t: T): string {
  const agent = agentName(a.owner, t);
  if (!a.contacts) return sentence(t("ch.answersBy", { agent }));
  return sentence(t("ch.answersSplit", { agent, contacts: agentName(a.contacts.agent, t) }));
}
