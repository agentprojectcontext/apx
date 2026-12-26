import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { taskContactUpdates } from "../domain/task-contact-updates.ts";
import { audienceOf } from "../engine/audience.ts";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { contactHolder, contactToolNames } from "./contact.ts";

type Request = {
  kind: "request" | "appointment";
  summary: string;
  when?: string;
  details?: string;
  task?: string | null;
};
const llm = scriptedLlm((req, { said, afterTool }) => {
  const text =
    /<(?:owner_instruction|channel_message)[^>]*>\n([\s\S]*?)\n<\/(?:owner_instruction|channel_message)>/.exec(
      said,
    )?.[1] ?? said;
  const plan = JSON.parse(text) as { args: Request; choose?: string | null; updates?: Request[] };
  if (afterTool) {
    const start = req.messages.findLastIndex((message) => message.role === "user");
    const index = req.messages.slice(start + 1).filter((message) => message.role === "tool").length - 1;
    const next = plan.updates?.[index];
    if (next) return callTool(`update_${index}`, "pass_request", next);
    if (String(req.messages.at(-1)?.content).startsWith("No task changed.") && plan.choose !== undefined)
      return callTool("save", "pass_request", { ...plan.args, task: plan.choose });
    return say("Passed on.");
  }
  return callTool("check", "pass_request", plan.args);
});
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

async function contact(o: { project?: string; agent?: string } = {}) {
  const person = await env.client.call("contacts.set", {
    name: "Acme Buyer",
    perms: { requests: true, appointments: "note" },
  });
  const thread = env.core.store.threads.create({
    kind: "channel",
    title: person.name,
    agent_ids: [o.agent ?? "superagent"],
    ...(o.project ? { project_id: o.project } : {}),
    channel: { id: "test", conversation: person.id, person_id: person.id },
  });
  return {
    person,
    thread,
    tasks: () => env.core.store.tasks.list({ person: person.id, state: "open", limit: 200 }),
    async submit(args: Request, choose?: string | null, inThread = thread.id, updates?: Request[]) {
      const text = JSON.stringify({ args, choose, updates });
      env.core.store.messages.add({ thread_id: inThread, author: { kind: "user" }, parts: [{ type: "text", text }] });
      env.core.engine.admit({
        thread_id: inThread,
        agent_id: o.agent ?? "superagent",
        trigger: "channel",
        origin: {
          kind: "channel",
          channel: "test",
          conversation: person.id,
          person_id: person.id,
          name: person.name,
          role: "contact",
        },
        text,
      });
      const result = await env.settle(inThread);
      assert.equal(result.runs[0]?.state, "completed", JSON.stringify(result.runs[0]));
      const steps = env.core.store.runs.steps(result.runs[0]?.id ?? "");
      return { steps, result: steps.at(-1)?.result ?? "" };
    },
  };
}

