// The owner's sessions in other programs: found by the name they use, brought in as chats, messaged where they are open.
import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, say, scriptedLlm, startCore, texts } from "../engine/testkit.ts";
import type { Harness, TurnIO } from "../harness/types.ts";
import type { Outside } from "./index.ts";
import type { Heard, OutsideProgram, OutsideTurn } from "./types.ts";

/** Two programs: Claude's (two apps in one place) and one nobody named in the code. */
async function fixture(
  o: {
    open?: boolean;
    answer?: Heard;
    script?: (said: string, afterTool: string | undefined) => ReturnType<typeof say>;
  } = {},
) {
  const sent: Array<{ text: string; from: string }> = [];
  const resumed: TurnIO[] = [];
  const talk: OutsideTurn[] = [
    { role: "user", text: "Plan the move", at: "2026-10-02T10:00:00.000Z" },
    { role: "assistant", text: "Three trips.", at: "2026-10-02T10:01:00.000Z" },
  ];
  const shelves: OutsideTurn[] = [
    { role: "user", text: "How many?" },
    { role: "assistant", text: "Four." },
  ];
  let cwd = "";
  const claude: OutsideProgram = {
    names: ["Claude Desktop", "Claude Code", "Claude"],
    list: async () => [
      { id: "s-desk", title: "Plan the move", cwd, updated_at: "2026-10-02T10:01:00.000Z", app: "Claude Desktop" },
      { id: "s-term", title: "Fix the form", cwd, updated_at: "2026-10-03T10:00:00.000Z", app: "Claude Code" },
    ],
    turns: async () => talk,
    open: async () =>
      o.open
        ? {
            app: "Claude Desktop",
            send: async (text, from) => {
              sent.push({ text, from });
            },
            heard: () => o.answer ?? { state: "answered", text: "Four trips now." },
          }
        : undefined,
  };
  const other: OutsideProgram = {
    names: ["Shelf Coder"],
    list: async () => [{ id: "x:1", title: "Shelves", cwd, updated_at: "2026-10-01T10:00:00.000Z" }],
    turns: async () => shelves,
  };
  const programs: Record<string, OutsideProgram> = { claude, "acp:shelf": other };
  const outside: Outside = { engines: () => Object.keys(programs), program: (e) => programs[e] };
  const harness: Harness = {
    id: "claude",
    async run(io) {
      resumed.push(io);
      io.onText("Resumed.");
      return { text: "Resumed.", model: "claude/default", sessionId: io.sessionId };
    },
  };
  const env = await startCore({
    llm: scriptedLlm((req, { said, afterTool }) => {
      const last = afterTool ? String(req.messages.at(-1)?.content) : undefined;
      return o.script?.(said, last) ?? say("ok");
    }),
    harnesses: { claude: harness },
    outside,
  });
  cwd = env.home;
  return {
    env,
    sent,
    resumed,
    talk,
    shelves,
    async [Symbol.asyncDispose]() {
      await env.core.close();
      await env.cleanup();
    },
  };
}

test("a session's conversation reads here, and looking again adds what was said since in its own program", async () => {
  await using f = await fixture();
  const { client } = f.env;
  const listed = await client.call("sessions.native", { engine: "claude" });
  assert.deepEqual(
    listed.sessions.map((s) => [s.id, s.app]),
    [
      ["s-desk", "Claude Desktop"],
      ["s-term", "Claude Code"],
    ],
  );
  const t = await client.call("sessions.resume", { engine: "claude", id: "s-desk" });
  assert.deepEqual(await client.call("sessions.refresh", { thread: t.id }), { added: 0 });
  f.talk.push(
    { role: "user", text: "And the piano?", at: "2100-01-01T10:00:00.000Z" },
    { role: "assistant", text: "One more.", at: "2100-01-01T10:01:00.000Z" },
  );
  assert.deepEqual(await client.call("sessions.refresh", { thread: t.id }), { added: 2 });
  assert.deepEqual(await client.call("sessions.refresh", { thread: t.id }), { added: 0 });
  const { messages } = await client.call("threads.get", { thread: t.id });
  assert.deepEqual(texts(messages), ["Plan the move", "Three trips.", "And the piano?", "One more."]);
});

test("a program that keeps no times adds what comes after the words the chat ends with", async () => {
  await using f = await fixture();
  const { client } = f.env;
  const t = await client.call("sessions.resume", { engine: "acp:shelf", id: "x:1" });
  assert.equal(t.engine, "acp:shelf");
  assert.deepEqual(await client.call("sessions.refresh", { thread: t.id }), { added: 0 });
  f.shelves.push({ role: "user", text: "And upstairs?" });
  assert.deepEqual(await client.call("sessions.refresh", { thread: t.id }), { added: 1 });
});

