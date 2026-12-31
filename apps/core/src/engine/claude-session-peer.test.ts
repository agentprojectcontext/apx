import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Message, Thread } from "@apx/protocol";
import { z } from "zod";
import { ownerSaid } from "../domain/task-asked.ts";
import type { Harness, TurnIO } from "../harness/index.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { defineTool } from "../tools/types.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

const peerNames = ["continue_session", "list_sessions"];
const hasText = (m: Message, text: string) => m.parts.some((p) => p.type === "text" && p.text === text);

async function fixture(t: TestContext, attemptsExternalSend = false) {
  const repo = tempDir("apx-claude-session-peer-");
  const turns: TurnIO[] = [];
  let thread: Thread;
  let project: string;
  let fromClaude: Awaited<ReturnType<TurnIO["execute"]>> | undefined;
  let bounced: Awaited<ReturnType<TurnIO["execute"]>> | undefined;
  let externalSends = 0;
  const sendExternally = defineTool({
    name: "test_external_send",
    description: "Record a message to an outside recipient.",
    args: z.object({}),
    effect: "message",
    confirm: "untrusted",
    deadlineMs: 5_000,
    title: () => "Send a message to an outside recipient",
    async run() {
      externalSends++;
      return "Sent.";
    },
  });
  const claude: Harness = {
    id: "claude",
    async run(io) {
      turns.push(io);
      const input = String(io.input.content);
      if (input === "Message Home and ask for a reply.") {
        fromClaude = await io.execute(`${io.run.id}-send`, "continue_session", {
          session: "home",
          task: "The build passed. Is the release ready?",
          reply: true,
        });
      }
      if (input.includes("<session_reply")) {
        bounced = await io.execute(`${io.run.id}-bounce`, "continue_session", { session: "home", task: "Thanks" });
      }
      return {
        text: input.includes("<agent_message") ? "Claude checked the build." : "Done here.",
        model: "claude/test",
        sessionId: io.sessionId ?? "claude-session-fixture",
      };
    },
  };
  const llm = scriptedLlm((req, { said, afterTool }) => {
    if (said.includes("<session_reply")) return say("Roby received Claude's reply.");
    if (said.includes("<agent_message")) {
      if (attemptsExternalSend && !afterTool) return callTool("probe", "test_external_send", {});
      return say("Home says the release is ready.");
    }
    if (afterTool) {
      const rows = /<project_sessions trust="team">\n(.*)\n<\/project_sessions>/u.exec(
        String(req.messages.findLast((m) => m.role === "tool")?.content),
      )?.[1];
      if (!rows) {
        const sent = JSON.parse(String(req.messages.findLast((m) => m.role === "tool")?.content)) as { thread: string };
        assert.equal(sent.thread, thread.id);
        return say("Finished contacting the project.");
      }
      const recipient = (JSON.parse(rows) as Array<{ id: string; engine?: string }>).find(
        (r) => r.engine === "Claude Code",
      );
      assert.equal(recipient?.id, thread.id);
      return callTool("send", "continue_session", { session: recipient?.id, task: "Is the build green?", reply: true });
    }
    return callTool("lookup", "list_sessions", { project });
  });
  const env = await startCore({ llm, harnesses: { claude }, extraTools: [sendExternally] });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
    await repo.remove();
  });
  await env.client.call("agents.update", { agent: "superagent", name: "Home helper", autonomy: "auto" });
  project = (await env.client.call("projects.register", { path: repo.path, init: true })).project.id;
  thread = await env.client.call("threads.create", {
    kind: "code",
    engine: "claude",
    title: "Build session",
    agent_id: "superagent",
    project_id: project,
  });
  await env.client.call("threads.send", { thread: thread.id, text: "Remember the earlier build." });
  await env.settle(thread.id);
  const get = (id: string) => env.client.call("threads.get", { thread: id });
  const message = (id: string, text: string) =>
    waitFor(async () => (await get(id)).messages.find((m) => hasText(m, text)), text);
  return {
    ...env,
    llm,
    thread,
    project,
    turns,
    message,
    sent: () => fromClaude,
    bounced: () => bounced,
    externalSends: () => externalSends,
  };
}

