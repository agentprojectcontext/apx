// A new account from the moment it connects to its first answer (DECISIONS.md#d-338), on Telegram: nobody is answered nor
// sent a code before the owner finishes it, and the agent made for it has nothing of the owner's.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { NEW_ACCOUNT } from "@apx/protocol";
import { fakeTelegram } from "../channels/fake-telegram.test-support.ts";
import { telegramAdapter } from "../channels/telegram.ts";
import { offeredIn, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

const TOKEN = "123456:TEST-channel-finish";
const ANA = { id: 9001, name: "Ana", username: "ana_acme" };
const LEO = { id: 9002, name: "Leo", username: "leo_acme" };
const PRIVATE = "The owner keeps bees in Northwind";

async function desk(t: TestContext) {
  const tg = await fakeTelegram(TOKEN);
  const llm = scriptedLlm(() => say("Hello from the desk"));
  const env = await startCore({ llm, channelAdapters: { telegram: (c, x) => telegramAdapter(c, x, tg.url) } });
  t.after(async () => {
    await env.core.close();
    await tg.close();
    await env.cleanup();
  });
  const { id } = await env.client.call("channels.add", { type: "telegram", label: "Acme desk", token: TOKEN });
  const saved = async () => {
    const found = (await env.client.call("channels.list", {})).channels.find((c) => c.id === id);
    assert.ok(found);
    return found;
  };
  await waitFor(async () => (await saved()).status === "running", "connected");
  const store = env.core.store;
  const heard = async (who: typeof ANA, words: string) => {
    tg.message(who, words);
    await waitFor(() => {
      const chat = store.threads.byConversation(id, String(who.id));
      return JSON.stringify(chat ? store.messages.list(chat.id) : []).includes(words);
    }, `${who.name} is kept`);
  };
  const runsOf = (who: typeof ANA) => {
    const chat = store.threads.byConversation(id, String(who.id));
    return chat ? store.runs.list(chat.id, 20) : [];
  };
  return { ...env, tg, llm, id, saved, store, heard, runsOf };
}

test("before it is finished nobody gets an answer or a code, and what they said is kept", async (t) => {
  const env = await desk(t);
  await env.heard(ANA, "is anybody there");
  assert.equal((await env.client.call("pairing.list", {})).requests.length, 0);
  assert.equal(env.tg.messagesTo(ANA.id).length, 0);
  assert.equal(env.runsOf(ANA).length, 0);
});

test("a business account answers from the first message, by an agent of its own and with a cap per person", async (t) => {
  const env = await desk(t);
  const before = env.store.agents.list().length;
  const r = await env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "new" } });
  const now = await env.saved();
  const agent = env.store.agents.get(now.contacts_agent_id ?? "");
  assert.ok(agent?.serving);
  assert.equal(env.store.agents.list().length, before + 1);
  assert.equal(now.strangers, "answer");
  assert.equal(now.limits?.per_contact_hour, NEW_ACCOUNT.business.limits.per_contact_hour);
  assert.ok(now.limits.per_contact_hour > 0);
  assert.equal(now.agent_id, "superagent", "the owner still talks to the super-agent there");

  await env.heard(LEO, "what are your prices");
  await waitFor(() => env.tg.messagesTo(LEO.id).length === 1, "answered");
  assert.equal(env.runsOf(LEO)[0]?.agent_id, agent.id);
  assert.equal((await env.client.call("pairing.list", {})).requests.length, 0);
  // What it cannot solve reaches the owner as a task: the one right a new account starts with.
  assert.deepEqual(now.contacts, { requests: true });
  assert.deepEqual(
    offeredIn(env.llm.calls[0]).filter((n) => !["web_search", "web_read"].includes(n)),
    ["pass_request"],
  );

  const chat = env.store.threads.get(r.thread ?? "");
  assert.deepEqual(chat?.agent_ids, [agent.id]);
  assert.match(JSON.stringify(env.store.messages.list(chat.id)), /Acme desk/, "it opens the chat");
  await assert.rejects(
    env.client.call("channels.finish", { id: env.id, line: "personal", answers: { kind: "nobody" } }),
    /set up already/,
    "an account in use is never set up again",
  );
});

