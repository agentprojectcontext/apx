import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, ChannelInfo, Thread } from "@apx/protocol";
import { agentRole, answers, hatNow } from "./who.ts";

const agent = (id: string, more: Partial<Agent> = {}) => ({ id, name: id, kind: "agent", ...more }) as Agent;
const account = (id: string, agent_id: string, contacts_agent_id?: string) =>
  ({ id, agent_id, contacts_agent_id }) as ChannelInfo;
const chat = (id: string, agent_id: string, updated_at: string, more: Partial<Thread> = {}) =>
  ({ id, agent_ids: [agent_id], updated_at, ...more }) as Thread;

test("a project's agent and a channel's are told apart, and one with neither is neither", () => {
  const channels = [account("wa", "roby", "luz"), account("tg", "nilo")];
  assert.equal(agentRole(agent("roby", { kind: "secretary" }), channels), "super");
  assert.equal(agentRole(agent("nilo", { project_id: "acme" }), channels), "project");
  assert.equal(agentRole(agent("luz"), channels), "channel");
  assert.equal(agentRole(agent("ana", { serving: true }), []), "channel", "made for people, before it has an account");
  assert.equal(agentRole(agent("leo"), channels), "free");
  assert.deepEqual(
    answers(agent("roby"), channels).map((c) => c.id),
    ["wa"],
    "the owner's own chats there are still answered by it",
  );
});

test("the hat an agent has on is the one of its latest chat, not one it wore before nor a sub-chat's", () => {
  const threads = Object.fromEntries(
    [
      chat("old", "nilo", "2026-01-01", { hat: "review" }),
      chat("new", "nilo", "2026-01-03", { hat: "code" }),
      chat("sub", "nilo", "2026-01-04", { parent_id: "new" }),
      chat("other", "teo", "2026-01-05"),
    ].map((t) => [t.id, t]),
  );
  assert.equal(hatNow("nilo", threads), "code");
  assert.equal(hatNow("teo", threads), undefined);
});
