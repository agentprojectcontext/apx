// The last step of a new account: whose it is and who answers there. See DECISIONS.md#d-338
import { NEW_ACCOUNT, type Person } from "@apx/protocol";
import { accountTitle, finished, isUnfinished, unanswered } from "../channels/accounts.ts";
import { agentProject, contactAnswerer } from "../channels/agent-project.ts";
import type { Channels } from "../channels/manager.ts";
import type { ChannelConfig } from "../channels/types.ts";
import {
  createServingAgent,
  discardServingAgent,
  dropUnusedServingAgent,
  openSetupChat,
  type Wanted,
} from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import { badRequest, conflict, notFound } from "../errors.ts";
import type { Handlers } from "./router.ts";

const clean = ({ name, blob, personality }: Wanted): Wanted => ({
  name,
  blob,
  personality: personality && onlyVisible(personality),
});
type Finish = Parameters<Handlers["channels.finish"]>[0];

/** What the account answers from now on. With nobody to answer them, or on a personal account, someone new waits. */
function finishedAs(
  config: ChannelConfig,
  line: Finish["line"],
  answerer: string | undefined,
): Omit<ChannelConfig, "id"> {
  const { id: _id, ...rest } = config;
  const open = answerer !== undefined && line === "business";
  return {
    ...rest,
    strangers: open ? NEW_ACCOUNT.business.strangers : unanswered(config.type),
    ...(open ? { limits: NEW_ACCOUNT.business.limits } : {}),
    ...(answerer
      ? { contacts_agent_id: answerer, ...(config.type === "instagram" ? { owner_only: false } : {}) }
      : { owner_only: true }),
    // Only on WhatsApp may the account be the owner's own number, where they write to themselves.
    ...(config.type === "whatsapp" ? { self_owner: line === "personal" } : {}),
  };
}

export async function finishChannel(store: Store, channels: Channels, p: Finish) {
  const saved = store.settings.read("channels").find((c) => c.id === p.id);
  if (!saved) throw notFound(`channel ${p.id}`);
  if (!isUnfinished(store, p.id)) throw conflict(`${saved.label} is set up already: change it in its settings`);
  const chosen = p.answers.kind === "agent" ? store.agents.get(p.answers.agent) : undefined;
  if (p.answers.kind === "agent") {
    if (!chosen || !store.agents.active(chosen.id)) throw notFound(`agent ${p.answers.agent}`);
    if (!chosen.serving)
      throw badRequest(`${chosen.name} works for you: people are answered by an agent made for that`);
  }
  const made = p.answers.kind === "new" ? createServingAgent(store, clean(p.answers)) : undefined;
  const agent = made ?? chosen;
  try {
    const list = await channels.set(p.id, finishedAs(saved as ChannelConfig, p.line, agent?.id));
    finished(store, p.id);
    const thread = agent
      ? openSetupChat(store, agent, { id: p.id, name: accountTitle(list.find((c) => c.id === p.id) ?? saved) }, true).id
      : undefined;
    return { channels: list, ...(thread ? { thread } : {}) };
  } catch (err) {
    // Nothing is left half made: the account waits to be finished again.
    dropUnused(store, p.id, made?.id);
    throw err;
  }
}

function dropUnused(store: Store, channel: string, made: string | undefined): void {
  const kept = store.settings.read("channels").find((c) => c.id === channel)?.contacts_agent_id;
  if (made && kept !== made) discardServingAgent(store, made);
}

type Leave = Parameters<Handlers["channels.answerer"]>[0];
type Before = Parameters<Handlers["channels.answerer_back"]>[0]["before"];

const accountOf = (store: Store, id: string): ChannelConfig => {
  const saved = store.settings.read("channels").find((c) => c.id === id);
  if (!saved) throw notFound(`channel ${id}`);
  return saved as ChannelConfig;
};

/** Changes an account as it stands once the saves before this one are in, never one gone meanwhile. */
const edit = (channels: Channels, id: string, how: (now: ChannelConfig) => ChannelConfig) =>
  channels.change(id, (now) => {
    if (!now) throw notFound(`channel ${id}`);
    return how(now);
  });

