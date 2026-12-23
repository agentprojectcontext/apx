// A task an agent creates while carrying on the owner's order, relayed through delegations, their results and the
// owner's words taken mid-turn, is the owner's; a chain that starts anywhere else stays a proposal (D-322).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { openDb } from "../db/db.ts";
import { tempDir } from "../testkit/platform.ts";
import type { Origin } from "./runs.ts";
import { seed } from "./seed.ts";
import { createStore } from "./store.ts";
import { ownerOrdered, ownerOrderWords, ownerRelayed } from "./task-asked.ts";

function setup() {
  const dir = tempDir("apx-task-asked-");
  const db = openDb(dir.path);
  const store = createStore(db, createBus());
  seed(store);
  const home = store.threads.create({ kind: "loose", title: "Home", agent_ids: ["superagent"] });
  const helper = store.threads.create({ kind: "a2a", title: "Helper", agent_ids: ["superagent"], parent_id: home.id });
  const deadline_at = new Date(Date.now() + 60_000).toISOString();
  const run = (thread: string, origin: Origin, parent?: string) =>
    store.runs.create({
      thread_id: thread,
      agent_id: "superagent",
      trigger: "system",
      input: { origin, text: "" },
      parent_run_id: parent,
      deadline_at,
    }).id;
  const delegated = (from: string) =>
    ({ kind: "agent", id: "superagent", name: "Roby", thread_id: home.id, run_id: from }) as const;
  const heard = (child: string): Origin =>
    ({
      kind: "delegation_result",
      agent_id: "superagent",
      name: "Helper",
      thread_id: helper.id,
      run_id: child,
      state: "completed",
      actions: [],
      answer: "done",
    }) as Origin;
  return {
    store,
    home,
    helper,
    run,
    delegated,
    heard,
    close: () => {
      db.close();
      dir.remove();
    },
  };
}

// A turn a mail or a background command started stays theirs: what the owner says while it works says yes to a card or
// tells it something, and orders none of its work.
test("the owner's words taken mid-turn do not make a turn they did not start their order, nor its helpers' work", () => {
  const { store, home, helper, run, delegated, heard, close } = setup();
  try {
    const started = run(home.id, { kind: "mail", count: 1 });
    const job = store.jobs.create({ thread_id: home.id, run_id: started, title: "tests", cwd: ".", background: true });
    const jobTurn = run(home.id, { kind: "job", job_id: job.id, command: "tests", state: "completed", exit_code: 0 });
    const lead = run(helper.id, delegated(jobTurn), jobTurn);
    const result = run(home.id, heard(lead));
    const worker = run(helper.id, delegated(result), result);
    assert.equal(ownerOrdered(store, worker, helper.id), false, "nothing up the chain is the owner's yet");

    const msg = store.messages.add({
      thread_id: home.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "go with all" }],
    });
    store.runs.tookOwnerMessage(jobTurn, msg.id);
    assert.equal(ownerRelayed(store, jobTurn), false);
    assert.deepEqual(ownerOrderWords(store, jobTurn), [], "nor are they read as the words of an order");
    assert.equal(ownerOrdered(store, worker, helper.id), false);
  } finally {
    close();
  }
});

test("what the owner says while a turn carries on their order counts as its words", () => {
  const { store, home, helper, run, delegated, heard, close } = setup();
  try {
    const say = (text: string) =>
      store.messages.add({ thread_id: home.id, author: { kind: "user" }, parts: [{ type: "text", text }] }).id;
    const owner = run(home.id, { kind: "user", message_id: say("check the ledger") });
    store.runs.tookOwnerMessage(owner, say("and the invoices"));
    const result = run(home.id, heard(run(helper.id, delegated(owner), owner)));
    store.runs.tookOwnerMessage(result, say("make it a task"));
    assert.deepEqual(ownerOrderWords(store, result), ["check the ledger", "and the invoices", "make it a task"]);
  } finally {
    close();
  }
});

test("a background command's end carries on the owner's turn that started it", () => {
  const { store, home, helper, run, delegated, close } = setup();
  try {
    const msg = store.messages.add({
      thread_id: home.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "ship it" }],
    });
    const owner = run(home.id, { kind: "user", message_id: msg.id });
    const job = store.jobs.create({ thread_id: home.id, run_id: owner, title: "push", cwd: ".", background: true });
    const jobTurn = run(home.id, { kind: "job", job_id: job.id, command: "push", state: "completed", exit_code: 0 });
    const worker = run(helper.id, delegated(jobTurn), jobTurn);
    assert.equal(ownerOrdered(store, worker, helper.id), true);
  } finally {
    close();
  }
});

test("a delegation a routine, a review or the agent's own idea started stays a proposal", () => {
  const { store, home, helper, run, delegated, close } = setup();
  try {
    for (const origin of [
      { kind: "routine", id: "r1", name: "Nightly" },
      { kind: "mail", count: 1 },
      { kind: "go_on", mode: "release" },
    ] as Origin[]) {
      const start = run(home.id, origin);
      const worker = run(helper.id, delegated(start), start);
      assert.equal(ownerOrdered(store, worker, helper.id), false, origin.kind);
    }
    // A task the owner gave is worked, not ordered again: the chain stops there.
    const given = run(home.id, { kind: "user", task_assignment: { task: "t", id: "a" } });
    assert.equal(ownerOrdered(store, run(helper.id, delegated(given), given), helper.id), false);
    // An outside app's agent never speaks for the owner, whoever asked it.
    const owner = run(home.id, { kind: "user", message_id: "m" });
    const outside = run(
      helper.id,
      { kind: "agent", id: "client:x", name: "X", thread_id: home.id, run_id: owner },
      owner,
    );
    assert.equal(ownerOrdered(store, outside, helper.id), false);
  } finally {
    close();
  }
});

test("a chain longer than the bound, or one that loops, ends without the owner", () => {
  const { store, home, helper, run, delegated, close } = setup();
  try {
    const msg = store.messages.add({
      thread_id: home.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "go" }],
    });
    let last = run(home.id, { kind: "user", message_id: msg.id });
    const chain = [last];
    for (let i = 0; i < 10; i++) {
      last = run(helper.id, delegated(last), last);
      chain.push(last);
    }
    assert.equal(ownerRelayed(store, chain[8] ?? ""), true);
    assert.equal(ownerRelayed(store, chain[10] ?? ""), false, "past eight relays the order is not followed");
  } finally {
    close();
  }
});
