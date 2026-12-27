import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { createInputDelivery } from "../engine/input-delivery.ts";
import { createInputs } from "../engine/inputs.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import {
  answerChat,
  answeredInChat,
  bindTaskInput,
  commentTaskWait,
  manualTaskWait,
  settleTaskInput,
  taskInputIsCurrent,
  taskWaitingShown,
} from "./task-input-wait.ts";

async function fixture(t: TestContext) {
  const env = await startCore({ llm: scriptedLlm(() => say("Ready.")) });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await env.core.close();
    await env.cleanup();
  };
  t.after(close);
  const store = env.core.store;
  const task = await env.client.call("tasks.create", {
    title: "Draft choices",
    description: "Collect two choices.",
    status: "review",
  });
  store.tasks.change(task.id, { assignee: "superagent" }, "owner");
  const thread = store.threads.create({
    kind: "loose",
    title: "Draft work",
    task_id: task.id,
    agent_ids: ["superagent"],
  });
  const run = store.runs.create({
    thread_id: thread.id,
    agent_id: "superagent",
    trigger: "user",
    input: { origin: { kind: "user" }, text: "Prepare the draft." },
    deadline_at: new Date(Date.now() + 60_000).toISOString(),
  });
  store.runs.setState(run, "completed");
  let serial = 0;
  const input = (kind: "question" | "confirm" = "question") =>
    store.inputs.create({
      run_id: run.id,
      thread_id: thread.id,
      agent_id: "superagent",
      call_id: `question-${++serial}`,
      kind,
      ...(kind === "confirm"
        ? {
            approval: { key: "shell.delete", group: "shell", server: "apx", tool: "shell", permanent: false },
            tool: "shell",
          }
        : {}),
      prompt: kind === "confirm" ? "Remove the draft?" : "Which draft choice?",
      waitMs: 60_000,
    });
  const current = () => {
    const value = store.tasks.get(task.id);
    assert.ok(value);
    return value;
  };
  const answer = (id: string) => {
    const settled = store.inputs.settle(id, "answered", "Blue") ?? store.inputs.get(id);
    assert.ok(settled);
    settleTaskInput(store, settled);
  };
  return {
    ...env,
    store,
    task,
    thread,
    input,
    current,
    answer,
    close,
  };
}

test("independent native waits settle by identity and repeated events cannot release another wait", async (t) => {
  const f = await fixture(t);
  try {
    const first = f.input();
    const second = f.input();
    f.store.tx(() => {
      bindTaskInput(f.store, first);
      bindTaskInput(f.store, second);
      bindTaskInput(f.store, first);
    });
    assert.equal(f.current().awaits_owner, true);
    assert.equal(f.store.threads.context(f.task.thread_id).task_input_wait?.inputs.length, 2);
    f.store.tx(() => {
      f.answer(first.id);
      f.answer(first.id);
    });
    assert.equal(f.current().awaits_owner, true);
    assert.equal(
      f.core.engine.releaseTaskInputs(f.task.id),
      0,
      "one answer cannot run through another unresolved wait",
    );
    assert.equal(f.store.runs.list(f.thread.id).length, 1);
    f.store.tx(() => f.answer(second.id));
    assert.equal(f.current().awaits_owner, false);
    assert.equal(f.current().status, "review", "an answer cannot bypass a review");
    assert.equal(f.current().state, "open");
    assert.equal(f.core.engine.releaseTaskInputs(f.task.id), 2);
    await f.settle(f.thread.id);
    assert.equal(f.store.runs.list(f.thread.id).filter((r) => r.input?.origin.kind === "input_answer").length, 1);
    assert.equal(f.core.engine.releaseTaskInputs(f.task.id), 0);
  } finally {
    await f.close();
  }
});

test("a manual blocker predating a card survives, and an optional untracked answer cannot release it", async (t) => {
  const f = await fixture(t);
  try {
    f.store.tasks.change(f.task.id, { awaits_owner: true }, "owner");
    const first = f.input();
    bindTaskInput(f.store, first);
    f.answer(first.id);
    f.answer(f.input().id);
    assert.equal(f.current().awaits_owner, true);
    assert.equal(f.store.threads.context(f.task.thread_id).task_input_wait?.manual, true);
  } finally {
    await f.close();
  }
});