test("a call confirmation updates its original task instead of creating another one", async () => {
  const c = await contact();
  await c.submit({
    kind: "appointment",
    summary: "Confirm a time for the pricing call",
    details: "Discuss the quote.",
  });
  const first = c.tasks()[0];
  assert.ok(first);
  const { events } = await env.client.call("tasks.get", { task: first.id });
  assert.deepEqual([first.awaits_owner, events.map((e) => e.op)], [true, ["create"]], "it waits from its first write");
  await env.client.call("tasks.update", {
    task: first.id,
    title: "Owner's private title",
    description: `${first.description}\nPrivate negotiation notes.`,
    awaits_owner: false,
    status: "doing",
  });
  const updated = await c.submit(
    { kind: "appointment", summary: "Accepts the proposed call time; prepare meeting link", when: "Monday 17:30" },
    first.id,
  );
  assert.equal(c.tasks().length, 1);
  const task = c.tasks()[0];
  assert.equal(task?.id, first.id);
  assert.equal(task?.thread_id, first.thread_id);
  assert.equal(task?.status, "doing");
  assert.equal(task?.awaits_owner, true);
  assert.equal(task?.title, "Owner's private title", "what the owner wrote stays theirs once they took it on");
  assert.equal(task?.description, `${first.description}\nPrivate negotiation notes.`);
  const [news] = (await env.client.call("tasks.get", { task: first.id })).contact_updates;
  assert.match(news?.summary ?? "", /Accepts the proposed call time/);
  assert.equal(news?.when, "Monday 17:30");
  await c.submit({ kind: "appointment", summary: "Now asks for Tuesday" }, first.id);
  assert.equal(c.tasks()[0]?.title, "Owner's private title", "nor does a second one, now that it waits again");
  assert.equal((await env.client.call("tasks.get", { task: first.id })).contact_updates.length, 2);
  assert.match(updated.steps[0]?.result ?? "", /Confirm a time for the pricing call/);
  assert.doesNotMatch(updated.steps[0]?.result ?? "", /private title|Private negotiation notes/);
  assert.match(updated.result, /beside their task/);
  assert.equal(
    (await env.client.call("tasks.get", { task: first.id })).events.filter((e) => e.op === "create").length,
    1,
  );
});

test("an unrelated request creates a second task only after reading existing requests", async () => {
  const c = await contact();
  await c.submit({ kind: "request", summary: "Send the quote" });
  const first = c.tasks()[0];
  const checked = await c.submit({ kind: "request", summary: "Order oat milk", task: null });
  assert.match(checked.result, /No task changed/);
  assert.equal(c.tasks().length, 1);
  const created = await c.submit({ kind: "request", summary: "Order oat milk" }, null);
  assert.equal(created.steps.length, 2);
  assert.equal(c.tasks().length, 2);
  assert.equal(env.core.store.tasks.get(first?.id ?? "")?.title, first?.title);
  assert.ok(c.tasks().some((t) => /Order oat milk/.test(t.title)));
});

test("the selected request changes, not the most recent unrelated one", async () => {
  const c = await contact();
  await c.submit({ kind: "appointment", summary: "Pricing call" });
  const pricing = c.tasks()[0];
  assert.ok(pricing);
  await c.submit({ kind: "appointment", summary: "Technical review" }, null);
  const review = c.tasks().find((t) => /Technical review/.test(t.title));
  assert.ok(review);
  await c.submit({ kind: "appointment", summary: "Pricing call moved to Tuesday", when: "Tuesday 11:00" }, pricing.id);
  assert.equal(c.tasks().length, 2);
  const kept = env.core.store.tasks.get(pricing.id);
  assert.deepEqual(
    [kept?.title, kept?.description],
    [pricing.title, pricing.description],
    "its words stay as they were",
  );
  const { contact_updates } = await env.client.call("tasks.get", { task: pricing.id });
  assert.deepEqual(
    contact_updates.map((u) => [u.summary, u.when]),
    [["Pricing call moved to Tuesday", "Tuesday 11:00"]],
  );
  assert.deepEqual(env.core.store.tasks.get(review.id), review);
});

test("updates still work at the five-request cap while unrelated creation is refused", async () => {
  const c = await contact();
  for (let i = 0; i < 5; i++) await c.submit({ kind: "request", summary: `Order item ${i}` }, null);
  const target = c.tasks()[0];
  assert.ok(target);
  assert.equal(c.tasks().length, 5);
  const updated = await c.submit({ kind: "request", summary: "Order item with express shipping" }, target.id);
  assert.match(updated.result, /beside their task/);
  const blocked = await c.submit({ kind: "request", summary: "A sixth unrelated request" }, null);
  assert.match(blocked.result, /5 requests waiting/);
  assert.equal(c.tasks().length, 5);
});

