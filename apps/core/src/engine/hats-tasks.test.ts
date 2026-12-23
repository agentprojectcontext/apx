// The owner's say over work holds for a hat as for an agent: whose work a card shows is what a yes starts, and giving
// work to a hat asks as giving it to an agent does (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { askedApart } from "../domain/separate-work.ts";
import { waitFor } from "../testkit/wait.ts";
import { asCall, hatsProject } from "./hats.test-support.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
let chat = "";
beforeEach(async () => {
  h = await hatsProject();
  await h.apply();
  chat = await h.chat();
});
afterEach(() => h.close());

const TITLE = "Home page copy";
const work = () => ({ title: TITLE, description: "Rework the copy.", goal: "Copy reworked", project: h.project });
const made = () => h.store.tasks.list({ limit: 200 }).find((t) => t.title === TITLE);
const sessions = () => h.store.threads.byTask(made()?.id ?? "").length;
/** A change to the task as the agent makes it from the turn of the owner's last message. */
const asAgent = (change: object) =>
  h.callAs(
    "tasks.update",
    { task: made()?.id, ...change },
    { actor: "agent", agent: { id: SUPER_AGENT_ID, run_id: h.store.runs.latestId(chat) ?? "", thread_id: chat } },
  );
/** What the agent does in a turn the owner's words start: the call goes through its tool. */
const does = (words: string, tool: string, args: object) => h.send(chat, `${words}\n${asCall(tool, args)}`);

test("giving unstarted work to a hat leaves it for the owner to accept, as giving it to an agent does", async () => {
  await does("What do you think of the copy?", "task_create", { ...work(), proposal_intent: "capture" });
  await does("And now?", "task_update", { task: made()?.id, assignee: h.reviewer });
  assert.deepEqual([made()?.proposed, made()?.assignee, made()?.hat], [true, SUPER_AGENT_ID, h.reviewer]);
  assert.equal(sessions(), 0, "nothing started");
  await h.send(chat, "dale");
  await asAgent({ proposed: false });
  assert.equal(made()?.proposed, undefined);
  await waitFor(() => sessions() === 1, "its work starts");
  assert.equal(h.store.threads.context(h.store.threads.byTask(made()?.id ?? "")[0]?.id ?? "").hat, h.reviewer);
});

test("a yes starts the work under the hat its card shows, never another", async () => {
  await does("Offer it", "task_create", { ...work(), assignee: h.reviewer, propose: true });
  await h.send(chat, "dale");
  await assert.rejects(asAgent({ proposed: false, assignee: h.writer }), /as the owner read it/);
  assert.equal(made()?.hat, h.reviewer);
  assert.equal(sessions(), 0);
  await asAgent({ proposed: false, assignee: h.reviewer });
  assert.equal(made()?.proposed, undefined);
});

test("from Home, work for a hat is asked on one card, however often the agent reaches for it", async () => {
  const offer = asCall("task_create", { ...work(), assignee: h.reviewer });
  for (const words of ["The copy needs a task", "And the copy?"]) await h.send(HOME_THREAD_ID, `${words}\n${offer}`);
  const cards = h.store.messages
    .list(HOME_THREAD_ID, 50)
    .flatMap((m) => m.parts.filter((p) => p.type === "work_offer"));
  assert.equal(cards.length, 1);
  assert.deepEqual([made()?.proposed, made()?.hat], [true, h.reviewer]);
  assert.equal(sessions(), 0);
});

test("an agent does not change the hat a task has: the owner does", async () => {
  await h.call("tasks.create", { ...work(), assignee: h.reviewer });
  await waitFor(() => sessions() === 1, "its work starts");
  await h.env.settle(h.store.threads.byTask(made()?.id ?? "")[0]?.id ?? "");
  await h.send(chat, "Hello");
  await assert.rejects(asAgent({ assignee: h.writer }), /only the owner changes/);
  await h.call("threads.hat", { thread: chat, hat: "writer" });
  await asAgent({ assignee: SUPER_AGENT_ID });
  assert.equal(made()?.hat, h.reviewer, "nor by taking it from a chat with another on");
  await h.call("tasks.update", { task: made()?.id ?? "", assignee: h.writer });
  assert.equal(made()?.hat, h.writer);
});

test("words that give work to a hat ask for no work apart, and a yes changes no hat", async () => {
  const said = (text: string) => askedApart(h.store, SUPER_AGENT_ID, h.store.runs.latestId(chat) ?? text);
  await h.send(chat, "@reviewer check the home page");
  assert.equal(said("hat"), false);
  assert.equal(h.store.threads.context(chat).hat, h.reviewer);
  for (const yes of ["dale", "sí, arrancala", "yes, please"]) await h.send(chat, yes);
  assert.equal(h.store.threads.context(chat).hat, h.reviewer);
});
