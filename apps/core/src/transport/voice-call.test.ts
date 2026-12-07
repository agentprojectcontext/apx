import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { type Calls, createCalls } from "../engine/calls.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import type { VoiceEngine } from "../services/voice-engine.ts";
import { waitFor } from "../testkit/platform.ts";
import { attachVoiceCall } from "./voice-call.ts";

const quiet = { info() {}, warn() {}, error() {} };
const ORIGIN = "http://127.0.0.1:7440";

async function callWhileLoading(t: TestContext, setup: object, actual?: { calls: Calls; ticket: string }) {
  // A voice engine that loads, then answers when told to, keeping the audio it gets.
  const heard: string[] = [];
  let toEngine: WebSocket | undefined;
  const voice = new WebSocketServer({ port: 0 });
  voice.on("connection", (ws) => {
    toEngine = ws;
    ws.send(JSON.stringify({ type: "preparing", progress: 0, left_s: 3 }));
    ws.on("message", (d, binary) => {
      if (binary) heard.push(String(d));
    });
  });
  await new Promise((r) => voice.once("listening", r));
  const voiceUrl = `ws://127.0.0.1:${(voice.address() as AddressInfo).port}`;

  const engine = {
    loading: () => false,
    expectedWait: () => undefined,
    whenInstalled: async () => {},
    open: async (_q: unknown, onMessage: (data: WebSocket.RawData, binary: boolean) => void) => {
      const ws = new WebSocket(voiceUrl);
      ws.on("message", onMessage);
      await new Promise((r) => ws.once("open", r));
      return ws;
    },
  } as unknown as VoiceEngine;
  const events: unknown[] = [];
  const calls = {
    redeem: () => ({ thread: "th_1", setup }),
    end() {},
    attach() {},
    hear(_thread: string, event: unknown) {
      events.push(event);
    },
  } as unknown as Calls;

  const server = http.createServer();
  const relay = attachVoiceCall(server, {
    calls: actual?.calls ?? calls,
    engine,
    gate: { allowedOrigins: new Set([ORIGIN]), token: undefined },
    log: quiet as never,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    relay.close();
    server.close();
    voice.close();
  });

  const frames: { type: string }[] = [];
  const panel = new WebSocket(
    `ws://127.0.0.1:${(server.address() as AddressInfo).port}/voice-call?ticket=${actual?.ticket ?? "x"}`,
    {
      origin: ORIGIN,
    },
  );
  t.after(() => panel.close());
  panel.on("message", (d, binary) => {
    if (!binary) frames.push(JSON.parse(String(d)));
  });
  await waitFor(() => frames.some((f) => f.type === "preparing"), "the call to say it is loading");
  await waitFor(() => toEngine, "the call to reach the voice");

  panel.send(Buffer.from("while it loads"));
  await waitFor(() => panel.bufferedAmount === 0, "the early words to leave the panel");
  toEngine?.send(JSON.stringify({ type: "ready" }));
  await waitFor(() => frames.some((f) => f.type === "ready"), "the call to be answered");
  panel.send(Buffer.from("after the greeting"));
  return { heard, frames, events, panel, toEngine };
}

test("only the private engine can report valid speech activity, never exposed as a panel frame", async (t) => {
  const { events, frames, panel, toEngine } = await callWhileLoading(t, {});
  panel.send(JSON.stringify({ type: "hearing", active: true }));
  panel.send(JSON.stringify({ type: "state", state: "speaking" }));
  toEngine?.send(JSON.stringify({ type: "hearing", active: "yes" }));
  toEngine?.send(JSON.stringify({ type: "hearing", active: true }));
  toEngine?.send(JSON.stringify({ type: "hearing", active: false }));
  toEngine?.send(JSON.stringify({ type: "state", state: "listening" }));
  await waitFor(() => frames.some((f) => f.type === "state"), "engine frames to cross the socket");
  assert.deepEqual(events, [
    { type: "ready" },
    { type: "hearing", active: true },
    { type: "hearing", active: false },
    { type: "state", state: "listening" },
  ]);
  assert.ok(frames.every((f) => f.type !== "hearing"));
});

test("speech preparation reaches both the quick-call clock and the visible call state", async (t) => {
  const { toEngine, frames, events } = await callWhileLoading(t, {});
  toEngine?.send(JSON.stringify({ type: "state", state: "speaking" }));
  await waitFor(() => frames.some((frame) => frame.type === "state"), "the speaking phase");
  assert.deepEqual(
    frames.filter((frame) => frame.type === "state"),
    [{ type: "state", state: "speaking" }],
  );
  assert.deepEqual(events, [{ type: "ready" }, { type: "state", state: "speaking" }]);
});

