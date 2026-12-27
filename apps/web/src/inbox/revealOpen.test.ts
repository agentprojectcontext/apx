import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { Thread } from "@apx/protocol";

Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    location: { origin: "http://panel.example.test", hash: "", search: "", pathname: "/" },
    addEventListener: () => undefined,
  },
});
Object.defineProperty(globalThis, "history", { configurable: true, value: { replaceState: () => undefined } });
const { data } = await import("../data/state.ts");
const { prefs } = await import("../data/prefs.ts");
const { go, nav } = await import("../shell/nav.ts");
await import("./revealOpen.ts");

const thread = (id: string, extra: Partial<Thread> = {}) => ({ id, kind: "loose", agent_ids: [], ...extra }) as Thread;
const load = (...list: Thread[]) =>
  data.set((s) => ({ threads: { ...s.threads, ...Object.fromEntries(list.map((t) => [t.id, t])) } }));
const run = thread("run", { kind: "routine", routine_id: "daily" });

beforeEach(() => {
  nav.set({ threadId: undefined, routineId: undefined, inboxTaskId: undefined });
  data.set({ threads: {} });
  prefs.set({ inboxTab: "routines" });
});

test("a chat opened from anywhere turns the Inbox to its tab, once it is loaded", () => {
  nav.set({ threadId: "chat" });
  assert.equal(prefs.get().inboxTab, "routines", "not loaded yet");
  load(thread("chat"));
  assert.equal(prefs.get().inboxTab, "chats");
});

test("a task's chat turns the Inbox to its task's list and is settled: what it becomes later turns nothing", () => {
  load(run, thread("work", { task_id: "task_1" }));
  nav.set({ threadId: "work" });
  assert.equal(prefs.get().inboxTab, "tasks");
  load(thread("work"));
  assert.equal(prefs.get().inboxTab, "tasks", "no longer waiting for that chat's tab");
  prefs.set({ inboxTab: "chats" });
  nav.set({ threadId: "run" });
  assert.equal(prefs.get().inboxTab, "routines", "the next chat still turns it");
});

test("a task's chat that loads late turns it too", () => {
  nav.set({ threadId: "work" });
  assert.equal(prefs.get().inboxTab, "routines", "not loaded yet");
  load(thread("work", { task_id: "task_1" }));
  assert.equal(prefs.get().inboxTab, "tasks");
});

test("a task opened in the Inbox turns it to Tasks, and gives its place to the next chat", () => {
  load(thread("chat"));
  go.inboxTask("task_1");
  assert.equal(prefs.get().inboxTab, "tasks");
  assert.equal(nav.get().inboxTaskId, "task_1");
  nav.set({ view: "tasks" });
  assert.equal(nav.get().inboxTaskId, "task_1", "still there on the way back");
  go.thread("chat");
  assert.equal(prefs.get().inboxTab, "chats");
  assert.equal(nav.get().inboxTaskId, undefined);
});
