// Home does the work itself and finds a teammate with list_agents: its turn carries no [agents] block, while a
// project chat with agents still does (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { worksIn } from "../domain/projects.ts";
import { rosterBlock } from "./context.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const llm = scriptedLlm(() => say("Done."));

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const inputOf = (call: (typeof llm.calls)[number] | undefined) => String(call?.messages.at(-1)?.content);

test("Home's first turn carries no agents block; a project chat with agents still does", async (t) => {
  const { project } = await env.client.call("projects.create", { name: "Acme" });
  await env.client.call("agents.create", { slug: "nora", name: "Nora", role: "Finance" });
  const builder = (
    await env.client.call("agents.create", { slug: "builder", name: "Builder", role: "Builds", project_id: project.id })
  ).id;

  let from = llm.calls.length;
  await env.client.call("threads.send", { thread: "home", text: "hello" });
  await env.settle("home");
  const home = inputOf(llm.calls[from]);
  assert.match(home, /hello/);
  assert.doesNotMatch(home, /\[agents\]|Other agents here/);
  // Nothing about the team is stored for Home, so no later turn brings it back.
  assert.equal(env.core.store.threads.context("home").roster_hash, undefined);
  from = llm.calls.length;
  await env.client.call("threads.send", { thread: "home", text: "again" });
  await env.settle("home");
  assert.doesNotMatch(inputOf(llm.calls[from]), /\[agents\]/);

  const chat = await env.client.call("threads.create", {
    kind: "loose",
    agent_id: "superagent",
    project_id: project.id,
  });
  from = llm.calls.length;
  await env.client.call("threads.send", { thread: chat.id, text: "hello" });
  await env.settle(chat.id);
  const inProject = inputOf(llm.calls[from]);
  assert.match(inProject, /\[agents\]\nOther agents here and what each owns:/);
  assert.ok(inProject.includes(`(id: ${builder}): Builds`), inProject);

  // What Home's first turn no longer carries, with this team.
  const store = env.core.store;
  const homeThread = store.threads.get("home");
  const superagent = store.agents.get("superagent");
  assert.ok(homeThread && superagent);
  const roster = rosterBlock(superagent, store.agents.list(), homeThread, (a) =>
    worksIn(store.projects, a.project_id, homeThread.project_id),
  );
  const saved = `[agents]\n${roster.text}\n`.length;
  assert.match(roster.text, /Nora \(id: nora\)/);
  const team = store.agents.list().length - 1;
  t.diagnostic(`Home's first turn saves ${saved} chars with ${team} other agents (one in a project)`);
});
