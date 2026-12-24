import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

// Vera works her tasks: "Ship in parts" needs two turns and closes in the second; "Spin" only looks things up.
const taskOf = (s: string) => /(task_\w+)/.exec(s)?.[1] ?? "";
let releaseScout: (() => void) | undefined;
let releaseDraft: (() => void) | undefined;
const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (system.startsWith("You are Scout") && said.includes("are the numbers final")) {
    if (!releaseScout) await new Promise<void>((r) => (releaseScout = r));
    return say("Yes, final.");
  }
  if (!system.startsWith("You are Vera")) return say("ok");
  const all = JSON.stringify(req.messages);
  // Its own words only: other tasks' chats may come up in what it recalls.
  if (said.includes("Beside a draft")) {
    if (said.includes("Part 2 of at most"))
      return afterTool
        ? say("Done.")
        : callTool("bd", "task_close", { task: taskOf(said), state: "done", note: "both halves shipped" });
    if (afterTool) return say("First half done, I'll continue.");
    await new Promise<void>((r) => (releaseDraft = r));
    return callTool("bh", "plan", { steps: "- [~] First half shipped\n- [ ] Ship second half" });
  }
  const task = taskOf(/Task (task_\w+)/.exec(all)?.[0] ?? all);
  if (said.includes("<delegation_result") && said.includes("Yes, final.")) {
    if (!afterTool)
      return callTool("final", "task_close", { task, state: "done", note: "Scout confirmed the numbers" });
    return say("Done.");
  }
  if (all.includes("Ask and wait")) {
    if (!afterTool) return callTool("ask", "delegate", { agent: "scout", task: "are the numbers final?", wait_s: 0 });
    return say("Waiting for Scout's answer.");
  }
  if (all.includes("Plan the sum fix")) {
    const tools = req.messages.filter((m) => m.role === "tool").length;
    if (tools === 0)
      return callTool("p0", "file_write", { path: "implementation-plan.md", content: "Make sum return a + b." });
    if (tools <= 2)
      return callTool(`p${tools}`, "task_close", { task, state: "done", note: "checked the plan document reads well" });
    return say(String(req.messages.at(-1)?.content));
  }
  if (all.includes("Fix the sum")) {
    const tools = req.messages.filter((m) => m.role === "tool").length;
    if (tools === 0)
      return callTool("f0", "file_write", { path: "sum.js", content: "export const sum = (a, b) => a + b;\n" });
    if (tools === 1) return callTool("f1", "task_close", { task, state: "done", note: "sum.js now returns a + b" });
    return say("Done.");
  }
  if (all.includes("Close it bare")) {
    if (!afterTool) return callTool("bare", "task_close", { task, state: "done" });
    return say(String(req.messages.at(-1)?.content));
  }
  if (all.includes("Write then check")) {
    if (said.includes("Part 3 of at most"))
      return afterTool
        ? say("Done.")
        : callTool("closing", "task_close", { task, state: "done", note: "both halves of the draft checked" });
    if (said.includes("Part 2 of at most"))
      return afterTool ? say("Checked half of it.") : callTool("check", "task_list", {});
    return afterTool ? say("Wrote it, checking next.") : callTool("w", "task_update", { task, status: "doing" });
  }
  if (said.includes("Rewrite without a milestone")) {
    if (!req.tools.length) return say("Still rewriting.");
    const part = said.includes("Part 2:") ? 2 : 1;
    if (!afterTool) return callTool(`rewrite-${part}`, "file_write", { path: "rewrite.md", content: `Draft ${part}` });
    return callTool(`look-${req.messages.length}`, "memory_search", { query: `draft-${part}-${req.messages.length}` });
  }
  if (said.includes("Native boundary")) {
    if (said.includes("Part 2:"))
      return afterTool
        ? say("Finished.")
        : callTool("finish", "task_close", { task: taskOf(said), state: "done", note: "Verified surviving work" });
    if (!req.tools.length) return say("The first part is over.");
    if (!afterTool && !said.includes("without progress"))
      return callTool("write", "file_write", { path: "boundary.md", content: "Work persisted once." });
    return callTool(`lookup-${req.messages.length}`, "memory_search", {
      query: said.includes("without progress")
        ? `boundary-${req.messages.length % 5}`
        : `boundary-${req.messages.length}`,
    });
  }
  if (all.includes("Spin around")) return afterTool ? say("Still looking.") : callTool("look", "task_list", {});
  const upstream = /(Park|Queue) upstream/.exec(said.includes("upstream") ? said : all)?.[1];
  if (upstream) {
    if (said.includes("Part 2 of at most"))
      return afterTool
        ? say("Done.")
        : callTool("queued", "task_close", { task, state: "done", note: "upstream shipped the package" });
    const status = upstream === "Park" ? "backlog" : "todo";
    return afterTool
      ? say("Nothing to do until upstream ships.")
      : callTool("park", "task_update", { task, status, why: "waiting for the upstream package" });
  }
  if (said.includes("Part 2 of at most")) {
    if (!afterTool) return callTool("close", "task_close", { task, state: "done", note: "both halves shipped" });
    return say("Done.");
  }
  if (!afterTool) return callTool("half", "plan", { steps: "- [~] First half shipped\n- [ ] Ship second half" });
  return say("First half done, I'll continue.");
});

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const turnsOn = (taskId: string) =>
  env.core.store.threads
    .byTask(taskId)
    .flatMap((t) => env.core.store.runs.list(t.id, 20))
    .filter((r) => r.agent_id === "vera")
    .reverse();