test("partial words cross the socket while transcribing but hanging up discards even a queued final", async (t) => {
  const llm = scriptedLlm(() => say("Done."));
  const env = await startCore({ llm });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const calls = createCalls({
    store: env.core.store,
    bus: env.core.bus,
    admit: env.core.engine.admit,
    respond: env.core.engine.respond,
    log: quiet,
    llm,
    models: () => ["fake/fake-1"],
  });
  const ticket = calls.start({ voice: "female", locale: "en-US", mode: "quick" });
  const { panel, toEngine, frames } = await callWhileLoading(t, {}, { calls, ticket: ticket.ticket });
  toEngine?.send(JSON.stringify({ type: "partial", text: "Check my" }));
  toEngine?.send(JSON.stringify({ type: "state", state: "transcribing" }));
  await waitFor(() => frames.some((frame) => frame.type === "state"), "the transcription phase");
  assert.deepEqual(
    frames.filter((frame) => ["partial", "state"].includes(frame.type)),
    [
      { type: "partial", text: "Check my" },
      { type: "state", state: "transcribing" },
    ],
  );
  assert.equal(env.core.store.threads.get(ticket.thread_id), undefined);
  panel.send(JSON.stringify({ type: "hangup" }));
  await waitFor(() => panel.readyState === WebSocket.CLOSED, "the canceled call to close");
  calls.hear(ticket.thread_id, { type: "heard", text: "Check my tasks" });
  assert.equal(calls.status().live, undefined);
  assert.equal(env.core.store.threads.get(ticket.thread_id), undefined);
  assert.deepEqual(env.core.store.messages.list(ticket.thread_id), []);
});

test("a model's empty reply reaches the private voice as a failure over the live socket", async (t) => {
  const llm = scriptedLlm(() => ({ ...say(""), finish: "length" }));
  const env = await startCore({ llm });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const calls = createCalls({
    store: env.core.store,
    bus: env.core.bus,
    admit: env.core.engine.admit,
    respond: env.core.engine.respond,
    log: quiet,
    llm,
    models: () => ["fake/fake-1"],
  });
  const ticket = calls.start({ voice: "female", locale: "es" });
  const { toEngine, frames } = await callWhileLoading(t, {}, { calls, ticket: ticket.ticket });
  assert.ok(toEngine);
  const response: object[] = [];
  toEngine.on("message", (data, binary) => {
    if (!binary) response.push(JSON.parse(String(data)));
  });
  toEngine.send(JSON.stringify({ type: "heard", text: "Hola" }));
  toEngine.send(JSON.stringify({ type: "think", id: 1, messages: [{ role: "user", content: "Hola" }] }));
  await waitFor(() => response.length > 0, "the empty model reply to terminate on the private link");
  assert.deepEqual(response, [{ type: "thought_end", id: 1, error: "the model did not answer" }]);
  assert.equal(llm.calls.length, 1);
  assert.ok(
    frames.every((f) => f.type !== "thought_end"),
    "the private model failure is not a panel frame",
  );
});

test("spoken question routing stays on the private voice link", async (t) => {
  const { events, frames, panel, toEngine } = await callWhileLoading(t, {});
  const read = { type: "question_read", n: 1, input: "input-1" };
  const answer = { type: "answer", n: 1, input: "input-1", heard: "Prewash first." };
  panel.send(JSON.stringify(read));
  panel.send(JSON.stringify(answer));
  toEngine?.send(JSON.stringify(read));
  toEngine?.send(JSON.stringify(answer));
  toEngine?.send(JSON.stringify({ type: "state", state: "listening" }));
  await waitFor(() => frames.some((f) => f.type === "state"), "private frames to cross the socket");
  assert.deepEqual(events, [{ type: "ready" }, read, answer, { type: "state", state: "listening" }]);
  assert.ok(frames.every((f) => f.type !== "question_read" && f.type !== "answer"));
});

test("what the owner says while the call loads is never heard: the call begins with its greeting", async (t) => {
  const { heard } = await callWhileLoading(t, {});
  await waitFor(() => heard.length > 0, "the voice to hear the owner");
  assert.deepEqual(heard, ["after the greeting"]);
});

test("a device that played the greeting itself is heard from the start, once the voice is up", async (t) => {
  const { heard } = await callWhileLoading(t, { greeted: "1" });
  await waitFor(() => heard.length > 1, "the voice to hear the owner");
  assert.deepEqual(heard, ["while it loads", "after the greeting"]);
});
