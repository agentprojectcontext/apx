import assert from "node:assert/strict";
import { test } from "node:test";
import { consultReadsChat } from "../domain/contact-consult.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

test("a project's group with the super-agent keeps its listing and each member's own scope", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Noted.")) });
  try {
    const { project } = await env.client.call("projects.create", { name: "Northwind" });
    const agent = await env.client.call("agents.create", { project_id: project.id, slug: "theo", name: "Theo" });
    const group = await env.client.call("threads.group", {
      project_id: project.id,
      agent_ids: ["superagent", agent.id],
    });
    assert.equal(group.project_id, project.id);
    assert.equal((await env.client.call("threads.get", { thread: group.id })).thread.project_id, project.id);
    assert.ok(
      (await env.client.call("threads.list", { project_id: project.id })).threads.some((t) => t.id === group.id),
    );
    await env.client.call("threads.send", { thread: group.id, text: "@Theo and @superagent, answer briefly." });
    await waitFor(() => env.core.store.threads.sessions(group.id).length === 2, "both members' sessions");
    const sessions = env.core.store.threads.sessions(group.id);
    assert.equal(sessions.find((t) => t.agent_ids[0] === agent.id)?.project_id, project.id);
    assert.equal(sessions.find((t) => t.agent_ids[0] === "superagent")?.project_id, undefined);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});

test("a group's explicit project and membership survive reopening the store", async () => {
  await using home = tempDir();
  const llm = scriptedLlm(() => say("Noted."));
  const env = await startCore({ home: home.path, llm });
  let groupId = "";
  let projectId = "";
  let agentId = "";
  try {
    const { project } = await env.client.call("projects.create", { name: "Northwind" });
    projectId = project.id;
    const agent = await env.client.call("agents.create", { project_id: project.id, slug: "theo", name: "Theo" });
    agentId = agent.id;
    groupId = (await env.client.call("threads.group", { project_id: project.id, agent_ids: ["superagent", agent.id] }))
      .id;
  } finally {
    await env.core.close();
  }
  const reopened = await startCore({ home: home.path, llm });
  try {
    const { thread } = await reopened.client.call("threads.get", { thread: groupId });
    assert.equal(thread.project_id, projectId);
    assert.deepEqual(thread.agent_ids, ["superagent", agentId]);
    assert.equal(consultReadsChat(reopened.core.store, { project_id: projectId }, thread), false);
    const { threads } = await reopened.client.call("threads.list", { project_id: projectId });
    assert.ok(threads.some((t) => t.id === groupId));
  } finally {
    await reopened.core.close();
    await reopened.cleanup();
  }
});

test("Inbox groups infer only a shared project; an explicit project does not move other projects' agents", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Noted.")) });
  try {
    const { project: first } = await env.client.call("projects.create", { name: "Northwind" });
    const { project: second } = await env.client.call("projects.create", { name: "Acme" });
    const theo = await env.client.call("agents.create", { project_id: first.id, slug: "theo", name: "Theo" });
    const mara = await env.client.call("agents.create", { project_id: first.id, slug: "mara", name: "Mara" });
    const iris = await env.client.call("agents.create", { project_id: second.id, slug: "iris", name: "Iris" });
    const shared = await env.client.call("threads.group", { agent_ids: [theo.id, mara.id] });
    assert.equal(shared.project_id, first.id);
    const mixed = await env.client.call("threads.group", { agent_ids: ["superagent", theo.id] });
    assert.equal(mixed.project_id, undefined);
    const cross = await env.client.call("threads.group", { agent_ids: [theo.id, iris.id] });
    assert.equal(cross.project_id, undefined);
    const explicit = await env.client.call("threads.group", { project_id: first.id, agent_ids: [theo.id, iris.id] });
    assert.equal(explicit.project_id, first.id);
    await env.client.call("threads.send", { thread: explicit.id, text: "@Theo and @Iris, answer briefly." });
    await waitFor(() => env.core.store.threads.sessions(explicit.id).length === 2, "both project members' sessions");
    assert.equal(
      env.core.store.threads.sessions(explicit.id).find((t) => t.agent_ids[0] === iris.id)?.project_id,
      second.id,
    );
    await assert.rejects(
      env.client.call("threads.group", { project_id: "missing-project", agent_ids: [theo.id, iris.id] }),
      /project .* not found/,
    );
    assert.equal(env.core.store.agents.get(iris.id)?.project_id, second.id);
    assert.equal(env.core.store.agents.get("superagent")?.project_id, undefined);
  } finally {
    await env.core.close();
    await env.cleanup();
  }
});