test("a personal account answers nobody until the owner accepts, and nobody means only the owner", async (t) => {
  const env = await desk(t);
  await env.client.call("channels.finish", {
    id: env.id,
    line: "personal",
    answers: { kind: "new" },
  });
  const now = await env.saved();
  assert.deepEqual([now.strangers, now.owner_only, now.research], ["ask", undefined, "off"]);
  assert.deepEqual(now.contacts, { requests: true });
  await env.heard(ANA, "hello you");
  assert.equal(env.tg.messagesTo(ANA.id).length, 0);
  assert.equal(env.runsOf(ANA).length, 0);

  const alone = await desk(t);
  const before = alone.store.agents.list().length;
  const r = await alone.client.call("channels.finish", {
    id: alone.id,
    line: "business",
    answers: { kind: "nobody" },
  });
  const kept = await alone.saved();
  assert.deepEqual([kept.owner_only, kept.strangers, r.thread], [true, "ask", undefined]);
  assert.equal(alone.store.agents.list().length, before, "no agent is made");
});

test("an agent that is not there, or a save that fails, leaves the account as it was and no agent behind", async (t) => {
  const env = await desk(t);
  const before = env.store.agents.list().length;
  await assert.rejects(
    env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "agent", agent: "nobody" } }),
    /nobody/,
  );
  await assert.rejects(
    env.client.call("channels.finish", {
      id: env.id,
      line: "business",
      answers: { kind: "agent", agent: "superagent" },
    }),
    /made for that/,
    "the owner's own agents answer nobody else",
  );
  t.mock.method(env.core.channels, "change", async () => {
    throw new Error("the disk is full");
  });
  await assert.rejects(
    env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "new" } }),
    /disk is full|internal/i,
  );
  assert.equal(env.store.agents.list().length, before);
  assert.equal(env.store.agents.former().length, 0);
  assert.equal((await env.saved()).strangers, "ask");
  t.mock.restoreAll();
  await env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "new" } });
  assert.equal((await env.saved()).strangers, "answer", "it can be finished again");
});

test("with the owner too, it has the web and a question, and nothing of theirs", async (t) => {
  const env = await desk(t);
  await env.client.call("agents.create", { slug: "acme-dev", name: "Acme Dev", role: "Developer", prompt: "Code." });
  await env.client.call("owner.set", { name: "Sam", about: PRIVATE });
  const r = await env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "new" } });
  const agent = (await env.saved()).contacts_agent_id ?? "";
  // What its settings say changes neither its reach nor what it is.
  await env.client.call("agents.update", {
    agent,
    name: "Front",
    autonomy: "total",
    tools: ["shell", "file_read", "recall", "delegate"],
  });
  assert.equal(env.store.agents.get(agent)?.serving, true);
  await env.client.call("threads.send", { thread: r.thread ?? "", text: "what do you know about me?" });
  await waitFor(() => env.llm.calls.length > 0, "it answers");
  const call = env.llm.calls[0];
  const offered = offeredIn(call);
  assert.ok(offered.includes("ask_owner"));
  assert.deepEqual(
    offered.filter((n) => !["web_search", "web_read", "ask_owner"].includes(n)).sort(),
    // This chat sets up its account: looking at it and showing a proposal, neither of which changes anything.
    ["channel_propose", "channel_setup"],
  );
  const read = JSON.stringify(call?.messages);
  assert.ok(!read.includes(PRIVATE), "nor what the owner wrote about themselves");
  assert.ok(!read.includes("Acme Dev"), "nor who else is in the team");

  await assert.rejects(
    env.client.call("threads.group", { agent_ids: ["superagent", agent] }),
    /answers other people/,
    "it does not read the owner's group chats",
  );
  await assert.rejects(env.client.call("threads.create", { kind: "code", agent_id: agent }), /coding sessions/);
  // Another agent's team does not list it.
  env.llm.calls.length = 0;
  const other = await env.client.call("threads.create", { kind: "loose", agent_id: "acme-dev" });
  await env.client.call("threads.send", { thread: other.id, text: "hi" });
  await waitFor(() => env.llm.calls.length > 0, "the other answers");
  assert.ok(!JSON.stringify(env.llm.calls[0]?.messages).includes(agent));
});

