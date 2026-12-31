// Agents made to answer other people on the owner's accounts: they have nothing of the owner's, not even in a chat with
// them (engine/serving.ts), and the owner does not pick them for ordinary chats. See DECISIONS.md#d-338
import { randomBytes } from "node:crypto";
import { nextName, type Thread } from "@apx/protocol";
import { postAgentWords } from "./agent-words.ts";
import type { AgentRecord } from "./agents.ts";
import type { Store } from "./store.ts";

const texts = {
  es: {
    name: "Recepción",
    role: "Atiende a la gente que te escribe",
    hello: (account: string) =>
      `Listo, ya atiendo ${account}. Contame qué hacen y qué te piden o preguntan siempre.\n\nCon eso te muestro cómo voy a atender y vos lo prendés.`,
    setup: (account: string) =>
      `Armemos cómo atiendo ${account}. ¿Qué te piden o preguntan los que escriben? Por ejemplo citas, precios o cómo va un pedido.\n\nCon eso te muestro cómo voy a atender y vos lo prendés.`,
  },
  en: {
    name: "Reception",
    role: "Answers the people who write to you",
    hello: (account: string) =>
      `Done, I answer ${account} now. Tell me what you do and what people always ask you for.\n\nWith that I show you how I will answer, and you turn it on.`,
    setup: (account: string) =>
      `Let's set up how I answer ${account}. What do people ask you for there? For example appointments, prices or how an order is going.\n\nWith that I show you how I will answer, and you turn it on.`,
  },
};
const textsOf = (store: Store) => texts[store.settings.get("owner_language") === "en" ? "en" : "es"];

/** What the owner gives one: a name, a face, and how it is with people, the only words of its own they are answered with. */
export type Wanted = { name?: string | undefined; blob?: string | undefined; personality?: string | undefined };

/** Makes one, with a name no other agent has. */
export function createServingAgent(store: Store, wanted: Wanted = {}): AgentRecord {
  const t = textsOf(store);
  const name = nextName(
    wanted.name?.trim() || t.name,
    store.agents.list().map((a) => a.name),
  );
  // No id a project's file can spell: those have no underscore.
  const id = `serving_${randomBytes(5).toString("hex")}`;
  store.agents.upsert({
    id,
    name,
    role: t.role,
    kind: "agent",
    browser_profile: "isolated",
    serving: true,
    ...(wanted.blob ? { blob: wanted.blob } : {}),
  });
  const made = store.agents.get(id);
  if (!made) throw new Error("the agent was not kept");
  const words = wanted.personality?.trim();
  if (words) store.settings.write("others_guide", { ...store.settings.read("others_guide"), [id]: words });
  return made;
}

/** Takes back one just made that ended up answering nobody. */
export function discardServingAgent(store: Store, id: string): void {
  const { [id]: _words, ...rest } = store.settings.read("others_guide");
  store.settings.write("others_guide", rest);
  store.agents.discard(id);
}

/**
 * Takes back one the owner changed their mind about, as long as it answers nobody anywhere and never worked: once it
 * did, its chats name it and it stays among the owner's agents.
 */
export function dropUnusedServingAgent(store: Store, id: string): boolean {
  if (!store.agents.get(id)?.serving) return false;
  const answers = store.settings
    .read("channels")
    .some((c) => [c.agent_id, c.contacts_agent_id, ...(c.rooms?.rooms ?? []).map((r) => r.agent_id)].includes(id));
  if (answers || store.persons.list().some((p) => p.agent_id === id)) return false;
  const chats = store.threads.list({ include_subthreads: true, include_archived: true, limit: null });
  if (chats.some((t) => t.agent_ids.includes(id)) || store.runs.byAgent(id, 1).length) return false;
  discardServingAgent(store, id);
  return true;
}

/**
 * The chat where the owner sets up an account with whoever answers people there: the one it has, or a new one opened by
 * that agent's own words. `fresh`: the account was just given to it.
 */
export function openSetupChat(
  store: Store,
  agent: AgentRecord,
  account: { id: string; name: string },
  fresh = false,
): Thread {
  const kept = store.settings.read("channel_setups");
  const open = kept[account.id] ? store.threads.get(kept[account.id] as string) : undefined;
  if (open && !open.archived && open.agent_ids[0] === agent.id && setupOf(store, open.id) === account.id) return open;
  const text = textsOf(store)[fresh ? "hello" : "setup"](account.name);
  const note = `[APX: the owner opened this chat to set up how you answer the people who write to ${JSON.stringify(account.name)}. You open it. Start with channel_setup.]`;
  return store.tx(() => {
    const thread = store.threads.create({
      kind: "loose",
      title: `${agent.name} · ${account.name}`.slice(0, 120),
      agent_ids: [agent.id],
      project_id: agent.project_id,
    });
    store.threads.mergeContext(thread.id, { channel_setup: { channel: account.id } });
    store.settings.write("channel_setups", { ...kept, [account.id]: thread.id });
    postAgentWords(store, { thread_id: thread.id, agent_id: agent.id, text, note, unread: false });
    return store.threads.get(thread.id) ?? thread;
  });
}

/** The account a chat sets up, while it is there and that chat's agent still answers people on it. */
export function setupOf(store: Store, threadId: string): string | undefined {
  const channel = store.threads.context(threadId).channel_setup?.channel;
  const account = channel ? store.settings.read("channels").find((c) => c.id === channel) : undefined;
  const answers = account && (account.contacts_agent_id ?? account.agent_id);
  return answers && store.threads.get(threadId)?.agent_ids[0] === answers ? account.id : undefined;
}

/** Whether an account may be set up from this chat: the one opened for it, or any chat of the owner with the super-agent. */
export function setsUp(store: Store, threadId: string, channel?: string): boolean {
  const own = setupOf(store, threadId);
  if (own) return channel === undefined || own === channel;
  const thread = store.threads.get(threadId);
  if (!thread || store.threads.context(threadId).channel_setup) return false;
  return store.agents.get(thread.agent_ids[0] ?? "")?.kind === "secretary";
}

/** An account taken out: its id may be used again by another. */
export function forgetSetup(store: Store, channel: string): void {
  const { [channel]: gone, ...rest } = store.settings.read("channel_setups");
  if (gone) store.settings.write("channel_setups", rest);
}
