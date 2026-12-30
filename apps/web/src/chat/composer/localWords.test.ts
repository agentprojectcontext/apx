import assert from "node:assert/strict";
import { test } from "node:test";
import { streamPreview } from "./localWords.ts";

function fixture() {
  const messages: unknown[] = [];
  const painted: string[] = [];
  const worker: Parameters<typeof streamPreview>[0] = {
    postMessage: (message: unknown) => messages.push(message),
    terminate() {},
    onmessage: null,
    onerror: null,
  };
  const clock = { setTimeout: () => 1, setInterval: () => 2, clearTimeout() {}, clearInterval() {} };
  const audio = new Blob(["speech"]);
  const preview = streamPreview(
    worker,
    clock,
    "/speech",
    "es",
    { since: () => audio },
    () => 2,
    (index, text) => painted.push(`${index}: ${text}`),
    () => painted.push("fallback"),
  );
  const reply = (data: unknown) => worker.onmessage?.call(worker as Worker, new MessageEvent("message", { data }));
  return { preview, messages, painted, reply, audio };
}

test("stop before the first preview still paints the last local words while the final is pending", () => {
  const { preview, messages, painted, reply, audio } = fixture();
  preview.flush();
  preview.flush();
  assert.deepEqual(messages.slice(1), [{ index: 2, audio, end: true }]);
  reply({ index: 2, text: "Hello", end: true });
  reply({ index: 2, text: "Late" });
  assert.deepEqual(painted, ["2: Hello"]);
});

test("unavailable speech pack falls back once, cancellation never restarts listening", () => {
  for (const cancel of [true, false]) {
    const { preview, painted, reply } = fixture();
    if (cancel) preview.stop();
    reply({ failed: true });
    reply({ failed: true });
    assert.deepEqual(painted, cancel ? [] : ["fallback"]);
  }
});
