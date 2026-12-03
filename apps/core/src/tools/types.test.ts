import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { defineTool } from "./types.ts";

function fixture() {
  let fields = 0;
  const args = z.object({
    get count() {
      fields++;
      return z.number().int().min(1).max(10).default(2);
    },
  });
  const tool = defineTool({
    name: "sample",
    description: "Read a sample.",
    args,
    effect: "none",
    deadlineMs: 60_000,
    title: () => "Read a sample",
    run: async (a) => String(a.count),
  });
  return { tool, args, fields: () => fields };
}

test("defining a tool leaves unused argument fields unresolved until its schema is requested", () => {
  const f = fixture();
  assert.equal(f.fields(), 0);
  assert.equal(f.tool.name, "sample");
  assert.equal(f.tool.effect, "none");
  assert.equal(f.fields(), 0);
  const parameters = f.tool.parameters;
  assert.ok(f.fields() > 0);
  const reads = f.fields();
  assert.equal(f.tool.parameters, parameters, "the model gets the same cached schema");
  assert.equal(f.fields(), reads);
  const { $schema: _, ...expected } = z.toJSONSchema(f.args, { io: "input" });
  assert.deepEqual(parameters, expected);
  assert.deepEqual({ ...f.tool }.parameters, expected, "schemas remain enumerable when tools are copied");
});

test("argument validation preserves defaults and bounds before the model schema is requested", () => {
  const { tool } = fixture();
  assert.deepEqual(tool.parse({}), { ok: true, args: { count: 2 } });
  assert.deepEqual(tool.parse({ count: 5 }), { ok: true, args: { count: 5 } });
  for (const count of [0, 11, 1.5, "2"]) {
    const result = tool.parse({ count });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /invalid arguments for sample: count:/);
  }
  assert.ok(tool.parameters);
  assert.deepEqual(tool.parse({}), { ok: true, args: { count: 2 } });
});

test("boot leaves unused tool schemas deferred while the first real call still validates and runs", async () => {
  const f = fixture();
  Object.defineProperty(f.tool, "approval", { value: undefined, writable: false, enumerable: true });
  const llm = scriptedLlm((req, { afterTool }) =>
    afterTool ? say(String(req.messages.at(-1)?.content)) : callTool("sample-call", "sample", {}),
  );
  const env = await startCore({ llm, extraTools: [f.tool] });
  try {
    assert.equal(f.fields(), 0, "adding the built-in approval must not read the schema");
    assert.equal(f.tool.approval, undefined, "boot must not mutate a supplied tool");
    const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
    await env.client.call("threads.send", { thread: thread.id, text: "Read a sample" });
    await env.settle(thread.id);
    const step = env.core.store.runs.list(thread.id).flatMap((run) => env.core.store.runs.steps(run.id));
    assert.equal(step.find((s) => s.tool === "sample")?.state, "ok");
    assert.equal(step.find((s) => s.tool === "sample")?.result, "2");
    assert.ok(f.fields() > 0);
    const offered = llm.calls[0]?.tools?.find((tool) => tool.function.name === "sample");
    assert.deepEqual(offered?.function.parameters, f.tool.parameters);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
