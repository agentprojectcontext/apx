// A task open in the Inbox, in the chat's place: how it gives way to what opens next, and Back.
import assert from "node:assert/strict";
import { after, test } from "node:test";

const descriptors = ["window", "history"].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
const location = { hash: "" };
const page = Object.assign(new EventTarget(), { location });
Object.defineProperty(globalThis, "window", { configurable: true, value: page });
Object.defineProperty(globalThis, "history", { configurable: true, value: { replaceState() {} } });
const { go, nav } = await import("./nav.ts");
after(() => {
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("Back from a chat opened out of a task returns to the task at once", () => {
  go.inboxTask("task_one");
  go.inboxThread("thr_mine");
  assert.equal(nav.get().inboxTaskId, undefined);
  go.back();
  assert.equal(nav.get().inboxTaskId, "task_one");
  assert.equal(nav.get().threadId, undefined);
});

test("a link to a task opens it over a contact who has no chat yet", () => {
  go.thread("thr_one");
  nav.set({ view: "inbox", contactId: "con_one", threadId: undefined, routineId: undefined });
  location.hash = "#inbox_task=task_two";
  page.dispatchEvent(new Event("hashchange"));
  assert.equal(nav.get().inboxTaskId, "task_two");
  assert.equal(nav.get().contactId, undefined);
});
