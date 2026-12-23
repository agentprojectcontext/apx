import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, Part } from "./index.ts";
import { answersAlone, answersThem, failedAnswer, withOthers } from "./unanswered.ts";

const person = { kind: "person", id: "p1", name: "Tomas", channel: "tg" } as Message["author"];
const agent = { kind: "agent", id: "superagent" } as Message["author"];
const said = (id: string, author: Message["author"], text?: string, code?: string) => ({
  id,
  author,
  parts: [
    ...(text ? [{ type: "text", text }] : []),
    ...(code ? [{ type: "notice", level: "error", code, text: "x" }] : []),
  ] as Part[],
});

test("the last answer failed and nobody answered since", () => {
  const chat = [said("1", person, "Hi"), said("2", agent, undefined, "run.noModel")];
  assert.equal(failedAnswer(chat)?.message_id, "2");
  assert.equal(failedAnswer([...chat, said("3", person, "Hello?")])?.message_id, "2", "they wrote again");
});

test("answered since, by anyone, or being answered now: nothing to offer", () => {
  const chat = [said("1", person, "Hi"), said("2", agent, undefined, "run.failed")];
  assert.equal(failedAnswer([...chat, said("3", { kind: "user", direct: true }, "Yes")]), undefined);
  assert.equal(failedAnswer([...chat, said("3", agent, "Yes")]), undefined);
  assert.equal(failedAnswer([...chat, said("3", agent)]), undefined, "a turn just started");
  assert.equal(failedAnswer([said("1", person, "Hi"), said("2", agent, "Half", "run.failed")]), undefined);
  assert.equal(failedAnswer([]), undefined);
});

test("a limit that lifts within a day is answered alone; any other failure waits for the owner", () => {
  const ended_at = "2026-03-02T10:00:00Z";
  assert.ok(answersAlone({ end_reason: "provider_limit", ended_at }), "it did not say when");
  assert.ok(answersAlone({ end_reason: "provider_limit", ended_at, resets_at: "2026-03-02T15:00:00Z" }));
  assert.ok(!answersAlone({ end_reason: "provider_limit", ended_at, resets_at: "2026-03-05T10:00:00Z" }));
  assert.ok(!answersAlone({ end_reason: "failed", ended_at }));
});

test("an answer is words or a file from the owner or an agent; the owner's own channel chat asks for none", () => {
  const by = (author: object, ...parts: object[]) => answersThem({ author, parts } as never);
  const words = { type: "text", text: "At ten." };
  assert.equal(by({ kind: "user", direct: true }, words), true);
  assert.equal(by({ kind: "user" }, words), false, "words for the agent, not for them");
  assert.equal(by({ kind: "agent", id: "a" }, words), true);
  assert.equal(by({ kind: "agent", id: "a" }, { type: "file", media_id: "m" }), true);
  assert.equal(by({ kind: "agent", id: "a" }, { type: "notice", code: "run.failed" }), false);
  assert.equal(by({ kind: "person", id: "p" }, words), false);
  assert.equal(withOthers({ channel: { person_id: "p1" } }), true);
  assert.equal(withOthers({ channel: {} }), true, "a room");
  assert.equal(withOthers({ channel: { person_id: "owner" } }), false);
  assert.equal(withOthers({}), false);
});