test("its personality is what people are answered with, and an account in use can be left to a new one", async (t) => {
  const env = await desk(t);
  await env.client.call("channels.finish", {
    id: env.id,
    line: "business",
    answers: { kind: "new", name: "Desk", personality: "You are calm and never use slang." },
  });
  const first = await env.saved();
  const one = first.contacts_agent_id ?? "";
  assert.equal((await env.client.call("channels.guide", { agent: one })).text, "You are calm and never use slang.");
  await env.heard(LEO, "good morning");
  await waitFor(() => env.tg.messagesTo(LEO.id).length === 1, "answered");
  assert.match(JSON.stringify(env.llm.calls), /never use slang/);

  const r = await env.client.call("channels.answerer", { id: env.id, name: "Night desk" });
  const now = await env.saved();
  assert.equal(now.contacts_agent_id, r.agent);
  assert.ok(env.store.agents.get(r.agent)?.serving);
  assert.deepEqual([now.strangers, now.limits, now.label], [first.strangers, first.limits, first.label]);
  assert.ok((first.limits?.per_account_hour ?? 0) > 0, "however many write, an hour has an end");

  // Nothing the owner could not see in the field is told to people.
  await env.client.call("channels.guide.set", { agent: r.agent, text: "Be\u200b brief\u202e." });
  assert.equal((await env.client.call("channels.guide", { agent: r.agent })).text, "Be brief.");

  await env.client.call("channels.set", {
    id: env.id,
    channel: {
      type: "telegram",
      agent_id: now.agent_id,
      enabled: now.enabled,
      strangers: now.strangers,
      owner_thread: now.owner_thread,
      owner_only: true,
    },
  });
  await env.client.call("channels.answerer", { id: env.id, name: "Late desk" });
  assert.equal(
    (await env.saved()).owner_only,
    true,
    "a new agent does not open an account that answers only its owner",
  );
});

/** An account answered by the super-agent, as the old ones were, with two people who wrote. */
async function oldDesk(t: TestContext) {
  const env = await desk(t);
  await env.client.call("channels.finish", { id: env.id, line: "business", answers: { kind: "new", name: "First" } });
  const { contacts_agent_id: first = "", ...cfg } = await env.saved();
  env.store.settings.write(
    "channels",
    env.store.settings.read("channels").map((c) => {
      const { contacts_agent_id: _none, ...rest } = c;
      return c.id === env.id ? rest : c;
    }),
  );
  await env.core.channels.set(env.id, {
    type: "telegram",
    label: cfg.label,
    enabled: true,
    agent_id: "superagent",
    strangers: "answer",
    concurrency: "queue",
    owner_thread: "home",
  });
  for (const who of [ANA, LEO]) await env.heard(who, "hi");
  const person = (who: typeof ANA) => {
    const p = env.store.persons.byAddress(env.id, String(who.id));
    assert.ok(p);
    return p;
  };
  const chatOf = (who: typeof ANA) => env.store.threads.byConversation(env.id, String(who.id))?.agent_ids[0];
  return { ...env, first, person, chatOf };
}

test("an account is left to a new agent with its face, and put back to who answered before", async (t) => {
  const env = await oldDesk(t);
  const agents = env.store.agents.list().length;
  const r = await env.client.call("channels.answerer", {
    id: env.id,
    name: "Front",
    blob: "mint",
    personality: "Warm.",
  });
  assert.equal((await env.saved()).contacts_agent_id, r.agent);
  assert.equal(env.store.agents.get(r.agent)?.blob, "mint");
  assert.deepEqual(r.before, { made: true, people: [] });

  await env.client.call("channels.answerer_back", { id: env.id, agent: r.agent, before: r.before });
  assert.equal((await env.saved()).contacts_agent_id, undefined, "the super-agent answers again");
  assert.equal(env.store.agents.list().length, agents, "one that never worked is not kept");
  assert.equal((await env.client.call("channels.guide", { agent: "superagent" })).text, "");
});

test("only the contacts picked go to another agent, with their chats, and come back", async (t) => {
  const env = await oldDesk(t);
  const [ana, leo] = [env.person(ANA), env.person(LEO)];
  await env.client.call("contacts.set", { id: leo.id, name: leo.name, agent_id: env.first });
  const r = await env.client.call("channels.answerer", { id: env.id, name: "Second", people: [ana.id, leo.id] });
  assert.equal((await env.saved()).contacts_agent_id, undefined, "the account is as it was");
  assert.deepEqual([env.person(ANA).agent_id, env.person(LEO).agent_id], [r.agent, r.agent]);
  assert.deepEqual([env.chatOf(ANA), env.chatOf(LEO)], [r.agent, r.agent]);

  // One of them was given to somebody else since: that stays.
  await env.client.call("contacts.set", { id: ana.id, name: ana.name, agent_id: env.first });
  await env.client.call("channels.answerer_back", { id: env.id, agent: r.agent, before: r.before });
  assert.deepEqual([env.person(ANA).agent_id, env.person(LEO).agent_id], [env.first, env.first]);
  assert.equal(env.chatOf(LEO), env.first);
  assert.equal(env.store.agents.get(r.agent), undefined);

  const same = await env.client.call("channels.answerer", { id: env.id, agent: env.first, people: [ana.id] });
  assert.equal(same.agent, env.first);
  await env.client.call("channels.answerer_back", { id: env.id, agent: env.first, before: same.before });
  assert.ok(env.store.agents.get(env.first), "an agent the owner had is never taken away");
});

