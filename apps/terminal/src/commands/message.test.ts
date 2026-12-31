import assert from "node:assert/strict";
import { test } from "node:test";
import { message, senderOf } from "./message.ts";
import { recordingClient } from "./testing.ts";

const at = "/work/acme";

test("a coding agent is known by what it sets in its commands, and its session by the name given or its id", () => {
  const claude = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "34ca4976-cce8" };
  assert.deepEqual(senderOf(claude, at, {}), { name: "Claude Code", session: "34ca4976", place: "acme" });
  assert.deepEqual(senderOf(claude, at, { session: "Fix the build" }).session, "Fix the build");
  assert.deepEqual(senderOf({ CODEX_THREAD_ID: "0199abcdef" }, at, {}), {
    name: "Codex",
    session: "0199abcd",
    place: "acme",
  });
  assert.equal(senderOf({}, at, { from: "Aider" }).name, "Aider");
  assert.throws(() => senderOf({}, at, {}), /--from/);
});

test("a message goes to Home, or to the chat named, signed and without waiting when told so", async () => {
  const sent = { run: { id: "run_1" }, message: { id: "msg_1" } };
  const { client, calls } = recordingClient({ "threads.send": sent });
  await message(client, "Done?", { from: "Aider", session: "Build", detach: true });
  await message(client, "Done?", { from: "Aider", session: "Build", thread: "th_1", detach: true });
  assert.deepEqual(
    calls.map(([method, params]) => [method, (params as { thread: string }).thread]),
    [
      ["threads.send", "home"],
      ["threads.send", "th_1"],
    ],
  );
  const [, first] = calls[0] ?? [];
  assert.equal((first as { from: { name: string } }).from.name, "Aider");
});
