import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { manualTimers } from "../testkit/platform.ts";
import { createCalls } from "./calls.ts";
import { QUICK_IDLE_MS } from "./quick-request.ts";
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
const coordinator = (timers = manualTimers()) =>
  createCalls({
    store: env.core.store,
    bus: env.core.bus,
    admit: env.core.engine.admit,
    respond: env.core.engine.respond,
    log: { info() {}, warn() {}, error() {} },
    llm,
    models: () => ["fake/fake-1"],
    now: () => 0,
    timers,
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
  const retry = calls.start({ voice: "female", locale: "en-US", mode: "call", thread: call.thread });
  assert.equal(
    store.threads.get(call.thread)?.call?.mode,
    "quick",
    "even an unredeemed manual retry keeps the original group",
  );
  const resumed = calls.redeem(retry.ticket);
  assert.equal(resumed.setup.mode, "call", "the active session is still a manual call");
  calls.end(resumed.thread);
  assert.equal(store.threads.get(call.thread)?.call?.mode, "quick");
  assert.deepEqual(store.messages.list(call.thread), saved);
  assert.ok(store.threads.get(call.thread));
});

test("closing words, unaccepted acknowledgements and late words during closing never commit a wake", () => {
  for (const closing of ["cortá", "chau", "that's all"]) {
    const calls = coordinator();
    const call = calls.redeem(calls.start({ voice: "female", locale: "es-AR", mode: "quick" }).ticket);
    calls.attach(
      call.thread,
      () => {},
      () => {},
    );
    calls.hear(call.thread, { type: "ready" });
    calls.hear(call.thread, { type: "heard", text: closing });
    assert.equal(env.core.store.threads.get(call.thread), undefined, closing);
    calls.hear(call.thread, { type: "heard", text: "late words during the closing line" });
    assert.equal(env.core.store.threads.get(call.thread), undefined);
    assert.deepEqual(env.core.store.messages.list(call.thread), []);
    calls.end(call.thread);
  }
  const calls = coordinator();
  const call = calls.redeem(calls.start({ voice: "female", locale: "es-AR", mode: "quick" }).ticket);
  calls.hear(call.thread, { type: "heard", text: "ok", accepted: false });
  assert.equal(env.core.store.threads.get(call.thread), undefined);
  calls.hear(call.thread, { type: "heard", text: "Please check my tasks" });
  assert.equal(env.core.store.threads.get(call.thread)?.kind, "call");
  calls.end(call.thread);
});

test("an idle wake ignores a final transcription during its closing grace", () => {
  const timers = manualTimers();
  const calls = coordinator(timers);
  const call = calls.redeem(calls.start({ voice: "female", locale: "en-US", mode: "quick" }).ticket);
  const sent: unknown[] = [];
  calls.attach(
    call.thread,
    (frame) => sent.push(frame),
    () => {},
  );
  calls.hear(call.thread, { type: "ready" });
  timers.tick(QUICK_IDLE_MS);
  assert.ok(sent.some((frame) => (frame as { type: string }).type === "end"));
  assert.equal(calls.status().live, call.thread, "the closing grace is still active");
  calls.hear(call.thread, { type: "partial", text: "late provisional words" });
  calls.hear(call.thread, { type: "heard", text: "late final words" });
  const beforeTyped = [...sent];
  assert.equal(calls.typed(call.thread, "late typed words"), false, "closing cannot accept a written request either");
  assert.deepEqual(sent, beforeTyped, "nothing is sent to the closing speech socket");
  assert.equal(env.core.store.threads.get(call.thread), undefined);
  assert.deepEqual(env.core.store.messages.list(call.thread), []);
  calls.end(call.thread);
});

test("speech preparation and gaps between sentences are not idle time", () => {
  const timers = manualTimers();
  const calls = coordinator(timers);
  const call = calls.redeem(calls.start({ voice: "female", locale: "en-US", mode: "quick" }).ticket);
  const sent: unknown[] = [];
  calls.attach(
    call.thread,
    (frame) => sent.push(frame),
    () => {},
  );
  calls.hear(call.thread, { type: "ready" });
  calls.hear(call.thread, { type: "heard", text: "Please check my tasks" });
  calls.hear(call.thread, { type: "state", state: "speaking" });
  timers.tick(QUICK_IDLE_MS * 2);
  assert.equal(calls.status().live, call.thread);
  assert.deepEqual(sent, [], "synthesis before the first audio must not end the call");
  calls.hear(call.thread, { type: "saying", text: "The first sentence." });
  calls.hear(call.thread, { type: "said", text: "The first sentence." });
  timers.tick(QUICK_IDLE_MS * 2);
  assert.deepEqual(sent, [], "the next sentence is still being prepared");
  calls.hear(call.thread, { type: "said", text: "The last sentence." });
  calls.hear(call.thread, { type: "turn_end" });
  timers.tick(QUICK_IDLE_MS - 1);
  assert.deepEqual(sent, []);
  timers.tick(1);
  assert.ok(sent.some((frame) => (frame as { type: string }).type === "end"));
  calls.end(call.thread);
});

test("an interrupted greeting followed by a discarded acknowledgement still closes on idle", () => {
  const timers = manualTimers();
  const calls = coordinator(timers);
  const call = calls.redeem(calls.start({ voice: "female", locale: "en-US", mode: "quick" }).ticket);
  const sent: unknown[] = [];
  calls.attach(
    call.thread,
    (frame) => sent.push(frame),
    () => {},
  );
  calls.hear(call.thread, { type: "ready" });
  calls.hear(call.thread, { type: "state", state: "speaking" });
  timers.tick(QUICK_IDLE_MS * 2);
  assert.deepEqual(sent, [], "the greeting is still playing");
  calls.hear(call.thread, { type: "state", state: "transcribing" });
  calls.hear(call.thread, { type: "turn_end" });
  calls.hear(call.thread, { type: "heard", text: "ok", accepted: false });
  calls.hear(call.thread, { type: "state", state: "listening" });
  timers.tick(QUICK_IDLE_MS - 1);
  assert.deepEqual(sent, []);
  timers.tick(1);
  assert.ok(sent.some((frame) => (frame as { type: string }).type === "end"));
  assert.equal(env.core.store.threads.get(call.thread), undefined);
  assert.deepEqual(env.core.store.messages.list(call.thread), []);
  calls.end(call.thread);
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
