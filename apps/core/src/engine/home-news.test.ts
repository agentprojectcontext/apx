// Home tells the owner three things about their tasks, with no model: it ended, it needs them, it got stuck. And every
// task ends: one that waits for them too long expires, one left quiet is asked about once.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { SUPER_AGENT_ID, type Task } from "@apx/protocol";
import { HOME_THREAD_ID, seed } from "../domain/seed.ts";
import { homeNews, WAIT_SEEN_MS } from "./home-news.ts";
import { AGENT, laneFixture } from "./task-lanes-fixture.ts";
import { queueTaskNews } from "./task-news.ts";
import { reviveStalled, STALL_AFTER_MS } from "./task-stall.ts";

const MIN = 60_000;
const DAY = 24 * 3600_000;

function office(t: TestContext) {
  const env = laneFixture(t);
  env.store.agents.upsert({
    id: SUPER_AGENT_ID,
    name: "Roby",
    role: "personal secretary",
    kind: "secretary",
    browser_profile: "shared",
  });
  seed(env.store);
  env.store.settings.set("owner_language", "en");
  const sent: string[] = [];
  const start = Date.now();
  return {
    env,
    sent,
    /** One beat of the clock, this long from now. */
    at: (ms: number) => homeNews(env.store, new Date(start + ms), (body) => sent.push(body.text) > 0),
    said: () =>
      env.store.messages
        .list(HOME_THREAD_ID, 50)
        .filter((m) => m.author.kind === "agent")
        .map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n")),
    close(task: Task, note: string, state: "done" | "dropped" = "done") {
      env.store.tasks.change(task.id, { state }, AGENT, note);
      queueTaskNews(env.store, task.id);
    },
    hold(task: Task, note: string) {
      env.store.tasks.change(task.id, { awaits_owner: true }, AGENT, note);
    },
  };
}

