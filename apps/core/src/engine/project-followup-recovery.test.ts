import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@apx/protocol";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { callTool, pendingInput, say, scriptedLlm, startCore } from "./testkit.ts";

const start = Date.parse("2026-10-05T10:00:00Z");
const at = (minutes: number) => new Date(start + minutes * 60_000);
const deferred = "Cuando puedas hacer A2A, mandá a la sesión de tarjetas de APX el pendiente de incorporar los avisos.";
const acknowledgment = "Bien, ¿terminó?";
const direct =
  "Retomá el chat Tarjetas de APX y preguntales si ya incorporaron los avisos pendientes. Traeme una respuesta.";
const payload = "¿Ya incorporaron los avisos pendientes?";
const denied = "A direct session message needs an owner-led turn without unapproved outside content";
const reply = "Los avisos siguen pendientes.";

const contains = (messages: Message[], text: string) =>
  messages.some((message) => message.parts.some((part) => part.type === "text" && part.text.includes(text)));

test("a saved check survives restart without inheriting A2A permission; a new direct request is sent once", async () => {
  await using repo = tempDir("apx-project-followup-restart-");
  let target = "";
  let clock = at(0);
  const llm = scriptedLlm((request, { said, afterTool }) => {
    if (said.includes("<session_reply")) return say("Reply received.");
    if (said.includes("<agent_message")) return say(reply);
    if (afterTool) return say(String(request.messages.findLast(({ role }) => role === "tool")?.content));
    if (said === deferred)
      return callTool("schedule", "chat_followup", {
        action: "create",
        purpose: `After A2A works, continue the Tarjetas chat (${target}) and ask about the pending alerts.`,
        condition: { kind: "time", at: at(10).toISOString() },
        expires_at: at(25).toISOString(),
      });
    if (said === acknowledgment || said === direct || said.includes("<continuation_request"))
      return callTool("message", "continue_session", { session: target, task: payload, reply: true });
    return say("Answered another question.");
  });
  const first = await startCore({ llm, clock: () => clock, superAgentAutonomy: "total" });
  let active = first;
  let closed = false;
  const stop = async () => {
    if (closed) return;
    closed = true;
    await active.core.close();
  };
  const home = HOME_THREAD_ID;
  const sayInHome = async (text: string) => {
    await active.client.call("threads.send", { thread: home, text });
    return active.settle(home);
  };
  const followups = async () => (await active.client.call("continuations.list", { thread: home })).continuations;
  const projectChat = () => active.client.call("threads.get", { thread: target });
  try {
    const { project } = await active.client.call("projects.register", { path: repo.path, init: true });
    const agent = await active.client.call("agents.create", {
      name: "Project helper",
      slug: "project-helper",
      project_id: project.id,
    });
    target = (
      await active.client.call("threads.create", {
        kind: "code",
        agent_id: agent.id,
        project_id: project.id,
        title: "Tarjetas",
      })
    ).id;
    await sayInHome(deferred);
    const [scheduled] = await followups();
    assert.equal(scheduled?.state, "pending");
    await sayInHome("What version is running?");
    await sayInHome("Where can I see the settings?");
    assert.equal((await projectChat()).runs.length, 0);
    await stop();

    clock = at(9);
    active = await startCore({ home: first.home, llm, clock: () => clock });
    closed = false;
    assert.equal((await followups())[0]?.id, scheduled.id);
    assert.equal((await followups())[0]?.state, "pending");
    const seen = await sayInHome(acknowledgment);
    assert.ok(contains(seen.messages, denied), "the acknowledgment did not authorize sending");
    assert.equal((await projectChat()).runs.length, 0);

    clock = at(10);
    active.core.scheduler.tick();
    await waitFor(async () => (await followups())[0]?.run_id !== undefined, "the saved check starts");
    const checked = await active.settle(home);
    active.core.scheduler.tick();
    const [finished] = await followups();
    assert.equal(finished?.state, "completed");
    assert.equal(checked.runs.filter((run) => run.id === finished.run_id).length, 1);
    assert.ok(
      contains(checked.messages.slice(seen.messages.length), denied),
      "the saved check did not authorize sending",
    );
    assert.equal((await projectChat()).runs.length, 0);
    assert.ok(!contains((await projectChat()).messages, payload));

    const requested = await sayInHome(direct);
    assert.ok(
      contains(requested.messages.slice(checked.messages.length), denied),
      "Total does not clear outside content",
    );
    assert.equal((await projectChat()).runs.length, 0);

    await active.client.call("agents.update", { agent: "superagent", autonomy: "auto" });
    await active.client.call("threads.send", { thread: home, text: direct });
    const confirm = await pendingInput(active.client, home);
    assert.equal(confirm.kind, "confirm");
    assert.equal(confirm.tool, "continue_session");
    assert.equal((await projectChat()).runs.length, 0);
    await active.client.call("runs.respond", { input: confirm.id, decision: "approve" });
    await active.settle(target);
    await waitFor(
      async () =>
        (await active.client.call("threads.get", { thread: home })).runs.some((run) => run.trigger === "a2a_result"),
      "the single A2A reply returns to Home",
    );
    const sent = await projectChat();
    assert.equal(sent.thread.id, target);
    assert.equal(sent.runs.filter((run) => run.trigger === "a2a").length, 1);
    const [message, ...duplicates] = sent.messages.filter((entry) => contains([entry], payload));
    assert.equal(duplicates.length, 0);
    assert.ok(message?.author.kind === "agent" && message.author.from_home);
    assert.equal(message.author.id, "superagent");
    const returned = await active.settle(home);
    assert.equal(returned.runs.filter((run) => run.trigger === "a2a_result").length, 1);
    const [response, ...extraReplies] = returned.messages.filter((entry) => contains([entry], reply));
    assert.equal(extraReplies.length, 0);
    assert.ok(response?.author.kind === "agent" && response.author.from_session);
    assert.equal(response.author.id, agent.id);
    assert.equal(
      (await active.client.call("threads.list", { project_id: project.id, include_subthreads: true })).threads.length,
      1,
    );
  } finally {
    await stop();
    await first.cleanup();
  }
});