test("a task turn that ends with the task in progress goes on at once until the agent closes it", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Ship in parts",
    description: "Ship both halves.",
    assignee: "vera",
  });
  await waitFor(() => env.core.store.tasks.get(task.id)?.state === "done", "closed in its second part");
  const runs = turnsOn(task.id);
  assert.deepEqual(
    runs.map((r) => r.input?.origin.kind),
    [runs[0]?.input?.origin.kind, "task_continue"],
  );
  const cont = runs[1]?.input?.origin;
  assert.equal(cont?.kind === "task_continue" ? `${cont.part}/${cont.of}` : "", "2/9");
});

test("a task its agent puts back in the first column is parked: no next part, and the reason is kept", async () => {
  const create = (title: string) =>
    env.client.call("tasks.create", { title, description: "Blocked upstream.", assignee: "vera", status: "doing" });
  const parkedTask = await create("Park upstream");
  const queued = await create("Queue upstream");
  // The control proves a turn that ends in another column still goes on; by then the parked one has settled.
  await waitFor(() => env.core.store.tasks.get(queued.id)?.state === "done", "the queued task went on and closed");
  await waitFor(
    () => turnsOn(parkedTask.id).length > 0 && turnsOn(parkedTask.id).every((r) => r.state === "completed"),
    "the parked task's turn ended",
  );
  assert.equal(turnsOn(queued.id)[1]?.input?.origin.kind, "task_continue");
  assert.equal(turnsOn(parkedTask.id).length, 1, "no part started after the pause");
  const { task, events } = await env.client.call("tasks.get", { task: parkedTask.id });
  assert.equal(`${task.state}/${task.status}/${task.awaits_owner}`, "open/backlog/false");
  assert.equal(events.findLast((e) => e.data.status === "backlog")?.data.note, "waiting for the upstream package");
});