test("a task that ended is told in Home once, and several that end together are one message", (t) => {
  const { env, at, said, sent, close } = office(t);
  const one = env.create({ title: "Acme prices", status: "doing" });
  close(one, "Twelve prices checked.");
  at(0);
  assert.deepEqual(said(), [], "others may be about to end too");
  at(MIN);
  assert.equal(said().length, 1);
  assert.match(said()[0] ?? "", /Worker finished the task "\[Acme prices\]\(apx:tasks\/task_\w+\)"\.\n\nTwelve prices/);
  assert.equal(env.store.threads.get(HOME_THREAD_ID)?.unread, 1);
  assert.equal(sent.length, 1, "their chat app too");

  const more = ["Catalog", "Fair"].map((title) => env.create({ title, status: "doing" }));
  for (const task of more) close(task, `${task.title} is ready.\nWith a long report below.`);
  at(2 * MIN);
  at(5 * MIN);
  assert.equal(said().length, 2, "one message for both, and never again");
  assert.match(said()[1] ?? "", /\n- Worker finished the task "\[Catalog\][^\n]*Catalog is ready\.\n- [^\n]*\[Fair\]/);
  assert.doesNotMatch(said()[1] ?? "", /long report/);
  assert.equal(
    env.store.notifications.list({ unreadOnly: false, limit: 50 }).filter((n) => n.kind === "task").length,
    2,
    "one notice per message",
  );
});

test("a task opened again before it is told says nothing", (t) => {
  const { env, at, said, close } = office(t);
  const task = env.create({ status: "doing" });
  close(task, "Ready.");
  env.store.tasks.change(task.id, { state: "open" }, "owner");
  at(MIN);
  assert.deepEqual(said(), []);
});

test("a task that needs the owner is told once they had a moment to see it, reminded at 3 days, expired at 14", (t) => {
  const { env, at, said, hold } = office(t);
  const task = env.create({ title: "Catalog cover", status: "doing" });
  hold(task, "Table or workshop?");
  at(WAIT_SEEN_MS / 2);
  assert.deepEqual(said(), [], "they may be looking at it");
  at(2 * MIN);
  at(DAY);
  assert.equal(said().length, 1);
  assert.match(said()[0] ?? "", /\[Catalog cover\].*needs you.*Table or workshop\?/);
  at(3 * DAY + 5 * MIN);
  at(5 * DAY);
  assert.equal(said().length, 2);
  assert.match(said()[1] ?? "", /still waits.*Table or workshop\?/);
  at(13 * DAY);
  assert.equal(env.store.tasks.get(task.id)?.state, "open");
  at(14 * DAY + 5 * MIN);
  const ended = env.store.tasks.get(task.id);
  assert.deepEqual([ended?.state, ended?.outcome, ended?.awaits_owner], ["dropped", "expired", false]);
  assert.match(said()[2] ?? "", /\[Catalog cover\].*expired/);
  at(15 * DAY);
  assert.equal(said().length, 3);
  env.store.tasks.change(task.id, { state: "open" }, "owner");
  assert.equal(env.store.tasks.get(task.id)?.outcome, undefined, "it can be taken up again");
});

test("an answered question starts the count again, and one that waited long before this never expires unannounced", (t) => {
  const { env, at, said, hold } = office(t);
  const task = env.create({ title: "Old question", status: "doing" });
  hold(task, "Blue or red?");
  at(20 * DAY);
  assert.equal(env.store.tasks.get(task.id)?.state, "open", "told first, the 14 days count from there");
  assert.equal(said().length, 1);
  env.store.tasks.change(task.id, { awaits_owner: false }, "owner");
  at(24 * DAY);
  assert.equal(said().length, 1);
});

test("a delivery left in review is told, and what waits for another agent's check or is the owner's list is not", (t) => {
  const { env, at, said, hold } = office(t);
  env.create({ title: "Landing copy", status: "review" });
  const checked = env.create({ title: "With a reviewer", status: "review" });
  env.store.tasks.change(checked.id, { reviewer: AGENT }, "owner");
  hold(env.create({ title: "Buy batteries", kind: "errand", assignee: undefined }), "Which ones?");
  at(2 * MIN);
  assert.equal(said().length, 1);
  assert.match(said()[0] ?? "", /\[Landing copy\].*ready for you to check/);
  assert.doesNotMatch(said().join(), /reviewer|batteries/);
});

test("a stuck task is tried once more, then Home says so and it waits for the owner, so it ends too", (t) => {
  const { env, at, said } = office(t);
  const task = env.worked({ title: "Stuck work" });
  const start = Date.now();
  const check = (ms: number) => reviveStalled(env.store, env.admit, new Date(start + ms));
  assert.deepEqual(check(STALL_AFTER_MS + MIN), { revived: 1, told: 0 });
  assert.deepEqual(check(2 * STALL_AFTER_MS + 2 * MIN), { revived: 0, told: 1 });
  assert.equal(env.store.tasks.get(task.id)?.awaits_owner, true);
  at(2 * STALL_AFTER_MS + 5 * MIN);
  assert.equal(said().length, 1);
  assert.match(said()[0] ?? "", /\[Stuck work\].*got stuck/);
  assert.doesNotMatch(said()[0] ?? "", /needs you/);
});

test("work that stopped days ago is told, not started again behind the owner's back", (t) => {
  const { env } = office(t);
  const task = env.worked();
  assert.deepEqual(reviveStalled(env.store, env.admit, new Date(Date.now() + 3 * DAY)), { revived: 0, told: 1 });
  assert.equal(env.store.tasks.get(task.id)?.awaits_owner, true);
});

test("tasks quiet for over a month are asked about once, together; ideas, errands and what starts later are not", (t) => {
  const { env, at, said } = office(t);
  const old = [env.create({ title: "Old one" }), env.create({ title: "Stopped one" })];
  env.store.tasks.change(old[1]?.id ?? "", { paused: true }, "owner");
  for (const o of [
    { title: "Later", start_at: "2099-01-01T00:00:00.000Z" },
    { title: "An idea", assignee: undefined },
  ])
    old.push(env.create(o));
  for (const o of old) env.age(o.id);
  env.create({ title: "Fresh" });
  at(MIN);
  at(DAY);
  assert.equal(said().length, 1);
  const asked = said()[0] ?? "";
  assert.match(asked, /^Nothing has happened to these tasks for over a month:\n- .*\n- .*\n\nWhich ones do I close\?/);
  assert.match(asked, /\n- \[Old one\]\(apx:tasks\/task_\w+\)\n/);
  assert.match(asked, /\n- \[Stopped one\][^\n]*\(you stopped it\)\n/);
  assert.doesNotMatch(said()[0] ?? "", /Later|An idea|Fresh/);
});

test("Home waits for its own turn to end before it speaks", (t) => {
  const { env, at, said, close } = office(t);
  close(env.create({ status: "doing" }), "Ready.");
  const run = env.store.runs.create({
    thread_id: HOME_THREAD_ID,
    agent_id: "superagent",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "hello" },
    deadline_at: "2099-01-01T00:00:00.000Z",
  });
  env.store.runs.setState(run, "working");
  at(MIN);
  assert.deepEqual(said(), []);
  env.store.runs.setState(run, "completed");
  at(2 * MIN);
  assert.equal(said().length, 1);
});

test("a task its closer names by id reads as that task's name, linked in the chat", (t) => {
  const { env, at, said, sent, close } = office(t);
  const merged = env.create({ title: "Phone link and store release" });
  close(env.create({ title: "Link the phone" }), `Merged into ${merged.id}.`, "dropped");
  at(MIN);
  assert.match(said()[0] ?? "", /dropped the task/);
  assert.match(said()[0] ?? "", new RegExp(`\\[Phone link and store release\\]\\(apx:tasks/${merged.id}\\)`));
  assert.doesNotMatch(sent[0] ?? "", /task_[a-f0-9]{16}/);
  assert.match(sent[0] ?? "", /«Phone link and store release»/);
});
