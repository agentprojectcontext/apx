import assert from "node:assert/strict";
import { test } from "node:test";
import { canReadOwnScope } from "../domain/chat-access.ts";
import { consultReadsChat, consultSeesFile } from "../domain/contact-consult.ts";
import { CONTACT_CONSULT } from "../domain/runs.ts";
import { chatTools } from "./chats.ts";
import { readingFixture } from "./contact-project-reading.test-support.ts";
import type { ToolContext } from "./types.ts";

test("a group's listing project grants neither contact reading nor consult access to mixed history", async () => {
  const h = await readingFixture();
  try {
    const { project: other } = await h.env.client.call("projects.create", { name: "Northwind" });
    const peer = await h.env.client.call("agents.create", { project_id: h.project.id, slug: "peer", name: "Peer" });
    const foreign = await h.env.client.call("agents.create", {
      project_id: other.id,
      slug: "foreign",
      name: "Foreign",
    });
    const shared = await h.env.client.call("threads.group", {
      project_id: h.project.id,
      agent_ids: [h.agent.id, peer.id],
    });
    const mixed = await h.env.client.call("threads.group", {
      project_id: h.project.id,
      agent_ids: [h.agent.id, "superagent"],
    });
    const cross = await h.env.client.call("threads.group", {
      project_id: h.project.id,
      agent_ids: [h.agent.id, foreign.id],
    });
    const consult = h.store.threads.create({
      kind: "loose",
      title: "Session",
      agent_ids: ["superagent"],
      project_id: h.project.id,
      parent_id: h.thread.id,
      session: CONTACT_CONSULT,
    });
    const sub = h.store.threads.create({
      kind: "loose",
      title: "Session",
      agent_ids: [h.agent.id],
      project_id: h.project.id,
      parent_id: mixed.id,
    });
    for (const t of [mixed, cross, sub]) {
      h.store.messages.add({
        thread_id: t.id,
        author: { kind: "user" },
        parts: [
          { type: "text", text: "groupvault4471 https://docs.google.com/document/d/GroupPrivateDocument123456/edit" },
        ],
      });
      assert.equal(consultReadsChat(h.store, consult, t), false);
    }
    h.store.messages.add({
      thread_id: shared.id,
      author: { kind: "user" },
      parts: [{ type: "text", text: "groupallowed4471" }],
    });
    assert.equal(consultReadsChat(h.store, consult, shared), true);
    assert.equal(consultReadsChat(h.store, consult, h.ownerChat), true);
    assert.equal(consultSeesFile(h.store, consult, "GroupPrivateDocument123456"), false);
    assert.equal(h.reading().search(h.thread.id, h.agent.id, "groupvault4471").length, 0);
    assert.ok(h.reading().search(h.thread.id, h.agent.id, "groupallowed4471").length > 0);
    const peerRecord = h.store.agents.get(peer.id);
    assert.ok(peerRecord);
    assert.equal(canReadOwnScope(h.store, peerRecord, mixed), false);
    const runTool = async (name: string, args: Record<string, unknown>, thread = consult) => {
      const tool = chatTools(h.store).find((t) => t.name === name);
      assert.ok(tool);
      const ctx = { agent: h.store.agents.get("superagent"), thread } as unknown as ToolContext;
      const parsed = tool.parse(args);
      assert.ok(parsed.ok);
      return tool.run(parsed.args, ctx);
    };
    assert.doesNotMatch(await runTool("search_chats", { query: "groupvault4471" }), /groupvault4471/);
    assert.doesNotMatch(await runTool("read_chat", { chat: mixed.id }), /groupvault4471/);
    assert.doesNotMatch(await runTool("read_chat", { chat: sub.id }), /groupvault4471/);
    assert.match(await runTool("read_chat", { chat: shared.id }), /groupallowed4471/);
    assert.match(await runTool("read_chat", { chat: mixed.id }, h.ownerChat), /groupvault4471/);
    const { threads } = await h.env.client.call("threads.list", { project_id: h.project.id });
    assert.ok(threads.some((t) => t.id === mixed.id));
    assert.ok(threads.some((t) => t.id === cross.id));
    await h.env.client.call("threads.group_set", { thread: mixed.id, agent_ids: [h.agent.id, peer.id] });
    const changed = h.store.threads.get(mixed.id);
    assert.ok(changed);
    assert.equal(consultReadsChat(h.store, consult, changed), false);
    assert.equal(h.reading().search(h.thread.id, h.agent.id, "groupvault4471").length, 0);
  } finally {
    await h.close();
  }
});