test("client-owned sessions and consultants cannot attach a task wait", async (t) => {
  const f = await fixture(t);
  try {
    f.store.threads.mergeContext(f.thread.id, { client: "external-app" });
    bindTaskInput(f.store, f.input());
    assert.equal(f.current().awaits_owner, false);
    f.store.threads.mergeContext(f.thread.id, {
      client: undefined,
      consult: { task: f.task.id, card: "consult-card" },
    });
    bindTaskInput(f.store, f.input());
    assert.equal(f.current().awaits_owner, false);
    assert.equal(f.store.threads.context(f.task.thread_id).task_input_wait, undefined);
  } finally {
    await f.close();
  }
});

test("an answer from a previous assignee cannot release the new assignment's wait", async (t) => {
  const f = await fixture(t);
  try {
    const first = f.input();
    bindTaskInput(f.store, first);
    f.store.tasks.change(f.task.id, { assignee: null }, "owner");
    f.answer(first.id);
    assert.equal(f.current().awaits_owner, true);
  } finally {
    await f.close();
  }
});

test("a comment reply removes only comment attention, not a native card or manual privacy hold", async (t) => {
  const f = await fixture(t);
  try {
    assert.equal(commentTaskWait(f.store, f.current(), true), true);
    f.store.tasks.change(f.task.id, { awaits_owner: true }, "system");
    const first = f.input();
    bindTaskInput(f.store, first);
    assert.equal(commentTaskWait(f.store, f.current(), false), true);
    f.store.inputs.settle(first.id, "answered", "Blue");
    f.answer(first.id);
    assert.equal(f.current().awaits_owner, false);
    const manual = manualTaskWait(f.store, f.current(), true);
    f.store.tasks.change(f.task.id, { awaits_owner: manual }, "owner");
    commentTaskWait(f.store, f.current(), true);
    assert.equal(commentTaskWait(f.store, f.current(), false), true);
  } finally {
    await f.close();
  }
});

test("reassignment to the same agent invalidates old cards and cannot grant or admit stale work", async (t) => {
  const f = await fixture(t);
  const first = f.input("confirm");
  bindTaskInput(f.store, first);
  f.store.tasks.change(f.task.id, { assignee: "superagent" }, "owner");
  assert.equal(taskInputIsCurrent(f.store, first), false);
  assert.throws(() => f.core.engine.respond(first.id, { decision: "approve", scope: "always" }), {
    shape: {
      code: "conflict",
      message: "This request is no longer available.",
      detail: { reason: "input_unavailable" },
    },
  });
  assert.equal(f.store.inputs.get(first.id)?.state, "expired");
  assert.equal(
    f.store.approvals.list(f.thread.id).some((grant) => grant.key === "shell.delete"),
    false,
  );
  assert.equal(f.current().awaits_owner, true);
  assert.equal(f.store.runs.list(f.thread.id).length, 1);
  assert.equal(manualTaskWait(f.store, f.current(), false), false, "explicit release can discard a stale wait");
});

test("closing and reopening a task starts a fresh wait cycle without reviving an old card", async (t) => {
  const f = await fixture(t);
  const first = f.input();
  bindTaskInput(f.store, first);
  f.store.tasks.change(f.task.id, { state: "done", awaits_owner: false }, "owner");
  f.store.tasks.change(f.task.id, { state: "open", awaits_owner: false }, "owner");
  const second = f.input();
  bindTaskInput(f.store, second);
  assert.equal(taskInputIsCurrent(f.store, first), false);
  assert.equal(taskInputIsCurrent(f.store, second), true);
  assert.throws(() => f.core.engine.respond(first.id, { text: "Red" }), /no longer available/);
  assert.equal(f.current().awaits_owner, true);
  f.answer(second.id);
  assert.equal(f.current().awaits_owner, false);
  assert.equal(f.current().state, "open");
  assert.equal(f.core.engine.releaseTaskInputs(f.task.id), 1);
  await f.settle(f.thread.id);
  assert.equal(f.store.threads.context(f.thread.id).task_inputs?.[second.id], undefined);
});