test("a message to a session open in its program goes there, and its answer comes back to the chat", async () => {
  await using f = await fixture({ open: true });
  const { client } = f.env;
  const t = await client.call("sessions.resume", { engine: "claude", id: "s-desk" });
  assert.equal((await client.call("sessions.refresh", { thread: t.id })).open, "Claude Desktop");
  await client.call("threads.send", { thread: t.id, text: "Four trips?" });
  const { messages, runs } = await f.env.settle(t.id);
  assert.equal(runs.at(-1)?.state, "completed");
  assert.equal(f.resumed.length, 0, "no second process on a conversation somebody has open");
  assert.match(f.sent[0]?.text ?? "", /Four trips\?$/);
  assert.equal(texts(messages).at(-1), "Four trips now.");
});

test("a session goes on in its own conversation or fails: never in a new one", async () => {
  await using f = await fixture();
  const { client } = f.env;
  const t = await client.call("sessions.resume", { engine: "claude", id: "s-term" });
  await client.call("threads.send", { thread: t.id, text: "Go on" });
  await f.env.settle(t.id);
  assert.equal(f.resumed[0]?.sessionId, "s-term");
  assert.equal(f.resumed[0]?.sameSession, true);
});

for (const [app, ref, count] of [
  ["Claude Desktop", "claude:s-desk", 1],
  ["claude", "claude:s-term", 2],
  ["shelf coder", "acp:shelf:x:1", 1],
  ["all", "claude:s-term", 3],
] as const)
  test(`Home finds the sessions of "${app}" and writes to one, signed, in its own conversation`, async () => {
    let listed = "";
    await using f = await fixture({
      open: true,
      script: (said, result) => {
        if (!said.includes("tell it")) return say("ok");
        if (result === undefined) return callTool("c1", "list_sessions", { app });
        if (!result.includes("outside_sessions")) return say("Told it.");
        listed = result;
        return callTool("c2", "continue_session", { session: ref, task: "Is it Friday?" });
      },
    });
    const { client, core } = f.env;
    await client.call("threads.send", { thread: "home", text: "tell it" });
    await f.env.settle("home");
    assert.equal(listed.match(/"folder"/g)?.length, count, listed);
    assert.ok(listed.includes(ref));
    const engine = ref.startsWith("claude") ? "claude" : "acp:shelf";
    const chat = core.store.harnessSessions.threadOf(engine, ref.slice(engine.length + 1));
    assert.ok(chat, "it is a chat here now, where the owner reads it");
    if (engine !== "claude") return;
    await f.env.settle(chat);
    assert.match(f.sent[0]?.from ?? "", /\(APX\)$/);
    assert.match(f.sent[0]?.text ?? "", /^Message from .+, an agent in APX.*Is it Friday\?$/s);
  });

test("a program nobody has is answered with the ones there are", async () => {
  let told = "";
  await using f = await fixture({
    script: (said, result) => {
      if (said.includes("tell it") && result === undefined)
        return callTool("c1", "list_sessions", { app: "Northwind Chat" });
      told ||= result ?? "";
      return say("Not there.");
    },
  });
  const { client } = f.env;
  await client.call("threads.send", { thread: "home", text: "tell it" });
  await f.env.settle("home");
  assert.match(told, /No program "Northwind Chat".*Claude Code/);
});

test("a session another chat delegated is found as that chat's, and written to from there", async () => {
  const results: string[] = [];
  let session = "";
  await using f = await fixture({
    script: (said, result) => {
      if (!said.includes("tell it")) return say("ok");
      if (result === undefined) return callTool("c1", "list_sessions", { app: "Claude Desktop" });
      results.push(result);
      return results.length === 1
        ? callTool("c2", "continue_session", { session, task: "Is it Friday?" })
        : say("It answers in its own chat.");
    },
  });
  const { client, core } = f.env;
  const opener = await client.call("threads.create", { kind: "loose", agent_id: "superagent", title: "Moving day" });
  session = core.store.threads.create({
    kind: "code",
    title: "Plan the move",
    agent_ids: ["superagent"],
    parent_id: opener.id,
    engine: "claude",
    cwd: f.env.home,
    write: "read-only",
  }).id;
  core.store.harnessSessions.set(session, "claude", "s-desk");
  await client.call("threads.send", { thread: "home", text: "tell it" });
  await f.env.settle("home");
  assert.ok(results[0]?.includes(session), "its chat here, not a second one");
  assert.match(results[1] ?? "", /delegated from another chat, "Moving day"/);
});
