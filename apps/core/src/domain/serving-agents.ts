// Agents made to answer other people on the owner's accounts: they have nothing of the owner's, not even in a chat with
// them (engine/serving.ts), and the owner does not pick them for ordinary chats. See DECISIONS.md#d-338
import { randomBytes } from "node:crypto";
import { nextName, type Thread } from "@apx/protocol";
import { postAgentWords } from "./agent-words.ts";
import type { AgentRecord } from "./agents.ts";
import { HOME_THREAD_ID } from "./seed.ts";
import type { Store } from "./store.ts";

const texts = {
  es: {
    name: "Recepción",
    role: "Atiende a la gente que te escribe",
    hello: (account: string) =>
      `Listo, ya atiendo ${account}. Contame qué hacen, qué te preguntan siempre y cómo querés que conteste.\n\nCon eso te armo el texto. Para que empiece a usarlo con la gente, pegalo en «Lo que sabe y puede responder», en los ajustes de ${account}.`,
  },
  en: {
    name: "Reception",
    role: "Answers the people who write to you",
    hello: (account: string) =>
      `Done, I answer ${account} now. Tell me what you do, what people always ask and how you want me to answer.\n\nI will write the text from that. For me to start using it with people, paste it in "What it knows and can answer", in ${account}'s settings.`,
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

/** A chat of the owner's with who answers an account, opened by the agent's own words; the super-agent's is Home. */
export function openServingChat(store: Store, agent: AgentRecord, account: string): Thread {
  const text = textsOf(store).hello(account);
  const note = `[APX: the owner just put you to answer the people who write to ${JSON.stringify(account)}. You open the chat.]`;
  return store.tx(() => {
    const home = agent.kind === "secretary" ? store.threads.get(HOME_THREAD_ID) : undefined;
    const thread =
      home ??
      store.threads.create({
        kind: "loose",
        title: `${agent.name} · ${account}`.slice(0, 120),
        agent_ids: [agent.id],
        project_id: agent.project_id,
      });
    postAgentWords(store, { thread_id: thread.id, agent_id: agent.id, text, note, unread: false });
    return store.threads.get(thread.id) ?? thread;
  });
}
