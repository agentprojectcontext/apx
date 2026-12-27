import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task, Thread } from "@apx/protocol";
import { newChatId } from "../data/newChat.ts";
import { chatOfStage, messageOfStage, talkHint, talkOf, taskChats } from "./talkOf.ts";

const task = (more: Partial<Task> = {}): Task =>
  ({ id: "t1", state: "open", status: "doing", view: "working", assignee: "vera", chats: 1, ...more }) as Task;
const chat = (id: string, hour: number, more: Partial<Thread> = {}): Thread =>
  ({ id, created_at: at(hour), updated_at: at(hour), ...more }) as Thread;
const at = (hour: number) => `2026-10-05T${String(hour).padStart(2, "0")}:00:00Z`;

test("a task is written in its worker's chat, made with the first words when it has none", () => {
  const work = chat("work", 9);
  assert.deepEqual(talkOf(task(), { work, boss: "roby" }), { id: "work", own: true });
  assert.deepEqual(talkOf(task(), { boss: "roby" }), { id: newChatId({ agent: "vera", task: "t1" }), own: true });
  // The super-agent as its worker is no different: never a second chat about it.
  assert.deepEqual(talkOf(task({ assignee: "roby" }), { work, about: chat("about", 8), boss: "roby" }), {
    id: "work",
    own: true,
  });
});

test("until somebody takes it, it is talked about with the super-agent", () => {
  const boss = "roby";
  assert.deepEqual(talkOf(task({ proposed: true }), { boss }), {
    id: newChatId({ agent: boss, task: "t1" }),
    own: false,
  });
  assert.deepEqual(talkOf(task({ proposed: true }), { about: chat("about", 8), boss }), { id: "about", own: false });
  assert.equal(talkOf(task({ assignee: undefined }), { boss })?.own, false);
  assert.equal(talkOf(task({ assignee: undefined }), {}), undefined);
});

test("an outside engine's session, or one that hangs from another, is not where the owner writes", () => {
  for (const work of [chat("engine", 9, { engine: "claude" }), chat("kid", 9, { parent_id: "x" })])
    assert.equal(talkOf(task(), { work })?.id, newChatId({ agent: "vera", task: "t1" }));
});

test("the box says what the words will do before they are written", () => {
  for (const [more, own, key] of [
    [{}, true, "taskPanel.write"],
    [{ view: "waiting", awaits_owner: true }, true, "taskPanel.write.answer"],
    [{ view: "paused", paused_at: at(8) }, true, "taskPanel.write.resume"],
    [{ view: "queued", status: "todo", chats: 0 }, true, "taskPanel.write.begin"],
    [{ view: "waiting", status: "review" }, true, "taskPanel.write.rework"],
    [{ state: "done", view: "closed" }, true, "taskPanel.write.ask"],
    [{ proposed: true, view: "waiting" }, false, "taskPanel.write.proposal"],
    [{ view: "waiting" }, false, "taskPanel.write.about"],
  ] as const)
    assert.equal(talkHint(task(more as Partial<Task>), own), key, JSON.stringify(more));
});

test("its chats: the one that goes on first, then the others by the latest, and the one about it only if used", () => {
  const primary_session = chat("now", 9);
  const sessions = [primary_session, chat("old", 7), chat("later", 8), chat("kid", 10, { parent_id: "now" })];
  const ids = (talk?: Thread) => taskChats({ primary_session, sessions, talk }).map((c) => c.id);
  assert.deepEqual(ids(), ["now", "later", "old"]);
  assert.deepEqual(ids(chat("about", 6)), ["now", "later", "old"]);
  assert.deepEqual(ids(chat("about", 6, { preview: "Dale" })), ["now", "later", "old", "about"]);
});

test("a finished stage is seen in the chat it was done in, where it ended", () => {
  const chats = [chat("second", 12), chat("first", 8), chat("engine", 9, { engine: "claude" })];
  assert.equal(chatOfStage({ done_at: at(10) }, chats)?.id, "first");
  assert.equal(chatOfStage({ done_at: at(13) }, chats)?.id, "second");
  assert.equal(chatOfStage({ done_at: at(10) }, [chats[2] as Thread]), undefined);
  const messages = [9, 10, 11].map((h) => ({ id: `m${h}`, created_at: at(h) }));
  assert.equal(messageOfStage({ done_at: "2026-10-05T10:30:00Z" }, messages), "m10");
  assert.equal(messageOfStage({ done_at: at(8) }, messages), "m9");
});