/** Gives people an agent of their own (none: each account's), and their open chats with them, on every channel. */
function movePeople(
  store: Store,
  channels: Pick<Channels, "info">,
  given: ReadonlyArray<{ person: string; agent?: string | undefined }>,
): void {
  store.tx(() => {
    for (const g of given) {
      const p = store.persons.update(g.person, { agent_id: g.agent ?? null });
      if (p) moveChats(store, channels, p);
    }
  });
}

/** A person's open chats follow whoever answers them now. */
export function moveChats(store: Store, channels: Pick<Channels, "info">, p: Person): void {
  const configs = channels.info();
  store.threads.movePerson(p.id, (channel) => {
    const cfg = configs.find((c) => c.id === channel);
    if (!cfg) return undefined;
    const agent = contactAnswerer(store, cfg, p);
    return { agent, project: agentProject(store, agent) };
  });
}

/**
 * An account already in use is left to an agent that answers people, made here or the owner's already: all of it, or
 * only some of its contacts, who are answered by it on every account they are on. When it answers stays as it was.
 */
export async function leaveTo(store: Store, channels: Channels, { id, agent, people, ...wanted }: Leave) {
  const saved = accountOf(store, id);
  const chosen = agent ? store.agents.get(agent) : undefined;
  if (agent && (!chosen || !store.agents.active(agent))) throw notFound(`agent ${agent}`);
  if (chosen && !chosen.serving)
    throw badRequest(`${chosen.name} works for you: people are answered by an agent made for that`);
  const theirs = [...new Set(people ?? [])].map((one) => {
    const p = store.persons.get(one);
    if (!p?.addresses.some((a) => a.channel === id)) throw notFound(`contact ${one} on ${saved.label}`);
    if (p.role === "owner") throw badRequest("the owner is answered by each account's agent");
    return p;
  });
  const before: Before = {
    ...(saved.contacts_agent_id ? { agent: saved.contacts_agent_id } : {}),
    ...(saved.owner_only ? { owner_only: true } : {}),
    made: !chosen,
    people: theirs.map((p) => ({ person: p.id, ...(p.agent_id ? { agent: p.agent_id } : {}) })),
  };
  const made = chosen ? undefined : createServingAgent(store, clean(wanted));
  const to = (chosen ?? made)?.id as string;
  try {
    if (people) {
      movePeople(
        store,
        channels,
        theirs.map((p) => ({ person: p.id, agent: to })),
      );
      return { channels: channels.info(), agent: to, before };
    }
    // One that answers only the owner goes on so: opening it to people is a change of its own, saved in its settings.
    return { channels: await edit(channels, id, (now) => ({ ...now, contacts_agent_id: to })), agent: to, before };
  } catch (err) {
    dropUnused(store, id, made?.id);
    throw err;
  }
}

/** The owner changed their mind: only what still is as they left it goes back, to an agent that is still there. */
export async function leaveBack(
  store: Store,
  channels: Channels,
  { id, agent, before }: Parameters<Handlers["channels.answerer_back"]>[0],
) {
  accountOf(store, id);
  const there = (a: string | undefined) => (a && store.agents.serves(a) ? a : undefined);
  movePeople(
    store,
    channels,
    before.people
      .filter((p) => store.persons.get(p.person)?.agent_id === agent)
      .map((p) => ({ person: p.person, agent: there(p.agent) })),
  );
  const back = there(before.agent);
  if (!before.people.length)
    await edit(channels, id, ({ contacts_agent_id: now, ...rest }) =>
      now === agent
        ? {
            ...rest,
            ...(back ? { contacts_agent_id: back } : {}),
            // One that answered only the owner does again, also when it was opened to people meanwhile.
            ...(before.owner_only ? { owner_only: true } : {}),
          }
        : { ...rest, ...(now ? { contacts_agent_id: now } : {}) },
    );
  if (before.made) dropUnusedServingAgent(store, agent);
  return { channels: channels.info() };
}