test("deleting a task retires bound inputs in a surviving work chat and clears their attention", async (t) => {
  const f = await fixture(t);
  const input = f.input();
  bindTaskInput(f.store, input);
  f.store.notifications.add({
    kind: "input",
    level: "warn",
    title: "Draft choice",
    body: input.prompt,
    thread_id: f.thread.id,
    ref: input.id,
  });
  await f.client.call("tasks.delete", { task: f.task.id });
  assert.ok(f.store.threads.get(f.thread.id));
  assert.equal(f.store.inputs.get(input.id)?.state, "expired");
  const { notifications } = await f.client.call("notifications.list", {});
  assert.equal(
    notifications.some((notice) => notice.ref === input.id && !notice.read_at),
    false,
  );
});

test("a listener notification stays durable until consumption, so losing the listener cannot lose the owner's answer", async (t) => {
  const f = await fixture(t);
  const input = f.input();
  bindTaskInput(f.store, input);
  f.answer(input.id);
  const record = f.store.inputs.get(input.id);
  assert.ok(record);
  let notified = 0;
  const delivery = createInputDelivery({
    store: f.store,
    admit: f.core.engine.admit,
    settleCard: () => undefined,
    waiting: new Map([
      [
        input.id,
        () => {
          notified++;
        },
      ],
    ]),
  });
  delivery.deliver(record);
  assert.equal(notified, 1);
  assert.equal(f.store.runs.list(f.thread.id).length, 1);
  assert.equal(f.store.threads.context(f.thread.id).task_inputs?.[input.id]?.delivery, input.run_id);
  // The engine instance has no live listener, as after a process loss before consumption.
  assert.equal(f.core.engine.releaseTaskInputs(f.task.id), 1);
  await f.settle(f.thread.id);
  assert.equal(f.store.runs.list(f.thread.id).filter((r) => r.input?.origin.kind === "input_answer").length, 1);
  assert.equal(f.core.engine.releaseTaskInputs(f.task.id), 0);
});

test("failed wake admission rolls back both the answer and the task transition, so a retry cannot lose work", async (t) => {
  const f = await fixture(t);
  try {
    const first = f.input();
    bindTaskInput(f.store, first);
    const failed = createInputs({
      store: f.store,
      home: f.home,
      hold: () => () => undefined,
      admit: () => {
        throw new Error("admission unavailable");
      },
    });
    assert.throws(() => failed.respond(first.id, { text: "Blue" }), /admission unavailable/);
    assert.equal(f.store.inputs.get(first.id)?.state, "pending");
    assert.equal(f.current().awaits_owner, true);
    assert.deepEqual(f.store.threads.context(f.task.thread_id).task_input_wait?.inputs, [first.id]);
    f.core.engine.respond(first.id, { text: "Blue" });
    await f.settle(f.thread.id);
    assert.equal(f.store.inputs.get(first.id)?.state, "answered");
    assert.equal(f.current().awaits_owner, false);
    assert.equal(f.store.runs.list(f.thread.id).filter((r) => r.input?.origin.kind === "input_answer").length, 1);
  } finally {
    await f.close();
  }
});

test("a wait an agent left from the task's own chat is answered by writing in that chat", async (t) => {
  const f = await fixture(t);
  const { store } = f;
  store.tasks.change(f.task.id, { status: "doing" }, "owner");
  const hold = (from_thread: string) => {
    store.tasks.change(f.task.id, { awaits_owner: true }, "superagent", "Say when you are at the computer.", {
      thread: from_thread,
      run: "run_1",
    });
    return store.tasks.get(f.task.id) as Parameters<typeof answerChat>[1];
  };
  const waiting = hold(f.thread.id);
  assert.equal(answerChat(store, waiting)?.id, f.thread.id);
  const shown = taskWaitingShown(store, waiting, [{ id: f.thread.id }], true);
  assert.deepEqual([shown[0]?.thread, shown[0]?.agent], [f.thread.id, "superagent"]);
  assert.equal(answeredInChat(store, "home"), undefined);
  assert.equal(store.tasks.get(f.task.id)?.awaits_owner, true, "words elsewhere are not its answer");
  await f.client.call("threads.send", { thread: f.thread.id, text: "I am here" });
  assert.equal(store.tasks.get(f.task.id)?.awaits_owner, false);

  // Set from another place, nobody at work waits there.
  assert.equal(answerChat(store, hold("home")), undefined);
});
