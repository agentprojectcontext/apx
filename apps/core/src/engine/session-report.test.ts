// Work that left Home comes back as a notice in the super-agent's words, with no turn in Home: a session of the
// owner's once its first turn ends, a task given from Home once it closes (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Part } from "@apx/protocol";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Harness } from "../harness/index.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

let project = "";
let release = () => {};
/** What the super-agent starts for each thing the owner says. */
const starts: Record<string, () => [string, Record<string, unknown>]> = {
  "start a new session of yours for the trip": () => [
    "start_session",
    { owner: true, task: "Plan the trip\nFlights and hotel for March." },
  ],
  "start a new session of yours that fails": () => ["start_session", { owner: true, task: "Broken plan\nfail-this" }],
  "start a new session of yours that waits": () => ["start_session", { owner: true, task: "Long plan\nwait-this" }],
  "start a new session with claude for the review": () => [
    "start_session",
    { owner: true, engine: "claude", project, task: "Review the login change" },
  ],
  "delegalo a una sesión de claude para revisar": () => [
    "start_session",
    { engine: "claude", project, task: "Review the signup change" },
  ],
  "pasalo a una tarea del proyecto para Vera: los reportes": () => [
    "task_create",
    {
      title: "Fix the reports",
      description: "Totals are off.",
      goal: "Totals add up",
      project,
      assignee: "vera",
    },
  ],
};

const llm = scriptedLlm(async (req, { system, said, afterTool }) => {
  if (system.startsWith("You are Vera")) {
    if (afterTool) return say("Shipped: totals add up now.");
    const task = /Task (task_\w+):/.exec(JSON.stringify(req.messages))?.[1] ?? "";
    return callTool("v", "task_close", { task, state: "done", note: "all checks green" });
  }
  if (said.includes("<agent_message")) {
    if (said.includes("fail-this")) throw new Error("the provider is down");
    if (said.includes("wait-this")) await new Promise<void>((resolve) => (release = resolve));
    return say("Flights booked on the 3rd; the hotel is next.");
  }
  if (said.includes("<task_result")) return say("Vera finished it.");
  if (said.includes("<delegation_result")) return say("The review is in.");
  if (afterTool) return say("On it.");
  const start = starts[said.trim()];
  if (start) return callTool("s", ...start());
  return say("Ok.");
});

const claude: Harness = {
  id: "claude",
  async run() {
    return { text: "review complete", model: "claude/effective-model" };
  },
};

let env: Awaited<ReturnType<typeof startCore>>;
const repo = tempDir("apx-session-report-");
before(async () => {
  env = await startCore({ llm, harnesses: { claude } });
  project = (await env.client.call("projects.register", { path: repo.path, init: true })).project.id;
});
after(async () => {
  release();
  await env.core.close();
  await env.cleanup();
  await repo.remove();
});

const homeRuns = () => env.core.store.runs.list(HOME_THREAD_ID, 1000).length;
const homeMessages = () => env.core.store.messages.list(HOME_THREAD_ID, 1000);
const cardOf = (parts: Part[], thread: string) =>
  parts.find((p): p is Extract<Part, { type: "subthread" }> => p.type === "subthread" && p.thread_id === thread);
/** APX's notices in Home about a session: messages of no turn that carry its card. */
const noticesFor = (session: string) => homeMessages().filter((m) => !m.run_id && cardOf(m.parts, session));
const lineOf = (parts: Part[] = []) => parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

/** The owner's words in a chat; the session or tool result its turn started. */
async function ask(text: string, thread = HOME_THREAD_ID) {
  const sent = await env.client.call("threads.send", { thread, text });
  await waitFor(() => Boolean(env.core.store.runs.get(sent.run.id)?.ended_at), `turn for "${text}"`);
  const step = env.core.store.runs
    .steps(sent.run.id)
    .find((s) => s.tool === "start_session" || s.tool === "task_create");
  return { run: sent.run.id, result: step?.result ?? "" };
}

/** Waits for the session's runs to end, then for nothing more to arrive. */
async function settled(thread: string) {
  await env.settle(thread);
  await new Promise((r) => setTimeout(r, 300));
  return env.settle(thread);
}