test("people the owner does not know cannot fill their tasks with made-up names; who they know still gets through", async () => {
  const { store } = env.core;
  const left: string[] = [];
  for (let i = 0; i < 50; i++) {
    const person_id = store.persons.create({ name: `Someone ${i}`, role: "contact" }).id;
    const channel = { id: "test", conversation: `x${i}`, person_id };
    const thread = store.threads.create({ kind: "channel", title: "Someone", agent_ids: ["superagent"], channel }).id;
    const task = { title: `Ask ${i}`, status: "todo", person_id, thread_id: thread, by: "superagent" };
    left.push(store.tasks.create({ ...task, from: { thread, run: "run_x" } }).id);
  }
  // Cleared the same day, they still count: room is not made by looking at them.
  for (const task of left.slice(0, 30)) await env.client.call("tasks.close", { task, state: "done" });
  const c = await contact();
  store.persons.link(c.person.id, { channel: "test", external_id: "acme-buyer" });
  assert.match((await c.submit({ kind: "request", summary: "Order oat milk" }, null)).result, /too many requests/);
  assert.equal(c.tasks().length, 0);
  store.persons.update(c.person.id, { relation: "client" });
  assert.match((await c.submit({ kind: "request", summary: "Order oat milk" }, null)).result, /passed on/);
  for (const task of left) await env.client.call("tasks.delete", { task });
});

test("another contact, another chat, owner-created tasks and closed requests cannot be changed", async () => {
  const c = await contact();
  const other = await contact();
  await other.submit({ kind: "request", summary: "Other contact request" });
  const foreign = other.tasks()[0];
  assert.ok(foreign);
  const own = await env.client.call("tasks.create", { title: "Private owner task", person: c.person.id });
  await c.submit({ kind: "request", summary: "Original request" });
  const original = c.tasks().find((t) => t.id !== own.id);
  assert.ok(original);
  const secondChat = env.core.store.threads.create({
    kind: "channel",
    title: "Other chat",
    agent_ids: ["superagent"],
    channel: { id: "other", conversation: c.person.id, person_id: c.person.id },
  });
  const otherChat = await c.submit(
    { kind: "request", summary: "Replace it", task: original.id },
    undefined,
    secondChat.id,
  );
  assert.match(otherChat.result, /not updated/);
  for (const id of [foreign.id, own.id, "task_missing"]) {
    const blocked = await c.submit({ kind: "request", summary: "Replace it", task: id });
    assert.match(blocked.result, /not updated/);
  }
  await env.client.call("tasks.close", { task: original.id, state: "done" });
  const closed = await c.submit({ kind: "request", summary: "Replace closed request", task: original.id });
  assert.match(closed.result, /not updated/);
  assert.equal(env.core.store.tasks.get(original.id)?.state, "done");
  assert.deepEqual(env.core.store.tasks.get(foreign.id), foreign);
  assert.equal(env.core.store.tasks.get(own.id)?.title, "Private owner task");
});

test("a request cannot change an appointment when its appointment permission was revoked", async () => {
  const c = await contact();
  await c.submit({ kind: "appointment", summary: "Pricing call" });
  const original = c.tasks()[0];
  assert.ok(original);
  await env.client.call("contacts.set", { id: c.person.id, name: c.person.name, perms: { appointments: "off" } });
  const revoked = await c.submit({ kind: "appointment", summary: "Move call", task: original.id });
  assert.match(revoked.result, /does not take appointments/);
  const wrongKind = await c.submit({ kind: "request", summary: "Change appointment as request", task: original.id });
  assert.match(wrongKind.result, /not updated/);
  assert.deepEqual(c.tasks()[0], original);
});

test("unrelated owner tasks cannot hide an older request from lookup", async () => {
  const c = await contact();
  await c.submit({ kind: "request", summary: "An older open request" });
  const original = c.tasks()[0];
  assert.ok(original);
  for (let i = 0; i < 55; i++)
    await env.client.call("tasks.create", { title: `Private owner task ${i}`, person: c.person.id });
  const checked = await c.submit({ kind: "request", summary: "Extra information for older request" });
  assert.match(checked.result, new RegExp(original.id));
  assert.doesNotMatch(checked.result, /Private owner task/);
  assert.equal(c.tasks().length, 56);
});

