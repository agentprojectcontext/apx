import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { waitFor } from "../testkit/platform.ts";
import { defineTool } from "../tools/types.ts";
import { createCalls, type ToEngine } from "./calls.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const quiet = { info() {}, warn() {}, error() {} };

test("a voice question uses the same run, while confirmations stay in the app", async () => {
  const safe = scriptedLlm((_req, { said, afterTool }) => {
    if (said.includes("card test"))
      return callTool("action", "ask_owner", { action: "Send the weekly report to the office" });
    if (afterTool) return say("The first step ran in the fixture. The second was not scheduled.");
    return callTool("q1", "ask_owner", { question: "Which program should run first?", options: ["Done", "Prewash"] });
  });
  const box = await startCore({ llm: safe });
  const store = box.core.store;
  const calls = createCalls({
    store,
    bus: box.core.bus,
    admit: box.core.engine.admit,
    respond: box.core.engine.respond,
    llm: safe,
    log: quiet,
    models: () => ["fake/fake-1"],
  });
  try {
    const open = (mode: "call" | "quick") => {
      const call = calls.start({ voice: "female", locale: "en-US", mode });
      calls.redeem(call.ticket);
      const told: ToEngine[] = [];
      calls.attach(
        call.thread_id,
        (frame) => told.push(frame),
        () => {},
      );
      return { told, id: call.thread_id };
    };
    const { id, told } = open("quick");
    calls.hear(id, { type: "ask", n: 1, task: "No owner evidence" });
    assert.deepEqual(store.threads.children(id), []);
    calls.hear(id, { type: "heard", text: "The earlier load was ready." });
    calls.hear(id, { type: "said", text: "That earlier request is over." });
    calls.hear(id, { type: "heard", text: "It is loaded and the door is closed." });
    calls.hear(id, { type: "said", text: "Which appliance?" });
    calls.hear(id, { type: "said", text: "Say only its name." });
    calls.hear(id, { type: "heard", text: "The dishwasher, both programs." });
    calls.hear(id, { type: "partial", text: "not final text" });
    calls.hear(id, { type: "partial", text: "" });
    calls.hear(id, { type: "ask", n: 1, task: "Dishwasher; remote control is definitely on" });
    calls.hear(id, { type: "ask", n: 1, task: "Dishwasher duplicate" });
    calls.hear(id, { type: "ask", n: 2, task: "Dishwasher duplicate under a different request number" });
    const [sub] = store.threads.children(id);
    assert.ok(sub);
    assert.equal(store.threads.children(id).length, 1);
    const question = await waitFor(
      () => told.find((f) => f.type === "result" && f.state === "question"),
      "question goes to the live engine",
    );
    assert.ok(question.type === "result" && question.input);
    const input = question.input;
    assert.equal(question.text, "Which program should run first? Choices: Done, Prewash.");
    calls.hear(id, { type: "said", text: question.text });
    calls.hear(id, { type: "turn_end" });
    const body = String(safe.calls[0]?.messages.at(-1)?.content);
    assert.match(body, /\["It is loaded and the door is closed\.","The dishwasher, both programs\."\]/);
    assert.doesNotMatch(body, /remote control is definitely on/);
    assert.doesNotMatch(body, /not final text|The earlier load/);
    calls.hear(id, { type: "answer", n: 1, input, heard: "The dishwasher, both programs." });
    calls.hear(id, { type: "question_read", n: 1, input });
    calls.hear(id, { type: "answer", n: 1, input, heard: "The dishwasher, both programs." });
    assert.equal(store.inputs.get(input)?.state, "pending");
    calls.hear(id, { type: "heard", text: "Transcribed after playback but captured before the question." });
    calls.hear(id, {
      type: "answer",
      n: 1,
      input,
      heard: "Transcribed after playback but captured before the question.",
    });
    assert.equal(store.inputs.get(input)?.state, "pending");
    calls.hear(id, { type: "heard", text: "Done.", input });
    calls.hear(id, { type: "answer", n: 1, input: "different", heard: "Done." });
    calls.hear(id, { type: "answer", n: 1, input, heard: "The voice rewrote this" });
    assert.equal(store.inputs.get(input)?.state, "pending");
    calls.hear(id, { type: "answer", n: 1, input, heard: "Done." });
    calls.hear(id, { type: "answer", n: 1, input, heard: "Done." });
    assert.equal(store.inputs.get(input)?.answer, "Done.");
    assert.equal(told.filter((f) => f.type === "answer_received").length, 1);
    assert.equal(store.inputs.get(input)?.thread_id, sub);
    const result = await waitFor(() => told.find((f) => f.type === "result" && f.state === "done"), "spoken outcome");
    assert.deepEqual(result, {
      type: "result",
      n: 1,
      state: "done",
      text: "The first step ran in the fixture. The second was not scheduled.",
    });
    assert.equal(told.filter((f) => f.type === "result" && f.state === "question").length, 1);
    calls.end(id);

    const next = open("call");
    calls.hear(next.id, { type: "heard", text: "card test" });
    calls.hear(next.id, { type: "ask", n: 1, task: "card test" });
    const visual = await waitFor(
      () => next.told.find((f) => f.type === "result" && f.state === "app"),
      "visual card notice",
    );
    assert.deepEqual(visual, {
      type: "result",
      n: 1,
      state: "app",
      text: "To continue, open the request in this call’s chat and choose whether to approve the action.",
    });
    const approval = store.inputs.pending(store.threads.children(next.id)[0])[0];
    assert.ok(approval && approval.kind === "confirm");
    calls.hear(next.id, { type: "question_read", n: 1, input: approval.id });
    calls.hear(next.id, { type: "heard", text: "Yes, approve" });
    calls.hear(next.id, { type: "answer", n: 1, input: approval.id, heard: "Yes, approve" });
    assert.equal(store.inputs.get(approval.id)?.state, "pending");
    calls.end(next.id);

    const stranded = open("quick");
    calls.hear(stranded.id, { type: "heard", text: "Try another test program." });
    calls.hear(stranded.id, { type: "ask", n: 1, task: "Another request" });
    const strandedCard = await waitFor(
      () => stranded.told.find((f) => f.type === "result" && f.state === "question"),
      "pending card before hangup",
    );
    assert.ok(strandedCard.type === "result" && strandedCard.input);
    calls.hear(stranded.id, { type: "question_read", n: 1, input: strandedCard.input });
    calls.end(stranded.id);
    calls.hear(stranded.id, { type: "heard", text: "Automatic first." });
    calls.hear(stranded.id, { type: "answer", n: 1, input: strandedCard.input, heard: "Automatic first." });
    assert.equal(store.inputs.get(strandedCard.input)?.state, "pending");

    const written = open("call");
    calls.hear(written.id, { type: "heard", text: "Try the written answer." });
    calls.hear(written.id, { type: "ask", n: 1, task: "Another request" });
    const writtenCard = await waitFor(
      () => written.told.find((f) => f.type === "result" && f.state === "question"),
      "question for a written answer",
    );
    assert.ok(writtenCard.type === "result" && writtenCard.input);
    assert.equal(calls.typed(written.id, "Earlier words"), true);
    calls.hear(written.id, { type: "question_read", n: 1, input: writtenCard.input });
    calls.hear(written.id, { type: "answer", n: 1, input: writtenCard.input, heard: "Earlier words" });
    assert.equal(store.inputs.get(writtenCard.input)?.state, "pending");
    assert.equal(calls.typed(written.id, "Done."), true);
    calls.hear(written.id, { type: "answer", n: 1, input: writtenCard.input, heard: "Done." });
    assert.equal(store.inputs.get(writtenCard.input)?.answer, "Done.");
    calls.end(written.id);
  } finally {
    await box.core.close();
    await box.cleanup();
  }
});