test("leaving an account to somebody is refused whole: a wrong agent, or a person who is not on it", async (t) => {
  const env = await oldDesk(t);
  const ana = env.person(ANA);
  const agents = env.store.agents.list().length;
  const call = (p: object) => env.client.call("channels.answerer", { id: env.id, ...p });
  await assert.rejects(call({ agent: "superagent" }), /made for that/);
  await assert.rejects(call({ agent: "nobody" }), /nobody/);
  const other = await env.client.call("contacts.set", { name: "Kim", role: "contact" });
  await assert.rejects(call({ name: "Front", people: [ana.id, other.id] }), /contact/);
  await assert.rejects(call({ name: "Front", people: ["owner"] }), /contact|owner/);
  assert.equal(env.person(ANA).agent_id, undefined);
  t.mock.method(env.core.channels, "change", async () => {
    throw new Error("the disk is full");
  });
  await assert.rejects(call({ name: "Front" }), /disk is full|internal/i);
  assert.equal(env.store.agents.list().length, agents);
  assert.equal(env.store.agents.former().length, 0);
});

test("one that answered somebody stays in the team when the owner goes back", async (t) => {
  const env = await oldDesk(t);
  const r = await env.client.call("channels.answerer", { id: env.id, name: "Front", people: [env.person(ANA).id] });
  await env.heard(ANA, "are you there");
  await waitFor(() => env.runsOf(ANA).some((x) => x.agent_id === r.agent), "it answers her");
  await env.client.call("channels.answerer_back", { id: env.id, agent: r.agent, before: r.before });
  assert.equal(env.person(ANA).agent_id, undefined);
  assert.ok(env.store.agents.get(r.agent));
});

test("an account that answered only the owner does again when the owner goes back, also once it was opened", async (t) => {
  const env = await oldDesk(t);
  const { id: _id, ...now } = env.store.settings.read("channels").find((c) => c.id === env.id) as { id: string };
  await env.core.channels.set(env.id, { ...now, owner_only: true } as never);
  const r = await env.client.call("channels.answerer", { id: env.id, name: "Front" });
  assert.equal(r.before.owner_only, true);
  assert.equal((await env.saved()).owner_only, true, "opening it is a save of its own");
  await env.core.channels.set(env.id, { ...now, contacts_agent_id: r.agent } as never);
  await env.client.call("channels.answerer_back", { id: env.id, agent: r.agent, before: r.before });
  const back = await env.saved();
  assert.deepEqual([back.owner_only, back.contacts_agent_id], [true, undefined]);
});

test("what was taken from an account while an agent was being changed stays taken", async (t) => {
  const env = await oldDesk(t);
  const { id: _id, ...now } = env.store.settings.read("channels").find((c) => c.id === env.id) as { id: string };
  await env.core.channels.set(env.id, { ...now, contacts: { notes: true } } as never);
  const taken = env.core.channels.set(env.id, { ...now, contacts: { notes: false } } as never);
  await env.client.call("channels.answerer", { id: env.id, name: "Front" });
  await taken;
  assert.deepEqual((await env.saved()).contacts, { notes: false });
});

test("a hat of a project that answered before answers again, on the account and for one person", async (t) => {
  const env = await oldDesk(t);
  const ana = env.person(ANA);
  const { id: _id, ...now } = env.store.settings.read("channels").find((c) => c.id === env.id) as { id: string };
  const hat = env.first;
  await env.core.channels.set(env.id, { ...now, contacts_agent_id: hat } as never);
  env.store.persons.update(ana.id, { agent_id: hat });
  // Its project took one agent since: this one is a hat of it, which still answers where it did.
  const { active, serves } = env.store.agents;
  t.mock.method(env.store.agents, "active", (id: string) => id !== hat && active(id));
  t.mock.method(env.store.agents, "serves", (id: string) => id === hat || serves(id));
  for (const people of [undefined, [ana.id]]) {
    const r = await env.client.call("channels.answerer", { id: env.id, name: "Front", ...(people ? { people } : {}) });
    await env.client.call("channels.answerer_back", { id: env.id, agent: r.agent, before: r.before });
  }
  assert.deepEqual([(await env.saved()).contacts_agent_id, env.person(ANA).agent_id], [hat, hat]);
});
