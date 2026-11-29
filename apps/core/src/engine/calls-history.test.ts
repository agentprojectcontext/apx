import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { manualTimers } from "../testkit/platform.ts";
import { createCalls } from "./calls.ts";
import { say, scriptedLlm, startCore } from "./testkit.ts";

const llm = scriptedLlm(() => say("Done."));
let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});
const coordinator = () =>
  createCalls({
    store: env.core.store,
    bus: env.core.bus,
    admit: env.core.engine.admit,
    log: { info() {}, warn() {}, error() {} },
    llm,
    models: () => ["fake/fake-1"],
    now: () => 0,
    timers: manualTimers(),
  });

test("canceling an accidental wake before or after its greeting keeps no thread or messages, including late events", () => {
  const calls = coordinator();
  const { store } = env.core;
  for (const greeted of [false, true, false]) {
    const prepared = calls.start({ voice: "female", locale: "en-US", mode: "quick", greeted });
    assert.equal(store.threads.get(prepared.thread_id), undefined, "ticket creation is not history");
    const call = calls.redeem(prepared.ticket);
    calls.hear(call.thread, { type: "ready" });
    calls.hear(call.thread, { type: "saying", text: call.setup.greeting });
    calls.hear(call.thread, { type: "said", text: call.setup.greeting });
    calls.hear(call.thread, { type: "turn_end" });
    calls.hear(call.thread, { type: "partial", text: "unfinished words" });
    assert.equal(store.threads.get(call.thread), undefined, "greeting and provisional words stay out of history");
    assert.deepEqual(store.messages.list(call.thread), []);
    calls.end(call.thread);
    calls.end(call.thread);
    calls.hear(call.thread, { type: "heard", text: "late transcription" });
    calls.hear(call.thread, { type: "said", text: "late greeting" });
    assert.equal(store.threads.get(call.thread), undefined);
    assert.deepEqual(store.messages.list(call.thread), []);
  }
});

test("a finalized voice request commits once; cancellation preserves a real turn and reopening preserves history", () => {
  const calls = coordinator();
  const { store } = env.core;
  const prepared = calls.start({ voice: "female", locale: "en-US", mode: "quick", device: "test-phone" });
  const call = calls.redeem(prepared.ticket);
  calls.hear(call.thread, { type: "partial", text: "Please" });
  calls.hear(call.thread, { type: "heard", text: "Please check my tasks" });
  assert.equal(store.threads.get(call.thread)?.kind, "call");
  assert.deepEqual(store.threads.get(call.thread)?.call, { mode: "quick", device: "test-phone" });
  calls.hear(call.thread, { type: "saying", text: "Let me check." });
  calls.hear(call.thread, { type: "said", text: "Let me check." });
  calls.hear(call.thread, { type: "turn_end" });
  calls.hear(call.thread, { type: "partial", text: "And tomorrow" });
  assert.match(
    JSON.stringify(store.messages.list(call.thread)),
    /And tomorrow/,
    "ongoing transcription stays visible after the first real turn",
  );
  calls.hear(call.thread, { type: "heard", text: "And tomorrow too" });
  calls.end(call.thread);
  assert.equal(store.messages.list(call.thread).filter((m) => m.author.kind === "user").length, 2);
  const saved = store.messages.list(call.thread);
  const resumed = calls.redeem(
    calls.start({ voice: "female", locale: "en-US", mode: "quick", thread: call.thread }).ticket,
  );
  calls.end(resumed.thread);
  assert.deepEqual(store.messages.list(call.thread), saved);
  assert.ok(store.threads.get(call.thread));
});

test("an unredeemed wake and an empty final transcription do not create history", () => {
  const calls = coordinator();
  const abandoned = calls.start({ voice: "male", locale: "es-AR", mode: "quick" });
  const call = calls.redeem(calls.start({ voice: "male", locale: "es-AR", mode: "quick" }).ticket);
  calls.hear(call.thread, { type: "heard", text: "   " });
  calls.end(call.thread);
  assert.equal(env.core.store.threads.get(abandoned.thread_id), undefined);
  assert.equal(env.core.store.threads.get(call.thread), undefined);
});