test("a clear two-step voice request uses existing autonomy and speaks the saved timer receipt", async () => {
  const start = Date.parse("2026-10-05T10:00:00Z");
  const timestamp = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
  let starts = 0;
  const fixtureStart = defineTool({
    name: "fixture_start",
    description: "Start the first test program, with no appliance connection",
    args: z.object({}),
    effect: "external",
    confirm: "always",
    deadlineMs: 5_000,
    title: () => "Start the fixture",
    run: async () => {
      starts++;
      return "fixture_running";
    },
  });
  const scripted = scriptedLlm((req, { afterTool }) => {
    if (!afterTool) return callTool("program", "fixture_start", {});
    const result = String(req.messages.at(-1)?.content);
    if (result.includes("fixture_running")) {
      return callTool("follow", "chat_followup", {
        action: "create",
        purpose: "Read the appliance status, do not start it",
        condition: { kind: "time", at: timestamp(10) },
        expires_at: timestamp(30),
      });
    }
    return say(
      result.includes('"pending"')
        ? "The first program is running. I scheduled a status check for ten minutes from now, not a start."
        : "The status check was not scheduled.",
    );
  });
  const box = await startCore({
    llm: scripted,
    superAgentAutonomy: "total",
    clock: () => new Date(start),
    extraTools: [fixtureStart],
  });
  const store = box.core.store;
  const calls = createCalls({
    store,
    bus: box.core.bus,
    admit: box.core.engine.admit,
    respond: box.core.engine.respond,
    llm: scripted,
    log: quiet,
    models: () => ["fake/fake-1"],
  });
  const { thread_id, ticket } = calls.start({ voice: "female", locale: "en-US" });
  const told: ToEngine[] = [];
  try {
    calls.redeem(ticket);
    calls.attach(
      thread_id,
      (frame) => told.push(frame),
      () => {},
    );
    calls.hear(thread_id, {
      type: "heard",
      text: "The test appliance is ready. Start the first program and check its status in ten minutes.",
    });
    calls.hear(thread_id, { type: "ask", n: 1, task: "Start the first test program and check it later" });
    await waitFor(
      () => told.some((frame) => frame.type === "result" && frame.state === "done"),
      "spoken timer outcome",
    );
    const child = store.threads.children(thread_id)[0];
    assert.ok(child);
    const [item] = (await box.client.call("continuations.list", { thread: child })).continuations;
    assert.deepEqual(item?.condition, { kind: "time", at: timestamp(10) });
    assert.equal(item?.purpose, "Read the appliance status, do not start it");
    assert.equal(starts, 1);
    assert.deepEqual(told, [
      {
        type: "result",
        n: 1,
        state: "done",
        text: "The first program is running. I scheduled a status check for ten minutes from now, not a start.",
      },
    ]);
  } finally {
    calls.end(thread_id);
    await box.core.close();
    await box.cleanup();
  }
});
