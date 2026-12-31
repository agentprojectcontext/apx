import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, ChannelInfo } from "@apx/protocol";
import type { T } from "../i18n/index.ts";
import { answerersOf, answerNames, answersLine, chatAgentId } from "./answerers.ts";

const texts: Record<string, string> = {
  "ch.answersBy": "{agent} answers",
  "ch.answersSplit": "You talk to {agent} · {contacts} answers your contacts",
  "ch.agentGone": "an agent that no longer exists",
};
const t: T = (key, vars) => (texts[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ""));
const agents = { a1: { id: "a1", name: "Ada" }, a2: { id: "a2", name: "Bruno" } } as unknown as Record<string, Agent>;
const account = (agent_id: string, contacts_agent_id?: string) =>
  ({ id: "c1", agent_id, contacts_agent_id }) as unknown as ChannelInfo;

test("an account whose contacts have another agent says both", () => {
  assert.equal(
    answersLine(answerersOf(account("a1", "a2"), agents), t),
    "You talk to Ada · Bruno answers your contacts",
  );
  assert.equal(answersLine(answerersOf(account("a1", "a1"), agents), t), "Ada answers");
  assert.equal(answersLine(answerersOf(account("a1"), agents), t), "Ada answers");
});

test("the short form names both agents, only while the account answers others", () => {
  assert.equal(answerNames({ agent_id: "a1", contacts_agent_id: "a2" }, agents), "Ada · Bruno");
  assert.equal(answerNames({ agent_id: "a1", contacts_agent_id: "a2", owner_only: true }, agents), "Ada");
  assert.equal(answerNames({ agent_id: "a1", contacts_agent_id: "a1" }, agents), "Ada");
  assert.equal(answerNames({ agent_id: "a1" }, agents), "Ada");
});

test("a removed agent never shows as its id", () => {
  assert.equal(answersLine(answerersOf(account("gone-7"), agents), t), "An agent that no longer exists answers");
  const split = answersLine(answerersOf(account("a1", "gone-7"), agents), t);
  assert.equal(split, "You talk to Ada · an agent that no longer exists answers your contacts");
});

test("a contact's chat is answered by its own agent, not the account's", () => {
  const ch = account("a1", "a2");
  assert.equal(chatAgentId(ch, undefined, undefined), "a2");
  assert.equal(chatAgentId(account("a1"), undefined, undefined), "a1");
  assert.equal(chatAgentId(ch, { agent_id: "a3" }, undefined), "a3");
  // Once handed over, the chat's own agent wins.
  assert.equal(chatAgentId(ch, { agent_id: "a3" }, { agent_ids: ["a4"] }), "a4");
});

test("where people only comment, only who answers them is named", () => {
  const ig = { ...account("a1", "a2"), type: "instagram" } as ChannelInfo;
  assert.equal(answersLine(answerersOf(ig, agents), t), "Bruno answers");
  assert.equal(answerNames(ig, agents), "Bruno");
  assert.equal(answerNames({ type: "instagram", agent_id: "a1" }, agents), "Ada");
});
