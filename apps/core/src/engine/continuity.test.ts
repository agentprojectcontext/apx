// A chat is one continuous session: its standing blocks are stored once, a memory change touches only the summaries
// resting on it, and work the model can no longer read above is told from its tool calls (DECISIONS.md#d-314).
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { LlmRequest } from "../providers/llm.ts";
import { changedBlocks } from "./block-deltas.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const SUMMARY =
  "## Goal\n- Ship it.\n## Facts and decisions\n- none\n## Done\n- none\n## Open\n- none\n## References\n- none";
const text = (m: LlmRequest["messages"][number] | undefined) => String(m?.content ?? "");
/** The user items of the model call that answered `said`: the history as stored, then this turn's input. */
const turnsOf = (llm: ReturnType<typeof scriptedLlm>, said: string) =>
  (llm.calls.findLast((c) => c.tools.length > 0 && text(c.messages.at(-1)).endsWith(said))?.messages ?? []).filter(
    (m) => m.role === "user",
  );

test("a block is sent again when it changes or left the view, and a state that ended is said once", () => {
  const blocks = [
    { name: "context", text: "[context: Monday]" },
    { name: "task", text: "[task]\nFix the export" },
    { name: "message", text: "go on" },
  ];
  const all = () => true;
  const first = changedBlocks(blocks, undefined, all, new Set(["task"]));
  assert.deepEqual(first.blocks, blocks);
  const shown = first.next(7);
  // Unchanged and still above: only the clock and the message travel.
  const second = changedBlocks(blocks, shown, all, new Set(["task"]));
  assert.deepEqual(
    second.blocks.map((b) => b.name),
    ["context", "message"],
  );
  assert.deepEqual(second.next(9), shown, "the turn that showed it is still the one remembered");
  // Changed: sent whole.
  const edited = blocks.map((b) => (b.name === "task" ? { ...b, text: "[task]\nFix the export, then test it" } : b));
  assert.equal(changedBlocks(edited, shown, all).blocks.length, 3);
  // The turn that showed it was summarized, cut or forgotten (it is no longer sent): sent again.
  assert.equal(changedBlocks(blocks, shown, (at) => at >= 8).blocks.length, 3);
  // The task is gone: silence would read as "unchanged", so it is said, once.
  const none = blocks.filter((b) => b.name !== "task");
  const over = changedBlocks(none, shown, all, new Set(["task"]));
  assert.deepEqual(
    over.blocks.map((b) => b.text),
    ["[context: Monday]", "[no longer applies: task]", "go on"],
  );
  assert.deepEqual(changedBlocks(none, over.next(11), all, new Set(["task"])).blocks, none);
  // A block this turn did not look up (another kind of turn) is not called over.
  assert.deepEqual(changedBlocks(none, shown, all).blocks, none);
});

