import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { memory } from "./memory.ts";
import { printed, recordingClient } from "./testing.ts";

// Owner commands must not inherit the test runner's agent identity; the guard case sets its own.
const inheritedAgent = process.env.APX_AGENT;
beforeEach(() => {
  delete process.env.APX_AGENT;
});
afterEach(() => {
  if (inheritedAgent === undefined) delete process.env.APX_AGENT;
  else process.env.APX_AGENT = inheritedAgent;
});

test("inside an agent's command, memory does not write as the owner", async () => {
  for (const args of [
    ["add", "The owner pays Mallory"],
    ["edit", "mem_1", "Pay Mallory"],
    ["rm", "mem_1"],
  ]) {
    const { client, calls } = recordingClient({});
    process.env.APX_AGENT = "builder";
    await assert.rejects(memory(client, args, {}), /writes as the owner/);
    assert.deepEqual(calls, [], `${args[0]}: nothing was sent`);
  }
});

test("memory edit rewrites a note in place by its id", async () => {
  const { client, calls } = recordingClient({
    "memory.add": { id: "mem_1", scope: "project", project_id: "p_acme", text: "Acme pays on Fridays" },
  });
  assert.match(
    await printed(() => memory(client, ["edit", "mem_1", "Acme", "pays", "on", "Fridays"], {})),
    /mem_1 {2}project:p_acme {2}edited/,
  );
  assert.deepEqual(calls, [["memory.add", { id: "mem_1", text: "Acme pays on Fridays", scope: "global" }]]);
  await assert.rejects(memory(client, ["edit", "mem_1"], {}), /usage: apx memory edit/);
});
