import assert from "node:assert/strict";
import { after, type TestContext, test } from "node:test";

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { location: { origin: "http://panel.example.test" } }),
});
const { deleteThread, removeThread } = await import("./threadAdmin.ts");
after(() => {
  if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
  else Reflect.deleteProperty(globalThis, "window");
});

const refuse = (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      ok: false,
      error: { code: "conflict", message: "something is running in this chat: stop it first" },
    }),
  );
};
test("a delete refused because something runs comes back as busy, for the dialog to offer stopping it", async (t) => {
  refuse(t);
  assert.equal(await removeThread("thr_1", true), "busy");
});

test("without the dialog the same refusal is a failed delete", async (t) => {
  refuse(t);
  assert.equal(await removeThread("thr_1"), "failed");
  assert.equal(await deleteThread("thr_1"), false);
});