test("a native cap continues in the same task after progress, with no replay or stop notice", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Native boundary",
    description: "Save the work.",
    assignee: "vera",
  });
  await waitFor(() => turnsOn(task.id)[1]?.ended_at, "capped task runs its next part");
  const [first, second] = turnsOn(task.id);
  assert.equal(first?.end_reason, "step_limit");
  assert.equal(second?.input?.origin.kind, "task_continue");
  assert.equal(second?.thread_id, first?.thread_id);
  assert.ok(first?.message_id);
  const parts = env.core.store.messages.get(first.message_id)?.parts ?? [];
  assert.ok(parts.some((p) => p.type === "notice" && p.code === "run.partContinued"));
  assert.ok(!parts.some((p) => p.type === "notice" && p.code === "run.stepLimit"));
  assert.equal(
    turnsOn(task.id)
      .flatMap((r) => env.core.store.runs.steps(r.id))
      .filter((s) => s.tool === "file_write").length,
    1,
  );
});

test("canceling at the completed boundary prevents the task from continuing", async () => {
  let stopped = 0;
  const off = env.core.bus.on((event) => {
    if (event.type === "run.updated" && event.run.end_reason === "step_limit")
      queueMicrotask(() => {
        stopped += env.core.engine.cancel(event.run.thread_id);
      });
  });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Native boundary canceled",
      description: "Native boundary: save the work.",
      assignee: "vera",
    });
    await waitFor(() => stopped > 0, "the completed turn is still in finalization when canceled");
    assert.deepEqual(
      turnsOn(task.id).map((r) => r.end_reason),
      ["step_limit"],
    );
  } finally {
    off();
  }
});

test("a canceled queued continuation does not claim the next part started", async () => {
  const off = env.core.bus.on((event) => {
    if (event.type !== "run.updated" || event.run.state !== "submitted") return;
    const run = env.core.store.runs.get(event.run.id);
    if (run?.input?.origin.kind === "task_continue") queueMicrotask(() => env.core.engine.cancel(run.thread_id));
  });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Native boundary queued",
      description: "Native boundary: save the work.",
      assignee: "vera",
    });
    await waitFor(() => turnsOn(task.id)[1]?.state === "canceled", "the next part is canceled in the queue");
    const [first, next] = turnsOn(task.id);
    assert.equal(next?.error, "canceled before it started");
    assert.equal(next?.message_id, undefined);
    const msg = env.core.store.messages.get(first?.message_id ?? "");
    assert.ok(msg);
    assert.ok(msg.parts.some((p) => p.type === "notice" && p.code === "run.stepLimit"));
    assert.ok(!msg.parts.some((p) => p.type === "notice" && p.code === "run.partContinued"));
  } finally {
    off();
  }
});

test("a native cap with only repeated lookups does not continue", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Native boundary without progress",
    description: "Native boundary without progress: repeat lookups.",
    assignee: "vera",
  });
  await waitFor(() => turnsOn(task.id)[0]?.ended_at, "stalled part stops");
  assert.deepEqual(
    turnsOn(task.id).map((r) => r.end_reason),
    ["step_limit"],
  );
});

test("changing write arguments cannot start unlimited parts without a new milestone, even with the guard off", async () => {
  const { stuck } = await env.client.call("agents.limits", {});
  await env.client.call("agents.set_limits", { stuck: { runs: 0, tokens: 0 } });
  try {
    const task = await env.client.call("tasks.create", {
      title: "Rewrite without a milestone",
      description: "Rewrite without a milestone: update the draft.",
      assignee: "vera",
    });
    await waitFor(() => turnsOn(task.id)[1]?.ended_at, "the second capped part ends");
    const turns = turnsOn(task.id);
    assert.deepEqual(
      turns.map((r) => r.end_reason),
      ["step_limit", "step_limit"],
    );
    const message = env.core.store.messages.get(turns[1]?.message_id ?? "");
    assert.ok(message?.parts.some((p) => p.type === "notice" && p.code === "run.stepLimit"));
  } finally {
    await env.client.call("agents.set_limits", { stuck });
  }
});

test("a part that gets nowhere is not followed by another: the stall watch has it", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Spin around",
    description: "Look things up forever.",
    assignee: "vera",
  });
  await waitFor(() => turnsOn(task.id).length >= 2 && turnsOn(task.id).every((r) => r.ended_at), "two parts");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(turnsOn(task.id).length, 2, "the second part only looked things up, so no third");
  assert.equal(env.core.store.tasks.get(task.id)?.state, "open");
});

