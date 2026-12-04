import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Completion } from "../providers/types.ts";
import { waitFor } from "../testkit/platform.ts";
import { createCalls, type ToEngine } from "./calls.ts";
import { type Script, say, scriptedLlm, startCore } from "./testkit.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("Ready.")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

function open(script: Script) {
  const llm = scriptedLlm(script);
  const calls = createCalls({
    store: env.core.store,
    bus: env.core.bus,
    admit: env.core.engine.admit,
    respond: () => {},
    log: { info() {}, warn() {}, error() {} },
    llm,
    models: () => ["fake/voice-1"],
  });
  const { thread_id, ticket } = calls.start({ voice: "female", locale: "es" });
  calls.redeem(ticket);
  const frames: ToEngine[] = [];
  calls.attach(
    thread_id,
    (f) => frames.push(f),
    () => {},
  );
  calls.hear(thread_id, { type: "think", id: 1, messages: [{ role: "user", content: "Hola" }] });
  return { frames, llm, close: () => calls.end(thread_id) };
}

for (const [content, finish] of [
  ["", "stop"],
  ["", "length"],
  ["  \n", "stop"],
] as const) {
  test(`a ${finish} completion with ${JSON.stringify(content)} is a failure, not a silent successful reply`, async () => {
    const call = open(() => ({ ...say(content), finish }));
    try {
      await waitFor(async () => call.frames.some((f) => f.type === "thought_end"), "the empty reply terminates");
      assert.deepEqual(call.frames.at(-1), { type: "thought_end", id: 1, error: "the model did not answer" });
      assert.equal(call.llm.calls.length, 1, "an empty reply does not restart the model");
    } finally {
      call.close();
    }
  });
}

for (const content of ["Hola, ¿cómo estás?", "[[skip]]"]) {
  test(`a deliberate reply ${content} still succeeds once`, async () => {
    const call = open(() => say(content));
    try {
      await waitFor(async () => call.frames.some((f) => f.type === "thought_end"), "the reply terminates");
      assert.deepEqual(call.frames, [
        { type: "thought", id: 1, text: content },
        { type: "thought_end", id: 1 },
      ]);
      assert.equal(call.llm.calls.length, 1);
    } finally {
      call.close();
    }
  });
}

test("a model stream that fails after partial text terminates with a clear failure and no retry", async () => {
  const call = open((req) => {
    req.onText?.("Hola. ");
    throw new Error("stream disconnected");
  });
  try {
    await waitFor(async () => call.frames.some((f) => f.type === "thought_end"), "the failed stream terminates");
    assert.deepEqual(call.frames, [
      { type: "thought", id: 1, text: "Hola. " },
      { type: "thought_end", id: 1, error: "the model did not answer" },
    ]);
    assert.equal(call.llm.calls.length, 1);
  } finally {
    call.close();
  }
});

test("ending the call cancels its model and does not send a late terminal event", async () => {
  let reject!: (error: unknown) => void;
  const call = open(
    (req) =>
      new Promise<Completion>((_resolve, no) => {
        reject = no;
        req.signal.addEventListener("abort", () => no(req.signal.reason), { once: true });
      }),
  );
  call.close();
  await waitFor(async () => call.llm.calls[0]?.signal.aborted === true, "the model is cancelled");
  reject(new Error("late completion"));
  assert.deepEqual(call.frames, []);
});
