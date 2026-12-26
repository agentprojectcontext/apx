import assert from "node:assert/strict";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

test("deleting an agent leaves what it did with the super-agent, and starts nothing", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const { store } = env.core;
  const luz = await env.client.call("agents.create", { slug: "luz", name: "Luz", prompt: "Answer." });
  const other = await env.client.call("agents.create", { slug: "nilo", name: "Nilo", prompt: "Answer." });
  const base = {
    type: "telegram",
    enabled: false,
    strangers: "pair",
    concurrency: "steer",
    owner_thread: "home",
  } as const;
  store.settings.write("channels", [
    { ...base, id: "telegram", label: "Sales", agent_id: "superagent", contacts_agent_id: luz.id },
    { ...base, id: "telegram-2", label: "Shop", agent_id: "superagent", contacts_agent_id: other.id },
  ]);
  const ana = store.persons.create({ name: "Ana", role: "contact" });
  store.persons.update(ana.id, { agent_id: luz.id });
  const chat = store.threads.create({
    kind: "channel",
    title: "Ana",
    agent_ids: [luz.id],
    channel: { id: "telegram-2", conversation: "ana", person_id: ana.id },
  });
  const routine = await env.client.call("routines.set", {
    name: "Brief",
    agent: luz.id,
    schedule: { kind: "manual" },
    prompt: "Sum up.",
  });
  const task = store.tasks.create({
    title: "Call back",
    assignee: luz.id,
    status: "todo",
    by: "owner",
    thread_id: "home",
  });
  const runs = () => store.runs.byAgent("superagent", 100).length;
  const before = runs();

  await assert.rejects(
    env.client.call("agents.archive", { agent: luz.id }),
    /Luz answers Sales/,
    "asked for, not assumed",
  );
  await env.client.call("agents.archive", { agent: luz.id, hand_over: true });

  const account = (id: string) => store.settings.read("channels").find((c) => c.id === id);
  const [sales, shop] = [account("telegram"), account("telegram-2")];
  assert.equal(sales?.agent_id, "superagent");
  assert.equal(sales?.contacts_agent_id, undefined, "the super-agent answers the account");
  assert.equal(shop?.contacts_agent_id, other.id, "an account of another agent is not touched");
  assert.equal(store.persons.get(ana.id)?.agent_id, undefined);
  assert.equal(store.threads.get(chat.id)?.agent_ids[0], other.id, "Ana is answered like everyone else there");
  assert.equal(store.routines.get(routine.id)?.agent_id, "superagent");
  assert.equal(store.tasks.get(task.id)?.assignee, "superagent");
  assert.equal(runs(), before, "nothing starts by itself");
  assert.equal(store.agents.active(luz.id), false);
});

test("an agent's chats are the ones it spoke in, not the ones it was only given", async (t) => {
  const env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const { store } = env.core;
  const luz = await env.client.call("agents.create", { slug: "luz", name: "Luz", prompt: "Answer." });
  const thread = await env.client.call("threads.create", { kind: "agent", agent_id: luz.id });
  const sent = await env.client.call("threads.send", { thread: thread.id, text: "Hello" });
  await env.client.call("runs.wait", { run: sent.run.id, timeout_s: 20 });
  store.threads.create({ kind: "agent", title: "Somebody else's", agent_ids: [luz.id] });
  const { chats } = await env.client.call("runs.chats", { agent: luz.id });
  assert.deepEqual(
    chats.map((c) => c.id),
    [thread.id],
  );
});
