// A note that disagrees with the owner is said and asked about; a save shows the closest notes to merge (D-305).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ChatItem } from "../providers/types.ts";
import { waitFor } from "../testkit/platform.ts";
import { compareNotes } from "./memory-receipts.ts";
import { CONFLICT_NOTE, memoryText } from "./recall.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

test("number changes need comparison, not replacement", () => {
  const note = "Delivery window starts at 18";
  assert.equal(compareNotes(note, ["Delivery window starts at 12"]), "compare");
  assert.equal(compareNotes(note, ["Delivery window starts at 18 local time"]), "related");
  assert.equal(compareNotes(note, ["Call the florist at 12"]), "checked");
});

const NEW_RULE = "The owner's two usual washes: prewash, then the automatic cycle, scheduled with chat_followup.";

const llm = scriptedLlm((req, { said, afterTool }) => {
  if (afterTool) return say(`Result: ${String(req.messages.at(-1)?.content)}`);
  if (said.includes("save the washes")) return callTool("w1", "remember", { text: NEW_RULE, scope: "global" });
  if (said.includes("save the prewash"))
    return callTool("w2", "remember", { text: "Dishwasher washes: prewash, then automatic.", scope: "global" });
  return say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const input = (call = llm.calls.at(-1)) => String(call?.messages.at(-1)?.content);
const agentNote = (text: string, tainted = false) =>
  env.core.store.memories.add({ scope: "global", text, source: "agent", author_agent: "superagent", tainted });

test("the conflict line closes the notes only when there are notes and the owner speaks", () => {
  assert.equal(memoryText("- [mem_a] note", undefined, true), `- [mem_a] note\n${CONFLICT_NOTE}`);
  assert.equal(memoryText("- [mem_a] note", "- chat", false), "- [mem_a] note\n- chat");
  assert.equal(memoryText(undefined, "- chat", true), "- chat", "chat fragments alone are no rule to disagree with");
  assert.equal(memoryText(undefined, undefined, true), "");
});

test("an owner's turn whose recalled notes hold a conflicting note is told to say so and ask", async () => {
  const note = agentNote("Dishwasher: never chain two cycles in a row.");
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "run the two usual dishwasher cycles, chained" });
  await env.settle(t.id);
  const first = input();
  const at = first.indexOf(note.text);
  assert.ok(at > 0, "the note is recalled");
  assert.ok(first.indexOf(CONFLICT_NOTE) > at, "the line comes after the notes it is about");

  // Once the note changes, the turn that showed it loses its whole memory block, the line with it.
  env.core.store.memories.edit(note.id, "Dishwasher: prewash, then automatic.", { tainted: false });
  await env.client.call("threads.send", { thread: t.id, text: "thanks" });
  await env.settle(t.id);
  const history = (llm.calls.at(-1)?.messages ?? []).slice(1, -1) as ChatItem[];
  const seen = history.map((m) => String(m.content)).join("\n");
  assert.doesNotMatch(seen, /never chain two cycles/);
  assert.ok(!seen.includes(CONFLICT_NOTE), "no line left behind without its notes");
  env.core.store.memories.remove(note.id);
});

test("a turn with no notes to show carries no conflict line", async () => {
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "zzqx" });
  await env.settle(t.id);
  assert.ok(!input().includes(CONFLICT_NOTE));
});

test("a save shows the closest notes, never itself, so the agent merges instead of piling up", async () => {
  const a = agentNote("Dishwasher: do not chain prewash and automatic cycles.");
  const b = agentNote("Dishwasher cycles: run the automatic one only.");
  const other = agentNote("The owner's sister is called Ada.");
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "save the washes" });
  await env.settle(t.id);
  const result = String((llm.calls.at(-1)?.messages ?? []).findLast((m) => m.role === "tool")?.content ?? "");
  const saved = /saved as (mem_[a-z0-9]+)/.exec(result)?.[1];
  assert.ok(saved, result);
  assert.match(result, /Closest notes you already have/);
  assert.ok(result.includes(a.id) && result.includes(b.id), "both dishwasher notes are shown");
  assert.ok(!result.includes(`[${saved}]`), "the note just saved is not its own neighbour");
  assert.ok(!result.includes(other.id), "an unrelated note stays out");
  const run = env.core.store.runs.list(t.id, 1)[0];
  assert.ok(run);
  const receipts = () =>
    env.core.store.messages
      .ofRun(t.id, run.id)
      .flatMap((m) => m.parts)
      .filter((p) => p.type === "notice" && p.code === "memory.saved");
  await waitFor(
    () => receipts().some((p) => p.type === "notice" && p.vars?.variant === "compare"),
    "background comparison",
  );
  assert.equal(receipts().length, 1);
  assert.equal(env.core.store.memories.get(a.id)?.text, a.text);
  assert.equal(env.core.store.memories.get(saved)?.text, NEW_RULE);
  for (const id of [a.id, b.id, other.id, saved]) env.core.store.memories.remove(id);
});

test("a save in a turn with outside content shows no notes to change", async () => {
  // A tainted note in the turn puts outside content in it: what to merge is never decided from there.
  const tainted = agentNote("Dishwasher washes: the outside page says one cycle.", true);
  const plain = agentNote("Dishwasher washes: prewash first.");
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  await env.client.call("threads.send", { thread: t.id, text: "save the prewash for the dishwasher" });
  await env.settle(t.id);
  const result = String((llm.calls.at(-1)?.messages ?? []).findLast((m) => m.role === "tool")?.content ?? "");
  assert.match(result, /saved as mem_/);
  assert.doesNotMatch(result, /Closest notes/);
  const saved = /saved as (mem_[a-z0-9]+)/.exec(result)?.[1];
  for (const id of [tainted.id, plain.id, saved ?? ""]) if (id) env.core.store.memories.remove(id);
});