test("a full description keeps owner notes and exposes only explicitly passed-on contact updates", async () => {
  const c = await contact();
  await c.submit({ kind: "request", summary: "Send the quote" });
  const original = c.tasks()[0];
  assert.ok(original);
  const notes = "x".repeat(10_000);
  await env.client.call("tasks.update", { task: original.id, description: notes, awaits_owner: false });
  let liveUpdates: ReturnType<typeof taskContactUpdates> = [];
  const stop = env.core.bus.on((event) => {
    if (event.type === "task.updated" && event.task.id === original.id)
      liveUpdates = taskContactUpdates(env.core.store, event.task);
  });
  const updated = await c.submit(
    { kind: "request", summary: "Send revised quote", details: "Include delivery. @owner" },
    original.id,
  );
  stop();
  assert.equal(
    liveUpdates[0]?.details,
    "Include delivery. @owner",
    "the committed update is readable while its tool is still running",
  );
  assert.match(updated.result, /beside their task/);
  assert.equal(c.tasks().length, 1);
  const task = c.tasks()[0];
  assert.equal(task?.description, notes);
  assert.equal(task?.awaits_owner, true);
  assert.match(task?.title ?? "", /Send the quote/);
  const chat = await env.client.call("threads.get", { thread: original.thread_id });
  assert.equal(chat.messages.length, 0, "contact updates never write comments");
  assert.equal(chat.runs.length, 0, "contact text starts no task work");
  const detail = await env.client.call("tasks.get", { task: original.id });
  assert.deepEqual(
    detail.contact_updates.map(({ summary, details }) => ({ summary, details })),
    [{ summary: "Send revised quote", details: "Include delivery. @owner" }],
  );
  assert.equal(detail.sessions.length, 0, "mentions in the contact's text cannot start sessions");
  assert.equal(detail.task.assignee, undefined);
  assert.deepEqual(detail.task.asked ?? [], [], "contact updates never become owner instructions");
  env.core.store.messages.add({
    thread_id: c.thread.id,
    author: { kind: "user" },
    parts: [{ type: "text", text: "Private later conversation" }],
  });
  assert.deepEqual((await env.client.call("tasks.get", { task: original.id })).contact_updates, detail.contact_updates);
});

test("each committed call in a turn becomes an update of its own, which survives source deletion", async () => {
  const c = await contact();
  await c.submit({ kind: "request", summary: "Quote" });
  const original = c.tasks()[0];
  assert.ok(original);
  const { result } = await c.submit({ task: original.id, kind: "request", summary: "Small" }, undefined, c.thread.id, [
    { task: original.id, kind: "request", summary: "Revised quote", when: "Tuesday", details: "Include delivery" },
  ]);
  assert.match(result, /beside their task/);
  const before = await env.client.call("tasks.get", { task: original.id });
  assert.equal(before.task.description, original.description);
  assert.deepEqual(
    before.contact_updates.map(({ summary, when, details }) => ({ summary, when, details })),
    [
      { summary: "Small", when: undefined, details: undefined },
      { summary: "Revised quote", when: "Tuesday", details: "Include delivery" },
    ],
  );
  const receipt = env.core.store.tasks.events(original.id).findLast((event) => event.data.contact_update);
  assert.equal(receipt?.data.from_call, "update_0");
  const run = String(receipt?.data.from_run);
  env.core.store.runs.beginStep(run, {
    effect: "test-uncommitted-request",
    call_id: "not_committed",
    tool: "pass_request",
    args: {
      task: original.id,
      kind: "request",
      summary: "Do not expose",
      details: "Never committed",
    },
  });
  assert.deepEqual((await env.client.call("tasks.get", { task: original.id })).contact_updates, before.contact_updates);
  env.core.store.runs.endStep(run, "not_committed", "error", "Not updated");
  await env.client.call("threads.delete", { thread: c.thread.id });
  const after = await env.client.call("tasks.get", { task: original.id });
  assert.deepEqual(after.contact_updates, before.contact_updates);
  assert.equal(after.task.description, before.task.description);
});

