// A Flow made for an agent that is a hat now goes on: its project's agent does the step with that hat on
// (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { FlowGraph, FlowNode } from "@apx/protocol/flow-graph";
import { planFlowAiStep } from "../flow-ai-step.ts";
import { waitFor } from "../testkit/platform.ts";
import { hatsProject } from "./hats.test-support.ts";
import { createPermissions } from "./permissions.ts";

type Ai = Extract<FlowNode, { kind: "agent" }>;
let h: Awaited<ReturnType<typeof hatsProject>>;
before(async () => {
  h = await hatsProject();
});
after(() => h.close());

const step = (fields: Partial<Ai>): Ai => ({
  id: "ask",
  kind: "agent",
  label: "Ask",
  prompt: "Look at this request.",
  input: { kind: "event", path: [] },
  ...fields,
});

async function publish(id: string, node: Ai) {
  const graph: FlowGraph = {
    schemaVersion: 2,
    nodes: [{ kind: "webhook", id: "start", label: "Webhook" }, node],
    edges: [{ source: "start", target: node.id }],
    layout: [],
  };
  const made = {
    id,
    projectId: h.project,
    name: id,
    enabled: false,
    predicates: [],
    tableKey: "latest" as const,
    action: { kind: "none" as const },
  };
  await h.call("flows.set", made);
  const draft = await h.call("flows.draft_save", { flow: id, expectedVersion: null, graph });
  await h.call("flows.publish", {
    flow: id,
    expectedDraftVersion: draft.draftVersion ?? 0,
    expectedPublishedRevision: null,
  });
  await h.call("flows.set", { ...made, ...h.store.flows.get(id), enabled: true });
}

/** Runs the Flow once and says who did its step, in what chat. */
async function run(id: string) {
  const { event } = await h.call("flows.run_now", { flow: id, data: { text: "A lamp arrived broken" } });
  await waitFor(
    () => h.store.flows.events(id, 10).find((e) => e.event_id === event && e.state !== "pending"),
    "the run to end",
  );
  const done = h.store.flowGraphRuns.detail(id, event)?.steps.find((s) => s.node === "ask");
  assert.equal(done?.state, "succeeded");
  const thread = done?.thread_id ?? assert.fail("no chat");
  return { thread, agent: h.store.runs.list(thread, 1)[0]?.agent_id, context: h.store.threads.context(thread) };
}

test("Flows do not hold a project's switch, and each step goes on with its agent's hat and its stricter mode", async () => {
  await publish("copy", step({ agent: h.writer }));
  await publish("check", step({ agent: h.reviewer }));
  await publish("chosen", step({ agent: h.reviewer, autonomy: "auto" }));
  assert.equal((await run("copy")).agent, h.writer);
  const kept = h.db.prepare("SELECT graph FROM flow_graph_revisions ORDER BY flow_id").all();
  const seen = await h.call("projects.hats_preview", { project: h.project });
  assert.deepEqual(seen.blockers, []);
  await h.apply();

  const permissions = createPermissions({ store: h.store, home: h.env.home });
  const lead = h.store.agents.get(h.lead) ?? assert.fail("no lead");
  const mode = (thread: string) => permissions.agentIn(lead, thread).autonomy;
  const copy = await run("copy");
  assert.deepEqual([copy.agent, copy.context.hat], [h.lead, h.writer]);
  assert.match(String(h.llm.calls.at(-1)?.messages.at(-1)?.content), /Write in short sentences\./);
  const check = await run("check");
  assert.deepEqual([check.agent, check.context.hat, mode(check.thread)], [h.lead, h.reviewer, "plan"]);
  const chosen = await run("chosen");
  assert.equal(mode(chosen.thread), "auto", "the step's own mode is the owner's pick");

  // The published drawings are as they were, so going back has nothing to undo in them.
  await h.call("projects.hats_restore", { project: h.project });
  assert.deepEqual(h.db.prepare("SELECT graph FROM flow_graph_revisions ORDER BY flow_id").all(), kept);
  assert.equal((await run("copy")).agent, h.writer);
  await h.apply();
});

test("a step on a command line tool is briefed with the hat, and only reads when that agent did", () => {
  const plan = planFlowAiStep(h.store, h.project, step({ agent: h.reviewer, model: "claude" }), {});
  assert.equal(plan?.agent.id, h.lead);
  assert.equal(plan?.write, "read-only");
  assert.match(plan?.text ?? "", /grants nothing[\s\S]*Only read and report\./);
});
