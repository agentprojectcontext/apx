// What a turn with a hat on starts, sends or leaves behind stays under that hat, wherever it runs next
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { texts } from "./testkit.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
beforeEach(async () => {
  h = await hatsProject();
});
afterEach(() => h.close());

const write = (name: string) => asCall("file_write", { path: name, content: "x" });
const wearing = async (hat: string) => {
  const chat = await h.chat();
  await h.call("threads.hat", { thread: chat, hat });
  return chat;
};
const answer = async (chat: string, text: string) => texts((await h.send(chat, text)).messages).at(-1) ?? "";
/** A routine of the owner's whose prompt writes a file, on Total. */
const routineOf = (agent: string, prompt = write("routine.txt")) =>
  h.call("routines.set", {
    name: "Nightly",
    agent,
    project: h.project,
    schedule: { kind: "every", minutes: 600 },
    prompt,
    autonomy: "total",
    enabled: true,
  });

test("a turn with a hat on makes, changes and runs routines of that hat alone", async () => {
  await h.apply();
  const hat = h.store.agents.get(h.writer);
  assert.ok(hat);
  // It may schedule; writing a file is outside its list, so it asks.
  h.store.agents.upsert({ ...hat, autonomy: "total", tools: ["file_read", "routine_set"] });
  const owners = await routineOf(SUPER_AGENT_ID, "Say hello");
  const chat = await wearing("writer");
  const made = { name: "Go", prompt: write("made.txt"), every_min: 600 };
  for (const args of [
    { ...made, agent: SUPER_AGENT_ID, run_now: true },
    { ...made, agent: "reviewer" },
    { routine: owners.id, prompt: write("made.txt"), run_now: true },
    { routine: owners.id, run_now: true },
  ])
    assert.match(await answer(chat, asCall("routine_set", args)), /the hat Writer/, JSON.stringify(args));
  assert.equal(h.store.routines.get(owners.id)?.prompt, "Say hello");
  assert.equal(h.store.routines.list().length, 1);
  assert.match(await answer(chat, asCall("routine_set", { ...made, agent: "writer" })), /saved/);
  const own = h.store.routines.list().find((r) => r.name === "Go");
  assert.equal(own?.agent_id, h.writer);
  assert.match(await answer(chat, asCall("routine_set", { routine: own?.id, enabled: false })), /saved/);
});