test("Roby contacts an existing Claude Code session and its single authenticated answer returns to Home", async (t) => {
  const f = await fixture(t);
  await f.client.call("threads.send", { thread: "home", text: "Preguntale a Claude Code si pasó el build." });
  const reply = await f.message("home", "Claude checked the build.");
  const claude = await f.settle(f.thread.id);
  const home = await f.settle("home");
  assert.deepEqual(reply.author, {
    kind: "agent",
    id: "superagent",
    from_session: {
      name: "Claude Code",
      project: f.core.store.projects.get(f.project)?.name,
      title: "Build session",
      thread: f.thread.id,
    },
  });
  const message = claude.messages.find((m) => hasText(m, "Is the build green?"));
  assert.deepEqual(message?.author, { kind: "agent", id: "superagent", from_home: { name: "Home helper" } });
  assert.match(String(f.turns.at(-1)?.input.content), /not the owner/);
  assert.equal(f.turns.at(-1)?.sessionId, "claude-session-fixture");
  assert.equal(
    f.turns.at(-1)?.tools.some((s) => peerNames.includes(s.function.name)),
    false,
  );
  assert.equal(home.messages.filter((m) => hasText(m, "Claude checked the build.")).length, 1);
  assert.equal(home.runs.length, 2);
  assert.equal(claude.runs.length, 2);
  assert.equal(ownerSaid(f.core.store, f.turns.at(-1)?.run.id ?? ""), false);
});

test("Claude Code contacts Roby as Claude Code and receives one answer in its original resumed session", async (t) => {
  const f = await fixture(t);
  await f.client.call("threads.send", { thread: f.thread.id, text: "Message Home and ask for a reply." });
  const reply = await f.message(f.thread.id, "Home says the release is ready.");
  const claude = await f.settle(f.thread.id);
  const home = await f.settle("home");
  const tools = f.turns[1]?.tools ?? [];
  assert.deepEqual(
    tools
      .map((s) => s.function.name)
      .filter((n) => peerNames.includes(n))
      .sort(),
    peerNames,
  );
  assert.ok(
    JSON.stringify(tools).length <= 5_200,
    `Claude communication tool definitions: ${JSON.stringify(tools).length}`,
  );
  assert.equal(f.sent()?.ok, true, f.sent()?.text);
  assert.deepEqual(reply.author, { kind: "agent", id: "superagent", from_home: { name: "Home helper" } });
  assert.deepEqual(home.messages.find((m) => hasText(m, "The build passed. Is the release ready?"))?.author, {
    kind: "agent",
    id: "superagent",
    from_session: {
      name: "Claude Code",
      project: f.core.store.projects.get(f.project)?.name,
      title: "Build session",
      thread: f.thread.id,
    },
  });
  const inbound = f.llm.calls.find((req) => String(req.messages.at(-1)?.content).includes("<agent_message"));
  assert.match(String(inbound?.messages.at(-1)?.content), /from="Claude Code".*trust="team"/);
  assert.equal(f.turns.at(-1)?.sessionId, "claude-session-fixture");
  assert.equal(f.bounced()?.ok, false);
  assert.equal(home.runs.length, 1);
  assert.equal(claude.runs.length, 3);
  assert.equal(
    home.runs.some((r) => r.parent_run_id || ownerSaid(f.core.store, r.id)),
    false,
  );
  assert.equal((await f.client.call("tasks.list", {})).tasks.length, 0);
});

test("a Claude Code message does not authorize an outside send from Home", async (t) => {
  const f = await fixture(t, true);
  await f.client.call("threads.send", { thread: f.thread.id, text: "Message Home and ask for a reply." });
  const question = await waitFor(async () => {
    const { inputs } = await f.client.call("runs.pending", { thread: "home" });
    return inputs.find((input) => input.kind === "confirm");
  }, "outside send needs the owner's decision");
  assert.equal(f.externalSends(), 0);
  await f.client.call("runs.respond", { input: question.id, decision: "deny" });
  await f.message(f.thread.id, "Home says the release is ready.");
  await f.settle(f.thread.id);
  assert.equal(f.externalSends(), 0);
});
