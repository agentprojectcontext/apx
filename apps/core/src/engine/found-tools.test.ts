// APX's rarely used tools are named in tool_search by use instead of sent on every call, loaded by name and run by
// name as before (DECISIONS.md#d-233, #d-234).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const llm = scriptedLlm((_req, { said, afterTool }) => {
  if (afterTool) return say("done");
  if (said === "list my routines") return callTool("r0", "routine_list", {});
  if (said === "list them through the bridge") return callTool("r1", "tool_run", { tool: "routine_list", args: {} });
  if (said === "show a chart") return callTool("w0", "show_widget", {});
  if (said === "load two by name")
    return callTool("s0", "tool_search", { names: ["routine_set", "show_widget", "task_list", "nope"] });
  if (said === "load as select") return callTool("s1", "tool_search", { query: "select:routine_list, edit_widget" });
  if (said === "make it a task") return callTool("k0", "task_create", { title: "Renew the domain" });
  if (said === "tasks through the bridge") return callTool("t0", "tool_run", { tool: "task_list", args: {} });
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

async function turn(text: string) {
  const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  const sent = await env.client.call("threads.send", { thread: t.id, text });
  await env.settle(t.id);
  return env.core.store.runs.steps(sent.run.id);
}

/** What the model read back from its last tool call. */
const readBack = () => String(llm.calls.at(-1)?.messages.findLast((m) => m.role === "tool")?.content ?? "");

test("a turn sends the tools most turns use, and names the rest in tool_search", async () => {
  await turn("hello");
  const tools = llm.calls.at(-1)?.tools ?? [];
  const names = tools.map((t) => t.function.name);
  // Handing work on is found when asked for, not the default move (DECISIONS.md#d-309).
  const found = ["routine_set", "show_widget", "agent_set", "apx_settings", "delegate", "task_create"];
  for (const rare of found) assert.ok(!names.includes(rare), rare);
  for (const kept of ["shell", "file_edit", "plan", "remember", "task_list"]) assert.ok(names.includes(kept), kept);
  const search = tools.find((t) => t.function.name === "tool_search");
  const said = search?.function.description ?? "";
  for (const rare of found) assert.match(said, new RegExp(`by use\\. [^.]*\\b${rare}\\b`));
  assert.match(said, /Routines: routine_list, routine_set; /, "grouped by what they are for");
  assert.match(said, /Another agent or a task for later, when the owner asks: delegate, task_create; /);
});

test("a task the owner asks for is still made by calling task_create by name", async () => {
  const [made] = await turn("make it a task");
  assert.equal(made?.tool, "task_create");
  assert.equal(made?.state, "ok");
});

test("tool_search loads tools by exact name, several at once, and says which are not here", async () => {
  await turn("load two by name");
  const back = readBack();
  assert.match(back, /## routine_set\n[\s\S]*args: \{/);
  assert.match(back, /## show_widget\n[\s\S]*args: \{/);
  assert.match(
    back,
    /<ax-chart[\s\S]*<ax-donut[\s\S]*never hex/,
    "a loaded show_widget teaches the kit's charts and tones",
  );
  assert.match(
    back,
    /not among the tools to load: task_list, nope; one you already have, call directly/,
    "a tool every turn has is not loaded twice",
  );
  await turn("load as select");
  assert.match(readBack(), /## routine_list\n[\s\S]*## edit_widget\n/);
});

test("a rarely used tool runs when called by its name, or through tool_run", async () => {
  const [direct] = await turn("list my routines");
  assert.equal(direct?.tool, "routine_list");
  assert.equal(direct?.state, "ok");
  const [bridged] = await turn("list them through the bridge");
  assert.equal(bridged?.state, "ok");
});

test("a found tool called with wrong arguments gets its schema back for the next try", async () => {
  await turn("show a chart");
  assert.match(readBack(), /invalid arguments for show_widget[\s\S]*args: \{/);
});

test("tool_run still runs only found tools, not the ones every turn has", async () => {
  await turn("tasks through the bridge");
  assert.match(readBack(), /unknown tool task_list/);
});
