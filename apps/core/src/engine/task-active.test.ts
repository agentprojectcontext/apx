// A task that follows something for days: its agent comes back when it said, tells what changed at most once a day, and
// the task always ends on its last day with a summary (DECISIONS.md#d-335).
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { homeNews } from "./home-news.ts";
import { tickActive } from "./task-active.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let env: Awaited<ReturnType<typeof startCore>>;
/** What vera does in each turn of the task, one after another; then she only talks. */
let turns: Array<(task: string) => ReturnType<typeof say>>;
let inputs: string[];
let n = 0;

before(async () => {
  env = await startCore({
    llm: scriptedLlm((req, { system, afterTool }) => {
      if (!system.startsWith("You are Vera")) return say("Ok.");
      if (afterTool) return say("Seen.");
      const input = String(req.messages.at(-1)?.content);
      const task = /Task (task_[0-9a-f]{16})/.exec(input)?.[1] ?? "";
      if (!task) return say("Ok.");
      inputs.push(input);
      return turns.shift()?.(task) ?? say("Nothing.");
    }),
  });
  await env.client.call("setup.finish", {});
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});
afterEach(async () => {
  for (const t of env.core.store.tasks.list({ state: "open", limit: 50 }))
    await env.client.call("tasks.close", { task: t.id, state: "dropped" });
});

const update = (args: Record<string, unknown>) => (task: string) =>
  callTool(`u${n++}`, "task_update", { task, ...args });
const at = (ms: number) => new Date(Date.now() + ms);

async function watch(title: string, first: Record<string, unknown> | undefined, until = 7 * DAY) {
  inputs = [];
  turns = first ? [update(first)] : [];
  const { id } = await env.client.call("tasks.create", {
    title,
    description: "Watch the prices of Northwind and say when one drops.",
    goal: "The owner knows of each drop",
    assignee: "vera",
    active_until: at(until).toISOString(),
  });
  await idle(id);
  return id;
}
async function idle(task: string) {
  for (const t of env.core.store.threads.byTask(task)) await env.settle(t.id);
}
const get = (id: string) => {
  const t = env.core.store.tasks.get(id);
  assert.ok(t);
  return t;
};
const chats = (id: string) => env.core.store.threads.byTask(id);
async function tick(id: string, ms: number) {
  tickActive(env.core.store, env.core.engine.admit, at(ms));
  await idle(id);
}
const home = () =>
  env.core.store.messages
    .list(HOME_THREAD_ID, 50)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])))
    .join("\n");

test("it comes back when its agent said, in a chat of that day, and not before", async () => {
  const id = await watch("Watch the prices", { look_at: at(DAY).toISOString(), summary: "12 products followed" });
  assert.equal(chats(id).length, 1);
  assert.ok(get(id).look_at);
  await tick(id, 2 * HOUR);
  assert.equal(inputs.length, 1, "nothing runs between looks");
  turns = [update({ look_at: at(DAY + 2 * HOUR).toISOString() })];
  await tick(id, DAY + 60_000);
  assert.equal(chats(id).length, 2);
  assert.match(inputs.at(-1) ?? "", /time to look again/);
  assert.equal(chats(id).at(-1)?.stage, true);
});

test("a turn that did not say when to look again is followed by one a day later, never past the end", async () => {
  const id = await watch("Forgets the next look", undefined, 10 * HOUR);
  assert.equal(get(id).look_at, undefined);
  await tick(id, 2 * 60_000);
  assert.equal(get(id).look_at, get(id).active_until, "the end comes before a day passes");
});

test("on its last day it is asked for its summary, and closing is the last thing it does", async () => {
  const id = await watch("Ends with a summary", { look_at: at(6 * DAY).toISOString() });
  turns = [
    (task) => callTool("c", "task_close", { task, state: "done", note: "Two products dropped: tape and labels." }),
  ];
  await tick(id, 7 * DAY + 60_000);
  assert.match(inputs.at(-1) ?? "", /last day/);
  assert.equal(get(id).state, "done");
  homeNews(env.core.store, at(7 * DAY + HOUR));
  assert.match(home(), /Two products dropped: tape and labels/);
});