test("over many turns a task's chat stores its task block once, and again when the task changes", async () => {
  const llm = scriptedLlm(() => say("Done with that part."));
  const env = await startCore({ llm });
  try {
    const store = env.core.store;
    const task = await env.client.call("tasks.create", {
      title: "Fix the export button",
      description: "The export button on the invoices page does nothing on Safari.",
      goal: "Exporting invoices downloads a CSV on Safari and Chrome",
    });
    const chat = store.threads.create({ kind: "loose", title: "Work", agent_ids: ["superagent"], task_id: task.id });
    for (let n = 1; n <= 8; n++) {
      await env.client.call("threads.send", { thread: chat.id, text: `part ${n}` });
      await env.settle(chat.id);
    }
    const eighth = turnsOf(llm, "part 8");
    assert.equal(eighth.length, 8);
    assert.equal(eighth.filter((m) => text(m).includes("[task]")).length, 1, "the task block is in the history once");
    assert.match(text(eighth[0]), /\[task\]\nTask /);
    // Past the first, a turn stores its clock line and the message: before, each stored the whole block again.
    for (const m of eighth.slice(1)) assert.ok(text(m).length < 200, `a later turn stores ${text(m).length} chars`);
    // What was sent before is the same bytes one turn later.
    const seventh = turnsOf(llm, "part 7");
    assert.deepEqual(eighth.slice(0, 7).map(text), seventh.map(text));

    store.tasks.change(task.id, { plan: "- [x] Reproduce\n- [~] Fix the click" }, "superagent");
    await env.client.call("threads.send", { thread: chat.id, text: "part 9" });
    await env.settle(chat.id);
    const ninth = turnsOf(llm, "part 9");
    assert.match(text(ninth.at(-1)), /\[task\][\s\S]*Fix the click/, "a changed task is sent whole");
    assert.equal(ninth.filter((m) => text(m).includes("[task]")).length, 2);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a chat's plan is told while it changes and called over when it ends", async () => {
  const plans: Record<string, string> = {
    "start the plan": "- [~] Draft the page\n- [ ] Publish it",
    "finish the plan": "- [x] Draft the page\n- [x] Publish it",
  };
  // Asking the owner ends the turn that wrote the plan: no follow-up of its own reads the block first (D-315).
  const llm = scriptedLlm((_req, ctx) =>
    !ctx.afterTool && plans[ctx.said]
      ? callTool("p1", "plan", { steps: plans[ctx.said] })
      : say(ctx.said === "start the plan" ? "Shall I publish it?" : "ok"),
  );
  const env = await startCore({ llm });
  try {
    const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    const input = async (said: string) => {
      await env.client.call("threads.send", { thread: chat.id, text: said });
      await env.settle(chat.id);
      return text(turnsOf(llm, said).at(-1));
    };
    await input("start the plan");
    assert.match(await input("first"), /\[your plan in this chat\][\s\S]*Publish it/);
    assert.doesNotMatch(await input("second"), /your plan in this chat|no longer applies/);
    await input("finish the plan");
    assert.match(await input("third"), /\[no longer applies: plan\]/);
    assert.doesNotMatch(await input("fourth"), /your plan in this chat|no longer applies/);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("another session of a task, and a chat after its summary, start from what the earlier turns did", async () => {
  let scratch = "";
  const llm = scriptedLlm((_req, ctx) => {
    if (ctx.system.startsWith("You compress")) return { ...say(SUMMARY), usage: { input: 10, output: 5 } };
    scratch = /your temp folder, (\S+), never/.exec(ctx.system)?.[1] ?? scratch;
    const write = (name: string) => callTool(name, "file_write", { path: path.join(scratch, name), content: "#\n" });
    if (ctx.said === "write the report" && !ctx.afterTool) return write("report.md");
    if (ctx.said === "write its notes" && !ctx.afterTool) return write("notes.md");
    return say(ctx.said === "write the report" ? "The report is written; the tests are left." : "ok");
  });
  const env = await startCore({ llm, aux: true });
  try {
    const store = env.core.store;
    const task = await env.client.call("tasks.create", { title: "Write the report", goal: "report.md exists" });
    const session = (title: string) =>
      store.threads.create({ kind: "loose", title, agent_ids: ["superagent"], task_id: task.id }).id;
    const send = async (thread: string, said: string) => {
      await env.client.call("threads.send", { thread, text: said });
      await env.settle(thread);
      return text(turnsOf(llm, said).at(-1));
    };
    const first = session("First");
    // Its own turns are above it: nothing is told twice.
    assert.doesNotMatch(await send(first, "write the report"), /work so far/);
    assert.doesNotMatch(await send(first, "thanks"), /work so far/);

    // A new session of the same task has no history: it reads what the other one did.
    const second = session("Second");
    const cold = await send(second, "go on with the task");
    assert.match(cold, /\[work so far, kept by APX from earlier tool calls\]/);
    assert.match(cold, new RegExp(`Another session of this task, chat ${first} by `));
    assert.match(cold, /- wrote: \S*report\.md/);
    assert.match(cold, /- its last answer: "ok"/);
    assert.doesNotMatch(await send(second, "and then"), /work so far/, "unchanged: not sent again");

    // The first chat is summarized: the turn that wrote the file is no longer above, the note says what it did.
    for (const said of ["write its notes", "two", "three", "four", "five"]) await send(first, said);
    assert.equal((await env.client.call("threads.compact", { thread: first })).compacted, true);
    const warm = await send(first, "what is left?");
    assert.match(text(turnsOf(llm, "what is left?")[0]), /\[summary of the earlier conversation/);
    assert.match(warm, /This chat, \d earlier turn\(s\) no longer above \(the last ended completed/);
    // Files of one folder are named under it once.
    assert.match(warm, /- wrote: in \S+[/\\] report\.md, notes\.md\n/);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a memory change drops the summary of the chat that was shown the note, and no other", async () => {
  const llm = scriptedLlm((_req, ctx) =>
    ctx.system.startsWith("You compress") ? { ...say(SUMMARY), usage: { input: 10, output: 5 } } : say("noted"),
  );
  const env = await startCore({ llm, aux: true });
  try {
    const store = env.core.store;
    const note = await env.client.call("memory.add", {
      text: "Northwind invoices use the lavender prefix.",
      scope: "agent",
      agent: "superagent",
    });
    const summarized = async (agent_id: string) => {
      const chat = await env.client.call("threads.create", { kind: "loose", agent_id });
      for (const said of ["Northwind invoices: which prefix?", "two", "three", "four"]) {
        await env.client.call("threads.send", { thread: chat.id, text: said });
        await env.settle(chat.id);
      }
      assert.equal((await env.client.call("threads.compact", { thread: chat.id })).compacted, true);
      return chat.id;
    };
    const shown = await summarized("superagent");
    const other = await summarized("scout");
    const epoch = (thread: string) => store.threads.context(thread).compaction;
    assert.deepEqual(
      epoch(shown)?.memory?.[0]?.notes.map((n) => n.id),
      [note.id],
      "the summary keeps what it rests on",
    );
    assert.deepEqual(epoch(other)?.memory, []);

    // Another note changes: before, every chat lost its summary.
    const unrelated = await env.client.call("memory.add", { text: "Deploys go out on Tuesdays.", scope: "global" });
    await env.client.call("memory.remove", { id: unrelated.id });
    assert.ok(epoch(shown) && epoch(other), "no summary rested on that note");

    await env.client.call("memory.remove", { id: note.id });
    assert.equal(epoch(shown), undefined, "the chat that read the forgotten note is summarized again from its turns");
    assert.ok(epoch(other), "a chat that never saw it keeps its summary");
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