test("a session of the owner's tells Home its first result as the super-agent's words, and no turn runs in Home", async () => {
  const runs = homeRuns() + 1;
  const { run, result } = await ask("start a new session of yours for the trip");
  const session = (JSON.parse(result) as { thread: string }).thread;
  await settled(session);
  const notice = await waitFor(() => noticesFor(session)[0], "the notice in Home");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(homeRuns(), runs, "no turn in Home");
  assert.equal(notice.author.kind === "agent" && notice.author.id, "superagent");
  assert.match(lineOf(notice.parts), /terminó la primera parte de «Plan the trip»\. Sigue en su sesión\./);
  const told = cardOf(notice.parts, session);
  assert.equal(told?.state, "completed");
  assert.match(told?.summary ?? "", /Flights booked/);
  // The card of the turn that opened it settles by itself.
  const opened = env.core.store.messages
    .ofRun(HOME_THREAD_ID, run)
    .flatMap((m) => m.parts)
    .find((p) => p.type === "subthread" && p.thread_id === session);
  assert.equal(opened?.type === "subthread" && opened.state, "completed");
  assert.match(opened?.type === "subthread" ? (opened.summary ?? "") : "", /Flights booked/);
  // The super-agent's history keeps what happened, as an observation, and what it said.
  const log = env.core.store.modelLog
    .list(HOME_THREAD_ID)
    .map((e) => String((e.item as { content?: unknown }).content));
  assert.ok(
    log.some(
      (c) => c.includes(`<system_note>`) && c.includes(session) && c.includes("nothing is expected of you here"),
    ),
  );
  assert.ok(log.some((c) => c.includes("Sigue en su sesión.") && c.includes("Flights booked")));
  // The owner's next turn in the session tells no one.
  await env.client.call("threads.send", { thread: session, text: "and the hotel?" });
  await settled(session);
  assert.equal(noticesFor(session).length, 1, "only the first result is told");
  assert.equal(homeRuns(), runs);
});

test("a session whose first turn fails tells Home why; a canceled one tells no one", async () => {
  const runs = homeRuns() + 1;
  const failed = (JSON.parse((await ask("start a new session of yours that fails")).result) as { thread: string })
    .thread;
  await settled(failed);
  const notice = await waitFor(() => noticesFor(failed)[0], "the failure in Home");
  assert.match(lineOf(notice.parts), /no pudo terminar «Broken plan»/);
  assert.equal(cardOf(notice.parts, failed)?.state, "failed");
  assert.equal(homeRuns(), runs);

  const waiting = (JSON.parse((await ask("start a new session of yours that waits")).result) as { thread: string })
    .thread;
  await waitFor(() => env.core.store.runs.list(waiting).some((r) => r.state === "working"), "the session works");
  await env.client.call("threads.cancel", { thread: waiting });
  release();
  await settled(waiting);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(noticesFor(waiting).length, 0, "a canceled session tells no one");
  assert.equal(homeRuns(), runs + 1, "only the owner's own turn ran in Home");
});

test("an engine session opened for the owner is told the same way, with no turn in Home", async () => {
  const runs = homeRuns() + 1;
  const session = (
    JSON.parse((await ask("start a new session with claude for the review")).result) as { thread: string }
  ).thread;
  await settled(session);
  const notice = await waitFor(() => noticesFor(session)[0], "the notice in Home");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(homeRuns(), runs, "no a2a_result turn in Home");
  assert.match(lineOf(notice.parts), /Claude Code terminó la primera parte de «Review the login change»/);
  const told = cardOf(notice.parts, session);
  assert.equal(told?.engine, "claude");
  assert.match(told?.summary ?? "", /review complete/);
});

test("an ordinary delegation still wakes the chat that asked for it", async () => {
  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", project_id: project });
  const helper = (
    JSON.parse((await ask("delegalo a una sesión de claude para revisar", chat.id)).result) as {
      thread: string;
    }
  ).thread;
  await settled(helper);
  await waitFor(
    () => env.core.store.runs.list(chat.id).some((r) => r.input?.origin.kind === "delegation_result" && r.ended_at),
    "the caller hears the result in a turn",
  );
});

test("a task given from Home is told there when it closes, with no turn; one given in a project's chat keeps its turn", async () => {
  const runs = homeRuns();
  const before = homeMessages().length;
  const { result } = await ask("pasalo a una tarea del proyecto para Vera: los reportes");
  const task = /created (task_\w+)/.exec(result)?.[1] ?? "";
  assert.ok(task, result);
  await waitFor(() => env.core.store.tasks.get(task)?.state === "done", "Vera closes it");
  await waitFor(
    () =>
      homeMessages()
        .slice(before)
        .some((m) => m.parts.some((p) => p.type === "text" && p.text.includes("Vera terminó la tarea"))),
    "the notice in Home",
  );
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(homeRuns(), runs + 1, "only the owner's own turn ran in Home");
  assert.ok(
    !env.core.store.runs.list(HOME_THREAD_ID).some((r) => r.input?.origin.kind === "task_result"),
    "no task_result turn, so no delivery check",
  );
  const notice = homeMessages().at(-1);
  const text = notice?.parts.find((p) => p.type === "text");
  assert.match(text?.type === "text" ? text.text : "", new RegExp(`apx:tasks/${task}`));

  const chat = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", project_id: project });
  const other = /created (task_\w+)/.exec(
    (await ask("pasalo a una tarea del proyecto para Vera: los reportes", chat.id)).result,
  )?.[1];
  await waitFor(() => Boolean(other && env.core.store.tasks.get(other)?.state === "done"), "Vera closes the other");
  await waitFor(
    () => env.core.store.runs.list(chat.id).some((r) => r.input?.origin.kind === "task_result" && r.ended_at),
    "the project's chat gets its task_result turn",
  );
});
