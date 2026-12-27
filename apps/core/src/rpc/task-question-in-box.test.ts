// The owner writes to who works a task while it waits on a question: those words are the answer (DECISIONS.md#d-355).
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";

let env: Awaited<ReturnType<typeof startCore>>;
let ask: Record<string, unknown>;
let asks = 0;
const seen: string[] = [];
before(async () => {
  env = await startCore({
    llm: scriptedLlm((req, { said, afterTool }) => {
      if (afterTool) {
        seen.push(String(req.messages.at(-1)?.content ?? ""));
        return say("Done with that cover.");
      }
      // Its first turn asks; words that made a turn of their own would show here.
      if (asks) return say(`Read it: ${said}`);
      asks++;
      return callTool("q", "ask_owner", ask);
    }),
  });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});
beforeEach(() => {
  seen.length = 0;
  asks = 0;
  ask = { question: "Which cover?" };
});

async function asking() {
  const { store } = env.core;
  const { id } = await env.client.call("tasks.create", {
    title: "Renew the catalog",
    description: "Leave it ready.",
    status: "doing",
    assignee: "vera",
  });
  const chat = () => store.threads.byTask(id)[0]?.id ?? "";
  await waitFor(() => store.inputs.pending(chat()).length === 1, "the card");
  return { task: id, chat: chat(), input: store.inputs.pending(chat())[0]?.id ?? "" };
}

test("words written in the task's chat answer its question, once, and the same turn goes on", async () => {
  const { store } = env.core;
  const { task, chat, input } = await asking();
  const sent = await env.client.call("threads.send", { thread: chat, text: "The workshop one", mode: "send" });
  assert.equal(sent.steered, true);
  assert.equal(sent.run.id, store.inputs.get(input)?.run_id);
  assert.equal(store.inputs.get(input)?.answer, "The workshop one");
  await env.settle(chat);
  const own = store.runs.list(chat, 10).filter((r) => JSON.stringify(r.input ?? {}).includes("The workshop one"));
  assert.equal(own.length, 0, "they make no turn of their own");
  assert.equal(seen.length, 1);
  assert.match(seen[0] ?? "", /The workshop one/);
  assert.equal(store.tasks.get(task)?.awaits_owner, false);
  const said = store.messages.list(chat, 20).filter((m) => JSON.stringify(m.parts).includes("The workshop one"));
  assert.equal(said.length, 1, "they are on the question's card, not said twice");
});

test("a yes to something it asks permission for is still given on its card", async () => {
  ask = { action: "Delete the old photos." };
  const { store } = env.core;
  const { chat, input } = await asking();
  await env.client.call("threads.send", { thread: chat, text: "yes", mode: "send" });
  assert.equal(store.inputs.get(input)?.state, "pending");
  await env.client.call("runs.respond", { input, decision: "deny" });
  await env.settle(chat);
});
