import assert from "node:assert/strict";
import { test } from "node:test";
import { taskEditOf, tasks } from "./tasks.ts";
import { printed, recordingClient } from "./testing.ts";

const task = {
  id: "tsk_1",
  title: "Send the Acme quote",
  description: "Prices for the Northwind order.",
  status: "doing",
  state: "open",
  kind: "task",
  priority: "normal",
  tags: ["sales", "q4"],
  assignee: "april",
  thread_id: "thr_t",
  awaits_owner: false,
  due_at: "2026-10-05T12:00:00.000Z",
  renegotiated: 0,
  created_by: "owner",
  created_at: "2026-10-01T12:00:00.000Z",
  updated_at: "2026-10-01T12:00:00.000Z",
  chats: 1,
  activity_at: "2026-10-01T12:00:00.000Z",
};
const message = (seq: number, author: unknown, text: string) => ({
  id: `msg_${seq}`,
  thread_id: "thr_t",
  seq,
  author,
  parts: [{ type: "text", text }],
  created_at: "2026-10-02T12:00:00.000Z",
});

test("board groups project tasks by column and marks tasks waiting for the owner", async () => {
  const { client, calls } = recordingClient({
    "tasks.list": {
      tasks: [task, { ...task, id: "tsk_2", title: "Check the quote", status: "review", awaits_owner: true }],
      columns: [
        { id: "doing", label: "Doing" },
        { id: "review", label: "Review" },
        { id: "backlog", label: "Backlog" },
      ],
    },
  });
  const out = await printed(() => tasks(client, [], { project: "acme" }));
  assert.match(out, /Doing\n {2}tsk_1 {2}Send the Acme quote {2}· april/);
  assert.match(out, /Review\n {2}tsk_2 {2}Check the quote {2}· april {2}· waiting for you/);
  assert.ok(!out.includes("Backlog"));
  assert.deepEqual(calls, [["tasks.list", { project: "acme" }]]);
});

test("commitments separate what the owner owes from what other people owe", async () => {
  const { client, calls } = recordingClient({
    "tasks.list": {
      tasks: [
        { ...task, kind: "commitment", person_name: "Acme", owed_by: "owner" },
        {
          ...task,
          id: "tsk_2",
          title: "Receive the receipt",
          kind: "commitment",
          person_name: "Northwind",
          owed_by: "person",
          due_at: undefined,
        },
      ],
      columns: [],
    },
  });
  const out = await printed(() => tasks(client, ["commitments"], {}));
  assert.match(out, /You owe\n {2}tsk_1 {2}Send the Acme quote {2}· Acme {2}· due /);
  assert.match(out, /Owed to you\n {2}tsk_2 {2}Receive the receipt {2}· Northwind$/);
  assert.deepEqual(calls, [["tasks.list", { commitments: true }]]);
});

test("edit changes or clears the existing parent without assigning or starting work", () => {
  assert.deepEqual(taskEditOf("tsk_1", { parent: "tsk_parent" }), { task: "tsk_1", parent: "tsk_parent" });
  assert.deepEqual(taskEditOf("tsk_1", { parent: "" }), { task: "tsk_1", parent: null });
});

test("edit sends only the fields given", () => {
  assert.deepEqual(taskEditOf("tsk_1", { title: "New title" }), { task: "tsk_1", title: "New title" });
  assert.deepEqual(taskEditOf("tsk_1", { agent: "superagent", due: "2026-10-09", tags: " a, b ,," }), {
    task: "tsk_1",
    assignee: "superagent",
    due_at: "2026-10-09",
    tags: ["a", "b"],
  });
});

test("edit clears the agent and the due date with an empty value", () => {
  assert.deepEqual(taskEditOf("tsk_1", { agent: "", due: "" }), { task: "tsk_1", assignee: null, due_at: null });
});

test("edit reads the description from a file, never from both places, and refuses an empty edit", () => {
  const read = (f: string) => `from ${f}`;
  assert.deepEqual(taskEditOf("tsk_1", { descFile: "-" }, read), { task: "tsk_1", description: "from -" });
  assert.throws(() => taskEditOf("tsk_1", { desc: "x", descFile: "f" }, read), /not both/);
  assert.throws(() => taskEditOf("tsk_1", {}), /nothing to change/);
});

test("show prints the task's fields, its summary and read-only legacy comments", async () => {
  const { client, calls } = recordingClient({
    "tasks.get": { task, events: [], sessions: [] },
    "threads.get": {
      thread: { id: "thr_t" },
      messages: [
        message(1, { kind: "system" }, "Task created"),
        message(2, { kind: "user" }, "@april use the new prices"),
        message(3, { kind: "agent", id: "april" }, "Done, sent to Acme."),
      ],
    },
  });
  const out = await printed(() => tasks(client, ["show", "tsk_1"], {}));
  assert.match(out, /^tsk_1 {2}Send the Acme quote/);
  assert.match(out, /Status: +doing/);
  assert.match(out, /Agent: +april/);
  assert.match(out, /Tags: +sales, q4/);
  assert.match(out, /Prices for the Northwind order\./);
  assert.match(
    out,
    /Earlier comments \(read-only\)[\s\S]*user\n {4}@april use the new prices[\s\S]*april\n {4}Done, sent to Acme\./,
  );
  assert.ok(!out.includes("Task created"), "system notes are not comments");
  assert.deepEqual(calls, [
    ["tasks.get", { task: "tsk_1" }],
    ["threads.get", { thread: "thr_t" }],
  ]);
});

