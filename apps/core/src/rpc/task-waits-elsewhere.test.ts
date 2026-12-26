// A wait set from a chat that is not the task's (a routine's), and a contact's request the owner gives to an agent.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

let calls: ReturnType<typeof callTool>[] = [];
const llm = scriptedLlm(() => calls.shift() ?? say("ok"));
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

test("the owner settles from the task what a routine's chat asked for it, and can say it does not wait", async () => {
  const { store } = env.core;
  const { client } = env;
  const { id: task } = await client.call("tasks.create", { title: "Read the visits of Acme", description: "Weekly." });
  const chat = store.threads.create({ kind: "loose", title: "Weekly visits", agent_ids: ["superagent"] });
  calls = [
    callTool("w", "task_update", { task, awaits_owner: true, why: "I need your session on Acme." }),
    callTool("q", "ask_owner", { question: "Which account?", options: ["Main", "Shop"] }),
  ];
  await client.call("threads.send", { thread: chat.id, text: "Weekly check" });
  const card = await waitFor(() => store.inputs.pending(chat.id)[0], "its card");
  const { waiting } = await client.call("tasks.get", { task });
  assert.deepEqual(
    waiting?.map(({ kind, thread, input }) => ({ kind, thread, input })),
    [
      { kind: "card", thread: chat.id, input: card.id },
      { kind: "hold", thread: chat.id, input: undefined },
    ],
  );
  assert.equal(waiting?.[1]?.text, "I need your session on Acme.");
  await client.call("runs.respond", { input: card.id, text: "Main" });
  const left = await client.call("tasks.get", { task });
  assert.deepEqual(
    left.waiting?.map((w) => w.kind),
    ["hold"],
  );
  assert.equal((await client.call("tasks.update", { task, awaits_owner: false })).awaits_owner, false);
  assert.deepEqual((await client.call("tasks.get", { task })).waiting ?? [], []);
});

test("what a person asked becomes the task of an agent that starts on it", async () => {
  const { store } = env.core;
  const { client } = env;
  const { id: task } = await client.call("tasks.create", {
    title: "Request from Alex: a quote",
    kind: "commitment",
    owed_by: "owner",
  });
  await client.call("tasks.update", { task, awaits_owner: true });
  const given = await client.call("tasks.update", {
    task,
    kind: "task",
    awaits_owner: false,
    assignee: "vera",
    description: "Send Alex the quote.",
  });
  assert.equal(given.list, "tasks");
  assert.equal(given.awaits_owner, false);
  const work = await waitFor(() => store.threads.byTask(task)[0], "its chat");
  await waitFor(() => store.runs.list(work.id)[0]?.agent_id === "vera", "its turn");
});
