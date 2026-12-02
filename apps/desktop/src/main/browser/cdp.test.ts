import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { WebContents } from "electron";
import { CdpTab } from "./cdp.ts";

function fixture(send: (method: string, params?: object) => Promise<unknown>) {
  const calls: Array<{ method: string; params?: object }> = [];
  const wc = Object.assign(new EventEmitter(), {
    capturePage() {
      assert.fail("native capture must never run, even on CDP failure");
    },
    debugger: Object.assign(new EventEmitter(), {
      attach() {},
      sendCommand(method: string, params?: object) {
        calls.push({ method, params });
        return send(method, params);
      },
    }),
  });
  return { tab: new CdpTab(wc as unknown as WebContents), wc, calls };
}

test("viewport preview uses an unclipped CDP still and can reattach after detach", async () => {
  const { tab, wc, calls } = fixture(async () => ({ data: "AAAA" }));
  assert.equal(await tab.still(), "AAAA");
  wc.debugger.emit("detach");
  assert.equal(await tab.still(), "AAAA");
  assert.deepEqual(
    calls.filter((c) => c.method === "Page.captureScreenshot"),
    [
      { method: "Page.captureScreenshot", params: { format: "jpeg", quality: 85 } },
      { method: "Page.captureScreenshot", params: { format: "jpeg", quality: 85 } },
    ],
  );
});

test("screenshot failure is recoverable without invoking native capture", async () => {
  const error = new Error("surface unavailable");
  let fail = true;
  const { tab } = fixture(async (method) => {
    if (method === "Page.captureScreenshot" && fail) throw error;
    return { data: "AAAA" };
  });
  await assert.rejects(tab.screenshot(), (e) => e === error);
  fail = false;
  assert.deepEqual(await tab.screenshot(), Buffer.from("AAAA", "base64"));
});

test("a timed-out capture keeps its slot until Chromium settles; later captures recover", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const capture = Promise.withResolvers<{ data: string }>();
  const started = Promise.withResolvers<void>();
  const { tab, calls } = fixture(async (method) => {
    if (method !== "Page.captureScreenshot") return {};
    started.resolve();
    return capture.promise;
  });
  const timedOut = assert.rejects(tab.still(), { code: "timeout" });
  await started.promise;
  t.mock.timers.tick(4_000);
  await timedOut;
  await assert.rejects(tab.still(), { code: "unavailable" });
  await assert.rejects(tab.screenshot(), { code: "unavailable" });
  assert.equal(calls.filter((c) => c.method === "Page.captureScreenshot").length, 1);
  capture.resolve({ data: "AAAA" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await tab.still(), "AAAA");
});

test("dialog-held previews refuse without asking Chromium to capture", async () => {
  const { tab, wc, calls } = fixture(async () => ({}));
  wc.debugger.emit("message", {}, "Page.javascriptDialogOpening", { type: "alert", message: "Example" });
  await assert.rejects(tab.still(), { code: "conflict" });
  assert.equal(calls.length, 0);
});