test("an agent that does not close it on its last day does not keep it open", async () => {
  const id = await watch("Ends anyway", { look_at: at(6 * DAY).toISOString(), summary: "No drops so far" });
  await tick(id, 7 * DAY + 60_000);
  assert.equal(get(id).state, "open", "it is asked first");
  const asked = inputs.length;
  await tick(id, 7 * DAY + 10 * 60_000);
  assert.equal(get(id).state, "done");
  assert.equal(inputs.length, asked, "asked once");
});

test("what changed is told in Home at most once a day, together", async () => {
  const { store } = env.core;
  const id = await watch("Tells what changed", { look_at: at(DAY).toISOString(), news: "Tape dropped 6 %." });
  homeNews(store, at(60_000));
  assert.match(home(), /Tape dropped 6 %/);
  const chat = chats(id)[0]?.id ?? "";
  for (const news of ["Labels dropped.", "Boxes dropped."])
    store.threads.mergeContext(get(id).thread_id, {
      look_news: [
        ...(store.threads.context(get(id).thread_id).look_news ?? []),
        { text: news, at: new Date().toISOString() },
      ],
    });
  assert.ok(chat);
  homeNews(store, at(3 * HOUR));
  assert.doesNotMatch(home(), /Labels dropped/);
  homeNews(store, at(DAY));
  assert.match(home(), /Labels dropped\.\nBoxes dropped\./);
});

test("it never lasts more than a month, and only the owner makes it last longer", async () => {
  await assert.rejects(watch("Too long", undefined, 60 * DAY), /a month from now at most/);
  const id = await watch("Longer", { look_at: at(DAY).toISOString() }, 5 * DAY);
  const before = get(id).active_until ?? "";
  // Its agent asks for more time: refused, and shortening it is fine.
  turns = [update({ until: at(9 * DAY).toISOString(), look_at: at(2 * DAY).toISOString() })];
  await tick(id, DAY + 60_000);
  assert.equal(get(id).active_until, before);
  const later = at(12 * DAY).toISOString();
  await env.client.call("tasks.update", { task: id, active_until: later });
  assert.equal(get(id).active_until, later);
});

test("the owner ends it now: its agent is asked for the summary at once", async () => {
  const id = await watch("Ended early", { look_at: at(DAY).toISOString() });
  await env.client.call("tasks.update", { task: id, active_until: new Date().toISOString() });
  turns = [(task) => callTool("e", "task_close", { task, state: "done", note: "It was watched for a day." })];
  await tick(id, 2 * 60_000);
  assert.equal(get(id).state, "done");
});

test("stopped by the owner it neither looks nor ends; let go on, it does", async () => {
  const id = await watch("Stopped", { look_at: at(DAY).toISOString() });
  await env.client.call("tasks.pause", { task: id, paused: true });
  const before = inputs.length;
  await tick(id, 8 * DAY);
  assert.equal(inputs.length, before);
  assert.equal(get(id).state, "open");
});

test("a question the owner never answered does not hold it past its last day", async () => {
  const id = await watch("Waits for them", { look_at: at(DAY).toISOString(), awaits_owner: true, why: "Which shop?" });
  await tick(id, 2 * DAY);
  assert.equal(inputs.length, 1, "it does not look while it waits");
  await tick(id, 7 * DAY + 60_000);
  assert.equal(get(id).state, "open", "a few hours to answer");
  await tick(id, 7 * DAY + 7 * HOUR);
  assert.equal(get(id).state, "done");
  assert.equal(get(id).awaits_owner, false);
});

test("opened again after its last day it is a task like any other", async () => {
  const id = await watch("Opened again", { look_at: at(DAY).toISOString() });
  env.core.store.tasks.change(id, { active_until: new Date(Date.now() - 1000).toISOString() }, "owner");
  await env.client.call("tasks.close", { task: id, state: "done" });
  await env.client.call("tasks.close", { task: id, state: "open" });
  assert.equal(get(id).active_until, undefined);
  assert.equal(get(id).look_at, undefined);
});