test("show keeps contact updates distinct from the working summary", async () => {
  const { client } = recordingClient({
    "tasks.get": {
      task,
      events: [],
      sessions: [],
      contact_updates: [{ at: "2026-10-02T12:00:00.000Z", summary: "Revised delivery", details: "Tuesday. @owner" }],
    },
    "threads.get": { messages: [] },
  });
  const out = await printed(() => tasks(client, ["show", "tsk_1"], {}));
  assert.match(out, /Contact update[^\n]*\nRevised delivery\nTuesday\. @owner/);
  assert.match(out, /Working summary:\nPrices for the Northwind order/);
});

test("task text cannot send control sequences to the terminal, while line breaks remain readable", async () => {
  const { client } = recordingClient({
    "tasks.get": {
      task: { ...task, title: "Quote\u001b[2J", description: "Notes\u0008\rHidden" },
      events: [],
      sessions: [],
      contact_updates: [
        {
          at: "2026-10-02T12:00:00.000Z",
          summary: "Delivery\u001b]52;c;YQ==\u0007",
          when: "Tuesday\u009b2J",
          details: "First\nSecond\u0000\u0008\r",
        },
      ],
    },
    "threads.get": { messages: [] },
  });
  const out = await printed(() => tasks(client, ["show", "tsk_1"], {}));
  assert.match(out, /Delivery\nTuesday\nFirst\nSecond/);
  assert.match(out, /NotesHidden/);
  assert.ok([...out].every((char) => char === "\n" || char === "\t" || (char.codePointAt(0) ?? 0) >= 32));
  assert.ok(!out.includes("\u001b") && !out.includes("\u009b") && !out.includes("52;c;"));
});

test("show prints the goal and the agent's plan as a checklist, or as written when it is not one", async () => {
  const plan = "- [x] Pull the prices\n- [~] Draft the quote\n- [ ] Send it";
  const shown = async (withPlan: string) => {
    const { client } = recordingClient({
      "tasks.get": { task: { ...task, goal: "Acme has the quote", plan: withPlan }, events: [], sessions: [] },
      "threads.get": { thread: { id: "thr_t" }, messages: [], runs: [] },
    });
    return printed(() => tasks(client, ["show", "tsk_1"], {}));
  };
  const out = await shown(plan);
  assert.match(out, /Goal: Acme has the quote/);
  assert.match(out, /Agent's plan · 1 of 3 done\n {2}✓ Pull the prices\n {2}▸ Draft the quote\n {2}○ Send it/);
  assert.match(await shown("First prices, then the quote."), /Agent's plan\nFirst prices, then the quote\./);
});

test("edit calls tasks.update; help prints the usage without calling the core", async () => {
  const { client, calls } = recordingClient({ "tasks.update": { ...task, title: "Quote" } });
  assert.match(await printed(() => tasks(client, ["edit", "tsk_1"], { title: "Quote" })), /tsk_1 {2}saved · Quote/);
  assert.deepEqual(calls, [["tasks.update", { task: "tsk_1", title: "Quote" }]]);
  assert.match(await printed(() => tasks(client, ["help"], {})), /apx tasks show <id>/);
  assert.equal(calls.length, 1);
});

test("settle sends the outcome, the new date and the note; an unknown outcome prints the usage", async () => {
  const { client, calls } = recordingClient({ "tasks.settle": { ...task, kind: "commitment" } });
  const out = await printed(() =>
    tasks(client, ["settle", "tsk_1", "renegotiated", "asked", "for", "a", "week"], { due: "2026-10-12" }),
  );
  assert.match(out, /^tsk_1 {2}renegotiated {2}· due /);
  await printed(() => tasks(client, ["settle", "tsk_1", "kept"], {}));
  assert.deepEqual(calls, [
    ["tasks.settle", { task: "tsk_1", outcome: "renegotiated", due_at: "2026-10-12", note: "asked for a week" }],
    ["tasks.settle", { task: "tsk_1", outcome: "kept" }],
  ]);
  await assert.rejects(tasks(client, ["settle", "tsk_1", "later"], {}), /apx tasks settle <id>/);
  assert.equal(calls.length, 2);
});

test("inside an agent's command, closing a task as the owner is refused: the agent closes with task_close", async () => {
  const { client, calls } = recordingClient({});
  const inherited = process.env.APX_AGENT;
  process.env.APX_AGENT = "builder";
  try {
    for (const sub of ["done", "drop", "reopen"])
      await assert.rejects(tasks(client, [sub, "tsk_1"], {}), /use task_close/);
  } finally {
    if (inherited === undefined) delete process.env.APX_AGENT;
    else process.env.APX_AGENT = inherited;
  }
  assert.deepEqual(calls, [], "nothing was closed");
});

test("show marks a proposed task as waiting for acceptance", async () => {
  const { client } = recordingClient({
    "tasks.get": { task: { ...task, proposed: true }, events: [], sessions: [] },
    "threads.get": { thread: { id: "thr_t" }, messages: [], runs: [] },
  });
  assert.match(await printed(() => tasks(client, ["show", "tsk_1"], {})), /proposed, awaiting acceptance/);
});
