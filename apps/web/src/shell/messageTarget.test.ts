import assert from "node:assert/strict";
import { after, test } from "node:test";

const descriptors = ["window", "history"].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
);
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { location: { hash: "" } }),
});
Object.defineProperty(globalThis, "history", {
  configurable: true,
  value: { replaceState() {} },
});
const { go, nav } = await import("./nav.ts");
after(() => {
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test("only an explicit message destination requests history, not a global focus", () => {
  go.thread("thr_one");
  go.focus("msg:msg_source");
  assert.equal(nav.get().messageTarget, undefined);
  go.message("thr_one", "msg_source");
  assert.deepEqual(nav.get().messageTarget, { thread: "thr_one", message: "msg_source" });
  go.focus("msg:msg_quote");
  assert.equal(nav.get().messageTarget, undefined);
  assert.equal(nav.get().focus, "msg:msg_quote");
});

test("leaving the destination cancels the pending jump and its focus", () => {
  go.message("thr_one", "msg_source");
  go.thread("thr_other");
  assert.equal(nav.get().messageTarget, undefined);
  assert.equal(nav.get().focus, undefined);
  go.thread("thr_one");
  assert.equal(nav.get().messageTarget, undefined, "returning does not resume a stale jump");
  go.message("thr_one", "msg_source");
  go.project("project_one", "overview");
  assert.equal(nav.get().messageTarget, undefined, "a different screen cancels even with the same thread id");
});

test("an engine jump is scoped to its destination and consuming focus clears it", () => {
  go.message("thr_engine", "msg_source", "acp:example");
  assert.equal(nav.get().view, "engine");
  assert.deepEqual(nav.get().messageTarget, { thread: "thr_engine", message: "msg_source" });
  nav.set({ focus: undefined });
  assert.equal(nav.get().messageTarget, undefined);
});

test("back to the contacts leaves the chat; opening the same channel again keeps the one that was open", () => {
  go.channel("telegram", "thr_nora");
  go.channel("telegram");
  assert.equal(nav.get().channelThread, "thr_nora", "the channel reopens on its chat");
  go.channel("telegram", null);
  assert.equal(nav.get().view, "channel");
  assert.equal(nav.get().channelId, "telegram");
  assert.equal(nav.get().channelThread, undefined, "the contacts show, with no chat selected");
  go.channel("telegram", "thr_nora");
  go.channel("whatsapp");
  assert.equal(nav.get().channelThread, undefined, "another channel starts on its contacts");
});

test("a phone review opens only the exact request and leaving it clears the prior decision target", () => {
  const navigate = (hash: string) => {
    window.location.hash = hash;
    window.dispatchEvent(new Event("hashchange"));
  };
  const first = "a".repeat(64);
  const second = "b".repeat(64);
  navigate(`#phone-link=${first}`);
  assert.equal(nav.get().config, "devices");
  assert.equal(nav.get().focus, `phone-link:${first}`);
  navigate(`#phone-link=${second}`);
  assert.equal(nav.get().focus, `phone-link:${second}`);
  navigate("#phone-link=invalid");
  assert.equal(nav.get().focus, undefined);
  assert.equal(nav.get().config, null);
  navigate(`#phone-link=${first}&approve=true`);
  assert.equal(nav.get().focus, undefined);
  navigate(`#phone-link=${first}`);
  go.config("devices");
  assert.equal(nav.get().focus, undefined);
  go.config(null);
});
