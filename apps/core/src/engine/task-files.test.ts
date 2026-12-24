// Deliveries stay in the responsible session and durable task attachments, without new legacy root comments.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Message } from "@apx/protocol";
import { versioned } from "../rpc/task-assets.ts";
import { waitFor } from "../testkit/platform.ts";
import { taskWords } from "../testkit/task-words.ts";
import { showTurnFiles } from "./task-files.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const llm = scriptedLlm((req, { system, said, afterTool }) => {
  const done = req.messages.filter((m) => m.role === "tool").length;
  const last = String(req.messages.at(-1)?.content);
  if (!system.startsWith("You are Vera")) return say("ok");
  if (said.includes("Show the cut")) {
    if (!afterTool) return callTool(`send${done}`, "send_file", { path: "cut.mp4" });
    return say("@owner Does the voice sound right in this cut?");
  }
  if (said.includes("Ask with the file")) {
    if (!afterTool) return callTool("poster", "send_file", { path: "poster.png" });
    if (done === 1) return callTool("wait", "ask_owner", { question: "Approve the poster before it is scheduled?" });
    return say(last);
  }
  if (said.includes("Comment too big")) {
    if (!afterTool) return callTool("big", "send_file", { path: "raw.mp4" });
    return say(last);
  }
  if (said.includes("Comment with files")) {
    if (!afterTool) return callTool("comment", "send_file", { path: "copy.txt" });
    return say(last);
  }
  return say("Working on it.");
});