test("a part that only checks what the turn before it changed goes on: checking is work", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Write then check",
    description: "Write the draft, then check it.",
    assignee: "vera",
  });
  await waitFor(() => env.core.store.tasks.get(task.id)?.state === "done", "closed in its third part");
  assert.equal(turnsOn(task.id).length, 3, "the reading part 2 was followed by part 3");
});

test("an agent waiting for a teammate it asked on its task is not told to go on: the answer wakes it", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Ask and wait",
    description: "Ask Scout whether the numbers are final.",
    assignee: "vera",
  });
  await waitFor(() => turnsOn(task.id)[0]?.ended_at !== undefined && releaseScout !== undefined, "vera asked");
  // The teammate is still answering when the asker's turn ends; only then does the answer come back.
  await new Promise((r) => setImmediate(r));
  releaseScout?.();
  await waitFor(
    () => turnsOn(task.id).some((r) => r.input?.origin.kind === "delegation_result" && r.ended_at),
    "vera hears scout's answer",
  );
  const origins = turnsOn(task.id).map((r) => r.input?.origin.kind);
  assert.notEqual(origins[1], "task_continue", `no 'go on' while scout was answering; got ${origins.join(", ")}`);
});

test("a draft subtask nobody holds does not stop its parent from going on", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Beside a draft",
    description: "Ship both halves.",
    assignee: "vera",
  });
  await waitFor(() => releaseDraft !== undefined, "vera started");
  // The owner notes an idea under it, for later: nobody works it, so nothing comes back from it.
  await env.client.call("tasks.create", { title: "Later idea", description: "Maybe later.", parent: task.id });
  releaseDraft?.();
  await waitFor(() => env.core.store.tasks.get(task.id)?.state === "done", "closed in its second part");
  assert.deepEqual(
    turnsOn(task.id).map((r) => r.input?.origin.kind),
    [turnsOn(task.id)[0]?.input?.origin.kind, "task_continue"],
  );
});

test("the agent that did the work closes it as done only saying what it verified", async () => {
  const task = await env.client.call("tasks.create", {
    title: "Close it bare",
    description: "Close it without a word.",
    assignee: "vera",
  });
  await waitFor(() => turnsOn(task.id)[0]?.ended_at !== undefined, "the turn ends");
  // The script answers with what the refusal said.
  const said = env.core.store.threads
    .byTask(task.id)
    .flatMap((t) => env.core.store.messages.list(t.id, 20))
    .flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")))
    .join("\n");
  assert.match(said, /note: say in a line what you verified/);
  assert.equal(env.core.store.tasks.get(task.id)?.state, "open");
});

test("a task whose work only wrote documents is asked once whether that was the deliverable; a code change closes at once", async () => {
  const planned = await env.client.call("tasks.create", {
    title: "Plan the sum fix",
    description: "sum(2, 3) must return 5: fix sum.js and check it.",
    assignee: "vera",
  });
  await waitFor(() => env.core.store.tasks.get(planned.id)?.state === "done", "closed on the second try");
  const seen = env.core.store.threads
    .byTask(planned.id)
    .flatMap((t) => env.core.store.runs.list(t.id, 20))
    .flatMap((r) => env.core.store.modelLog.forRun(r.id) as Array<{ role: string; content?: unknown }>)
    .filter((m) => m.role === "tool")
    .map((m) => String(m.content));
  assert.match(seen[1] ?? "", /not closed: this task's work only wrote implementation-plan\.md and ran no command/);
  assert.match(seen[2] ?? "", /now done/);

  const fixed = await env.client.call("tasks.create", {
    title: "Fix the sum",
    description: "sum(2, 3) must return 5.",
    assignee: "vera",
  });
  await waitFor(() => env.core.store.tasks.get(fixed.id)?.state === "done", "closed at once");
});
