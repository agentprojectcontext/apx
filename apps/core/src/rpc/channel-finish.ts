// The last step of a new account: whose it is and who answers there. See DECISIONS.md#d-338
import { NEW_ACCOUNT } from "@apx/protocol";
import { finished, isUnfinished, unanswered } from "../channels/accounts.ts";
import type { Channels } from "../channels/manager.ts";
import type { ChannelConfig } from "../channels/types.ts";
import { createServingAgent, discardServingAgent, openServingChat, type Wanted } from "../domain/serving-agents.ts";
import type { Store } from "../domain/store.ts";
import { onlyVisible } from "../engine/hidden-text.ts";
import { badRequest, conflict, notFound } from "../errors.ts";
import type { Handlers } from "./router.ts";

const clean = ({ name, personality }: Wanted): Wanted => ({
  name,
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
    ...(answerer ? { contacts_agent_id: answerer } : { owner_only: true }),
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
    const thread = agent ? openServingChat(store, agent, saved.label).id : undefined;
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

/** An account already in use gets an agent made to answer people; whom it answers and when stay as they were. */
export async function newAnswerer(store: Store, channels: Channels, id: string, wanted: Wanted) {
  const saved = store.settings.read("channels").find((c) => c.id === id);
  if (!saved) throw notFound(`channel ${id}`);
  const made = createServingAgent(store, clean(wanted));
  try {
    // One that answers only the owner goes on so: opening it to people is a change of its own, saved in its settings.
    const { id: _id, ...rest } = saved as ChannelConfig;
    return { channels: await channels.set(id, { ...rest, contacts_agent_id: made.id }), agent: made.id };
  } catch (err) {
    dropUnused(store, id, made.id);
    throw err;
  }
}