let env: Awaited<ReturnType<typeof startCore>>;
let work = "";
before(async () => {
  env = await startCore({ llm });
  work = path.join(env.home, "work");
  fs.mkdirSync(work, { recursive: true });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const files = (m: Message | undefined) => (m?.parts ?? []).filter((p) => p.type === "file" || p.type === "image");
const agentComments = async (thread: string) =>
  (await env.client.call("threads.get", { thread })).messages.filter((m) => m.author.kind === "agent");
/** The task, with Vera's chat for it settled after its first turn. */
async function taskForVera(title: string) {
  const task = await env.client.call("tasks.create", { title, description: `Deliver the ${title}.`, assignee: "vera" });
  const chat = await waitFor(() => env.core.store.threads.byTask(task.id)[0], "Vera's chat for the task");
  await env.settle(chat.id);
  return { task, chat };
}
async function turn(chat: string, text: string) {
  const sent = await taskWords(env, { thread: chat, text });
  const done = await env.settle(chat);
  return { ...done, messages: done.messages.filter((m) => m.run_id === sent.run?.id) };
}

test("files the owner supplies during a run are never rewritten or claimed as the agent's delivery", async () => {
  const { task, chat } = await taskForVera("Owner inputs");
  const store = env.core.store;
  const run = store.runs.list(chat.id)[0];
  assert.ok(run?.message_id);
  const reply = store.messages.get(run.message_id);
  assert.ok(reply);
  const { media } = await env.client.call("media.upload", {
    name: "owner-input.txt",
    mime: "text/plain",
    data: Buffer.from("Input only").toString("base64"),
  });
  const input = store.messages.add({
    thread_id: chat.id,
    run_id: run.id,
    author: { kind: "user" },
    parts: [{ type: "file", media_id: media.id, mime: media.mime, name: "owner-input.txt", bytes: media.bytes }],
  });
  let shared = false;
  showTurnFiles(store, task, run, reply, (_task, sources) => {
    shared = true;
    return sources;
  });
  assert.equal(shared, false);
  assert.deepEqual(store.messages.get(input.id), input);
  assert.deepEqual((await env.client.call("tasks.get", { task: task.id })).attachments, []);
});

test("a file shown in the responsible session gains one durable task snapshot without repeated snapshot cards", async () => {
  fs.writeFileSync(path.join(work, "cut.mp4"), Buffer.from("first render"));
  const { task, chat } = await taskForVera("Spanish reel");
  await turn(chat.id, "Show the cut for review.");

  const asked = (await agentComments(chat.id)).findLast((m) =>
    JSON.stringify(m.parts).includes("Does the voice sound right"),
  );
  assert.match(JSON.stringify(asked?.parts), /Does the voice sound right/);
  assert.equal(files(asked).length, 1, "the original and its durable snapshot are not duplicate visible cards");
  const kept = (await env.client.call("tasks.get", { task: task.id })).attachments;
  const shown = files(asked).find((p) => kept.some((a) => a.media_id === p.media_id));
  assert.ok(shown && shown.type === "file", "the cut shows with the question");
  assert.equal(shown.name, "cut.mp4");
  assert.equal(shown.mime, "video/mp4");
  assert.deepEqual(
    kept.map((a) => a.media_id),
    [shown.media_id],
    "the same file is kept with the task",
  );
  const bytes = await env.client.call("media.get", { id: shown.media_id });
  assert.equal(Buffer.from(bytes.data, "base64").toString(), "first render");

  // Asked again with the same file: the question is posted, the file is neither copied nor shown again.
  await turn(chat.id, "Show the cut for review again.");
  const again = (await agentComments(chat.id)).findLast((m) =>
    JSON.stringify(m.parts).includes("Does the voice sound right"),
  );
  assert.notEqual(again?.id, asked?.id);
  assert.deepEqual(files(again), [], "a repeated send must not append either the source or the task snapshot again");
  assert.equal((await env.client.call("tasks.get", { task: task.id })).attachments.length, 1);
});

test("a new render under the same name is kept and shown as a new task snapshot version", async () => {
  fs.writeFileSync(path.join(work, "cut.mp4"), Buffer.from("first version"));
  const { task, chat } = await taskForVera("Versioned reel");
  await turn(chat.id, "Show the cut for review.");
  fs.writeFileSync(path.join(work, "cut.mp4"), Buffer.from("second render, new voice"));
  await turn(chat.id, "Show the cut for review, new voice.");
  const versions = (await env.client.call("tasks.get", { task: task.id })).attachments;
  const v2 = files(
    (await agentComments(chat.id)).findLast((m) => JSON.stringify(m.parts).includes("Does the voice sound right")),
  ).find((p) => versions.some((a) => a.media_id === p.media_id));
  assert.ok(v2 && v2.type === "file");
  assert.equal(v2.name, "cut (v2).mp4");
  assert.equal((await env.client.call("tasks.get", { task: task.id })).attachments.length, 2);
});

test("a full task reports incomplete delivery instead of publishing a private source reference", async () => {
  fs.writeFileSync(path.join(work, "cut.mp4"), Buffer.from("blocked new cut"));
  const { task, chat } = await taskForVera("Full evidence task");
  const ids: string[] = [];
  for (let i = 0; i < 50; i++) {
    const { media } = await env.client.call("media.upload", {
      name: `evidence-${i}.txt`,
      mime: "text/plain",
      data: Buffer.from(`Evidence ${i}`).toString("base64"),
    });
    ids.push(media.id);
  }
  for (let i = 0; i < ids.length; i += 20)
    await env.client.call("tasks.attach", { task: task.id, media_ids: ids.slice(i, i + 20) });
  const before = (await env.client.call("tasks.get", { task: task.id })).attachments;
  await turn(chat.id, "Show the cut for review.");
  const comment = (await agentComments(chat.id)).find((m) =>
    JSON.stringify(m.parts).includes("delivery is incomplete"),
  );
  assert.match(JSON.stringify(comment?.parts), /delivery is incomplete/);
  const detail = await env.client.call("tasks.get", { task: task.id });
  assert.equal(detail.attachments.length, 50);
  assert.deepEqual(
    detail.attachments.map((a) => a.media_id).sort(),
    before.map((a) => a.media_id).sort(),
    "the private source never becomes a task attachment when sharing fails",
  );
  assert.deepEqual(files(comment), [], "incomplete delivery exposes neither a private source nor a task snapshot");
  assert.deepEqual(
    env.core.store.messages.list(task.thread_id),
    [],
    "no private source is published to the legacy task root",
  );
});

test("waiting on the owner shows the files it is about with what they must decide", async () => {
  fs.writeFileSync(path.join(work, "poster.png"), Buffer.from("89504e470d0a1a0a0000", "hex"));
  const { task, chat } = await taskForVera("Poster");
  await taskWords(env, { thread: chat.id, text: "Ask with the file." });
  await waitFor(() => env.core.store.inputs.pending(chat.id).length === 1, "poster approval question");
  const pending = env.core.store.inputs.pending(chat.id)[0];
  assert.ok(pending);
  const messages = await agentComments(chat.id);
  assert.match(JSON.stringify(messages), /Approve the poster/);
  assert.equal(env.core.store.tasks.get(task.id)?.awaits_owner, true);
  const [poster] = messages.flatMap((m) => files(m));
  assert.ok(poster && poster.type === "image");
  await env.client.call("runs.respond", { input: pending.id, text: "Yes, approved." });
  await env.settle(chat.id);
  const detail = await env.client.call("tasks.get", { task: task.id });
  assert.equal(detail.task.awaits_owner, false);
  assert.equal(detail.attachments.length, 1, "kept once");
  assert.deepEqual(env.core.store.messages.list(task.thread_id), []);
  const delivered = await env.client.call("media.get", { id: detail.attachments[0]?.media_id ?? "" });
  const shown = await env.client.call("media.get", { id: poster.media_id ?? "" });
  assert.equal(delivered.data, shown.data, "task keeps exactly the poster shown with the native question");
});

test("session delivery shows the file; one over 20 MB is refused without changing task attachments", async () => {
  fs.writeFileSync(path.join(work, "copy.txt"), "Final caption, version 3.");
  const { task, chat } = await taskForVera("Captions");
  const done = await turn(chat.id, "Comment with files.");
  assert.match(JSON.stringify(done.messages), /copy\.txt/);
  const [copy] = files((await agentComments(chat.id)).find((m) => files(m).length > 0));
  assert.ok(copy && copy.type === "file");
  assert.equal(copy.name, "copy.txt");

  fs.writeFileSync(path.join(work, "raw.mp4"), Buffer.alloc(21 * 1024 * 1024, 1));
  const before = (await env.client.call("tasks.get", { task: task.id })).attachments;
  const big = await turn(chat.id, "Comment too big.");
  assert.match(JSON.stringify(big.messages.at(-1)?.parts), /20 MB/);
  assert.deepEqual((await env.client.call("tasks.get", { task: task.id })).attachments, before);
  assert.deepEqual(env.core.store.messages.list(task.thread_id), []);
});

test("a file's next version is named after it", () => {
  assert.equal(versioned("cut.mp4", []), "cut.mp4");
  assert.equal(versioned("cut.mp4", ["cut.mp4"]), "cut (v2).mp4");
  assert.equal(versioned("cut.mp4", ["cut.mp4", "cut (v2).mp4", "poster.png"]), "cut (v3).mp4");
  assert.equal(versioned("notes", ["notes"]), "notes (v2)");
});
