import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Part } from "@apx/protocol";
import { TOOL_DETAIL_PREVIEW } from "../domain/trim-parts.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("Done")) });
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

const output = "line of tool output\n".repeat(200);
const diff = `@@ -1 +1 @@\n-${"old ".repeat(500)}\n+${"new ".repeat(500)}\n`;

async function chat(n: number) {
  const thread = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent" });
  for (let i = 0; i < n; i++) {
    const parts: Part[] =
      i % 2
        ? [
            { type: "tool", call_id: `c${i}`, tool: "shell", title: "Ran a command", status: "ok", detail: output },
            { type: "changes", cwd: "~/work/acme", edits: true, files: [{ path: "Notes.md", status: "M", diff }] },
            { type: "text", text: `Answer ${i}` },
          ]
        : [{ type: "text", text: `Question ${i}` }];
    env.core.store.messages.add({
      thread_id: thread.id,
      author: i % 2 ? { kind: "agent", id: "superagent" } : { kind: "user" },
      parts,
    });
  }
  return thread.id;
}

test("threads.get pages back from the newest messages with a seq cursor", async () => {
  const thread = await chat(95);
  const first = await env.client.call("threads.get", { thread, limit: 40 });
  assert.equal(first.messages.length, 40);
  assert.equal(first.more, true);
  assert.deepEqual(
    first.messages.map((m) => m.seq),
    [...first.messages.map((m) => m.seq)].sort((a, b) => a - b),
    "oldest first",
  );
  const second = await env.client.call("threads.get", { thread, limit: 40, before: first.messages[0]?.seq });
  assert.equal(second.messages.length, 40);
  assert.equal(second.more, true);
  assert.ok((second.messages.at(-1)?.seq ?? 0) < (first.messages[0]?.seq ?? 0), "strictly older");
  const last = await env.client.call("threads.get", { thread, limit: 40, before: second.messages[0]?.seq });
  assert.equal(last.messages.length, 15);
  assert.equal(last.more, false);
  const ids = new Set([...last.messages, ...second.messages, ...first.messages].map((m) => m.id));
  assert.equal(ids.size, 95, "every message once");
});

test("threads.get without paging params keeps sending the whole newest window untouched", async () => {
  const thread = await chat(6);
  const read = await env.client.call("threads.get", { thread });
  assert.equal(read.messages.length, 6);
  assert.equal(read.more, false);
  const tool = read.messages[1]?.parts[0];
  assert.equal(tool?.type === "tool" && tool.detail, output);
  const changes = read.messages[1]?.parts[1];
  assert.equal(changes?.type === "changes" && changes.files[0]?.diff, diff);
});

test("trim cuts tool output to a preview and leaves diffs out; threads.part and files.diff read them whole", async () => {
  const thread = await chat(4);
  const read = await env.client.call("threads.get", { thread, trim: true });
  const answer = read.messages[1];
  const tool = answer?.parts[0];
  assert.ok(tool?.type === "tool");
  assert.equal(tool.detail, output.slice(0, TOOL_DETAIL_PREVIEW));
  assert.equal(tool.detail_size, output.length);
  const changes = answer?.parts[1];
  assert.ok(changes?.type === "changes");
  assert.equal(changes.files[0]?.diff, undefined);
  assert.equal(changes.files[0]?.path, "Notes.md");
  assert.deepEqual(answer?.parts[2], { type: "text", text: "Answer 1" });
  assert.ok(JSON.stringify(read).length < output.length, "the response is smaller than one tool output");

  const whole = await env.client.call("threads.part", { thread, message: answer?.id ?? "", index: 0 });
  assert.equal(whole.part.type === "tool" && whole.part.detail, output);
  const recorded = await env.client.call("files.diff", { thread, path: "Notes.md", message: answer?.id, part: 1 });
  assert.equal(recorded.diff, diff);

  const other = await chat(1);
  await assert.rejects(
    env.client.call("threads.part", { thread: other, message: answer?.id ?? "", index: 0 }),
    /not found/,
  );
  await assert.rejects(env.client.call("threads.part", { thread, message: answer?.id ?? "", index: 9 }), /not found/);
});
