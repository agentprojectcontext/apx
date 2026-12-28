import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thread } from "@apx/protocol";
import { newChatId } from "../data/newChat.ts";
import { inboxEntries } from "./groupThreads.ts";
import { listRoot, listTab, taskOfChat } from "./listTab.ts";

const thread = (id: string, extra: Partial<Thread> = {}): Thread =>
  ({
    id,
    kind: "loose",
    title: id,
    agent_ids: ["superagent"],
    state: "completed",
    preview: "",
    unread: 0,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
    ...extra,
  }) as Thread;

const byId = (...list: Thread[]): Record<string, Thread> => Object.fromEntries(list.map((t) => [t.id, t]));

const threads = byId(
  thread("chat"),
  thread("call", { kind: "call" }),
  thread("taskchat", { task_id: "t1" }),
  thread("about", { about_task: "t1" }),
  thread("home", { kind: "task" }),
  thread("session", { kind: "code", engine: "claude", parent_id: "home" }),
  thread("oldtask", { task_id: "t1", archived: true }),
  thread("kid", { kind: "a2a", parent_id: "chat" }),
  thread("runkid", { kind: "a2a", parent_id: "run" }),
  thread("asked", { kind: "a2a", parent_id: "taskchat" }),
  thread("askedagain", { kind: "a2a", parent_id: "asked" }),
  thread("run", { kind: "routine", routine_id: "r1" }),
  thread("old", { archived: true }),
  thread("wa", { channel: { id: "whatsapp", conversation: "c1" } }),
  thread("wakid", { kind: "a2a", parent_id: "wa" }),
  thread("oldwa", { archived: true, channel: { id: "whatsapp", conversation: "c2" } }),
  thread("oldkid", { kind: "a2a", parent_id: "old" }),
  thread("orphan", { kind: "a2a", parent_id: "gone", task_id: "t2" }),
  thread("loopa", { kind: "a2a", parent_id: "loopb" }),
  thread("loopb", { kind: "a2a", parent_id: "loopa" }),
);

test("a chat opens its own tab: chats and calls in Chats, a routine run in Routines", () => {
  assert.equal(listTab(threads, "chat"), "chats");
  assert.equal(listTab(threads, "call"), "chats");
  assert.equal(listTab(threads, "run"), "routines");
});

test("a channel's chat, archived or not, and what it delegated are in Channels", () => {
  for (const id of ["wa", "wakid", "oldwa"]) assert.equal(listTab(threads, id), "channels", id);
});

test("a task's chat, and what it delegated however deep, is where the task is: in Tasks", () => {
  assert.equal(listRoot(threads, "askedagain")?.id, "taskchat");
  for (const id of ["taskchat", "asked", "askedagain", "oldtask", "about"]) {
    assert.equal(listTab(threads, id), "tasks", id);
    assert.equal(taskOfChat(threads, id), "t1", id);
  }
  // A project's home that keeps outside sessions is no task's: no row of any tab.
  for (const id of ["home", "session"]) assert.equal(listTab(threads, id), null, id);
});

test("the chat a task gets with the first words is its task's already", () => {
  const id = newChatId({ agent: "vera", task: "t9" });
  assert.equal(taskOfChat({}, id), "t9");
  assert.equal(listTab({}, id), "tasks");
  assert.equal(taskOfChat(threads, "chat"), undefined);
});

test("a delegated chat opens the tab of the chat it hangs under", () => {
  assert.equal(listTab(threads, "kid"), "chats");
  assert.equal(listTab(threads, "runkid"), "routines");
});

test("an archived chat, and what it delegated, are under Chats", () => {
  assert.equal(listTab(threads, "old"), "chats");
  assert.equal(listTab(threads, "oldkid"), "chats");
});

test("a delegated chat whose caller is not loaded stands on its own", () => {
  assert.equal(listRoot(threads, "orphan")?.id, "orphan");
  assert.equal(listTab(threads, "orphan"), "tasks", "its own task says where it belongs");
  assert.equal(listTab(byId(thread("alone", { kind: "a2a", parent_id: "gone" })), "alone"), "chats");
});

test("a teammate asked on a task hangs under the task's own chat, not loaded, and is in no tab", () => {
  const asked = byId(thread("bruno", { kind: "a2a", parent_id: "taskhome" }));
  assert.equal(listTab(asked, "bruno"), "chats");
  assert.equal(listTab(asked, "bruno", new Set(["taskhome"])), null);
  const loaded = byId(thread("taskhome"), thread("bruno", { kind: "a2a", parent_id: "taskhome" }));
  assert.equal(listTab(loaded, "bruno", new Set(["taskhome"])), null);
});

test("a chat not loaded yet has no tab, and a loop of callers cannot trap it", () => {
  assert.equal(listTab(threads, "missing"), undefined);
  assert.equal(listTab(threads, undefined), undefined);
  assert.equal(listTab(threads, "loopa"), "chats");
});

test("the tab agrees with what the Inbox lists: every row in its tab, and a task's chat in no row", () => {
  const listed = new Map<string, "chats" | "channels" | "routines">();
  for (const e of inboxEntries(threads, { routines: true }))
    for (const t of e.kind === "thread" ? [e.thread] : e.threads)
      listed.set(t.id, e.kind === "routine" ? "routines" : t.channel ? "channels" : "chats");
  for (const [id, tab] of listed) assert.equal(listTab(threads, id), tab, id);
  for (const id of Object.keys(threads))
    if ([null, "tasks"].includes(listTab(threads, id) as null)) assert.equal(listed.has(id), false, id);
});