test("in a chat a project's head answers, a confirmation updates the request it left there", async () => {
  const { project } = await env.client.call("projects.create", { name: "Acme sales" });
  const head = await env.client.call("agents.create", {
    project_id: project.id,
    slug: "acme-sales-head",
    name: "Head",
  });
  const c = await contact({ project: project.id, agent: head.id });
  await c.submit({ kind: "appointment", summary: "Pricing call" });
  const first = c.tasks()[0];
  assert.equal(first?.project_id, project.id, "the request is left in the chat's project");
  const updated = await c.submit(
    { kind: "appointment", summary: "Pricing call on Tuesday", when: "Tuesday" },
    first?.id,
  );
  assert.match(updated.steps[0]?.result ?? "", /Pricing call/, "the open request is found");
  assert.match(updated.result, /beside their task/);
  assert.equal(c.tasks().length, 1);
  const { contact_updates } = await env.client.call("tasks.get", { task: first?.id ?? "" });
  assert.equal(contact_updates[0]?.when, "Tuesday");
});

test("a contact's chat follows its account's rights for contacts, unless the owner set one for that person", async () => {
  const { store } = env.core;
  const saved = store.settings.read("channels");
  store.settings.write("channels", [
    ...saved,
    {
      id: "acme-sales",
      type: "whatsapp",
      label: "Acme sales",
      enabled: false,
      agent_id: "superagent",
      strangers: "pair",
      concurrency: "steer",
      owner_thread: "home",
      contacts: { requests: true, notes: true },
    },
  ]);
  try {
    const person = await env.client.call("contacts.set", { name: "Northwind Buyer" });
    const thread = store.threads.create({
      kind: "channel",
      title: person.name,
      agent_ids: ["superagent"],
      channel: { id: "acme-sales", conversation: person.id, person_id: person.id },
    });
    const tools = () => contactToolNames(contactHolder(audienceOf(store, thread)));
    assert.deepEqual(
      [...tools()].sort(),
      ["consult_contact_sources", "pass_request", "propose_contact_update", "search_owner_notes"],
      "the account's rights",
    );
    await env.client.call("contacts.set", { id: person.id, name: person.name, perms: { notes: false } });
    assert.deepEqual([...tools()], ["pass_request"], "what the owner set for them wins");
    await env.client.call("contacts.set", { id: person.id, name: person.name, perms: { notes: null } });
    assert.deepEqual(
      [...tools()].sort(),
      ["consult_contact_sources", "pass_request", "propose_contact_update", "search_owner_notes"],
      "null gives it back to the account",
    );
    // Elsewhere, an account that sets nothing: none.
    const other = store.threads.create({
      kind: "channel",
      title: person.name,
      agent_ids: ["superagent"],
      channel: { id: "test", conversation: `${person.id}-2`, person_id: person.id },
    });
    assert.equal(contactToolNames(contactHolder(audienceOf(store, other))).size, 0);
  } finally {
    store.settings.write("channels", saved);
  }
});

test("a contact's request opens its task in the owner's language", async () => {
  const c = await contact();
  const { settings } = env.core.store;
  const before = settings.get("owner_language");
  try {
    settings.set("owner_language", "es");
    await c.submit({ kind: "request", summary: "Mandar el presupuesto" });
    assert.equal(c.tasks()[0]?.title, `Pedido de ${c.person.name}: Mandar el presupuesto`);
  } finally {
    settings.set("owner_language", before ?? "en");
  }
});
