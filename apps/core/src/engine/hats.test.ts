// The one agent of a project working with a hat on: it follows it, and it only ever asks more (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { Autonomy, SUPER_AGENT_ID } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { asCall, hatsProject } from "./hats.test-support.ts";
import { hatsOver } from "./hats.ts";
import { inputOrEnd, texts } from "./testkit.ts";

let h: Awaited<ReturnType<typeof hatsProject>>;
before(async () => {
  h = await hatsProject();
  await h.apply();
});
after(() => h.close());

/** What the model was sent as the last thing said, whole. */
const lastInput = () => String(h.llm.calls.at(-1)?.messages.findLast((m) => m.role === "user")?.content);
const answered = (t: { messages: Parameters<typeof texts>[0] }) => texts(t.messages).at(-1) ?? "";
const write = (name: string) => asCall("file_write", { path: name, content: "x" });
const exists = (name: string) => fs.existsSync(path.join(h.root, name));
const hatOf = (thread: string) => h.store.threads.context(thread).hat;

/** The owner says something that calls a tool: the card it raises, declined, or that it ran. */
async function tries(thread: string, text: string): Promise<"asked" | "ran" | "refused"> {
  await h.call("threads.send", { thread, text });
  const input = await inputOrEnd(h.env.client, thread);
  if (input) await h.call("runs.respond", { input: input.id, decision: "deny" });
  const done = await h.env.settle(thread);
  return input ? "asked" : /done: (refused|not run|.*is not for the hat)/.test(answered(done)) ? "refused" : "ran";
}

test("naming a hat puts it on the chat and its instructions come in once, as the project's text", async () => {
  const thread = await h.chat();
  await h.send(thread, "Hello");
  assert.doesNotMatch(lastInput(), /\[hat\]/);
  await h.send(thread, "@writer draft the page");
  assert.match(lastInput(), /\[hat\]\n[\s\S]*Write in short sentences\./);
  assert.match(lastInput(), /grants nothing/);
  assert.equal((await h.call("threads.get", { thread })).thread.hat, h.writer);
  await h.send(thread, "And the footer");
  assert.doesNotMatch(lastInput(), /\[hat\]/, "said once while it stays in view");
  assert.equal(hatOf(thread), h.writer, "it stays on");
  const { runs } = await h.call("threads.get", { thread });
  assert.deepEqual([...new Set(runs.map((r) => r.agent_id))], [SUPER_AGENT_ID], "no turn is the hat's own");
  const self = h.store.agents.get(SUPER_AGENT_ID)?.name;
  await h.send(thread, `@${self}`);
  assert.equal(hatOf(thread), undefined);
  assert.match(lastInput(), /no longer applies: hat/);
});

test("the system prompt is the same with a hat on, and lists the hats only where the project has them", async () => {
  const system = () => String(h.llm.calls.at(-1)?.messages[0]?.content);
  const thread = await h.chat();
  await h.send(thread, "Hello");
  const plain = system();
  assert.match(plain, /## Hats\n[^\n]*hat:<name>[^\n]*\n- reviewer: Checks the copy\n- writer: Writes the copy/);
  assert.doesNotMatch(plain, /Write in short sentences/);
  await h.send(thread, "@writer again");
  const steady = (prompt: string) => prompt.replace(/## Permission mode[\s\S]*?\n\n/, "");
  assert.equal(steady(system()), steady(plain), "only the mode it now works in is said again");
  const other = await h.register("Northwind", { clerk: "---\nname: Clerk\nrole: Files\n---\n\nFile it.\n" });
  await h.send(await h.chat(other.project), "Hello");
  assert.doesNotMatch(system(), /## Hats/);
});

test("a read-only agent is a read-only hat, whatever mode the agent wearing it has", async () => {
  const thread = await h.chat();
  assert.equal(await tries(thread, write("free.txt")), "ran");
  assert.ok(exists("free.txt"));
  assert.equal(await tries(thread, `@reviewer ${write("held.txt")}`), "refused");
  assert.ok(!exists("held.txt"));
  assert.equal(await tries(thread, write("still.txt")), "refused", "and on the next message");
  assert.ok(!exists("still.txt"));
});

test("an always yes the agent holds does not answer for its hat, nor the hat's for the agent", async () => {
  const { store } = h;
  const chat = await h.chat();
  await h.call("threads.hat", { thread: chat, hat: "writer" });
  store.agents.upsert({ ...(store.agents.get(h.writer) as AgentRecord), autonomy: "manual" });
  try {
    assert.equal(await tries(chat, write("one.txt")), "asked");
    await h.call("threads.send", { thread: chat, text: write("two.txt") });
    const input = await inputOrEnd(h.env.client, chat);
    assert.ok(input);
    await h.call("runs.respond", { input: input.id, decision: "approve", scope: "always" });
    await h.env.settle(chat);
    assert.ok(exists("two.txt"));
    const holders = store.approvals.list().filter((g) => g.scope === "always" && g.agent_id);
    assert.deepEqual(
      holders.map((g) => g.agent_id),
      [h.writer],
      "only the hat asked: the agent, on Total, did not",
    );
    assert.equal(await tries(chat, write("three.txt")), "ran");
    const target = holders[0];
    assert.ok(target);
    store.approvals.revokeAgent(target.key, h.writer);
    store.approvals.grant({ ...target, permanent: true }, "always", chat, SUPER_AGENT_ID);
    assert.equal(await tries(chat, write("four.txt")), "asked", "the agent's own yes is not the hat's");
    store.approvals.revokeAgent(target.key, SUPER_AGENT_ID);
  } finally {
    store.agents.upsert({ ...(store.agents.get(h.writer) as AgentRecord), autonomy: undefined });
  }
});

test("a hat never asks less than the agent alone, nor than the agent it was, in any pair of modes", async () => {
  const { store } = h;
  const { createPermissions } = await import("./permissions.ts");
  const { hatSays, limitsOf, strictest } = await import("../tools/hat-policy.ts");
  const { authorize, modeOf, withProjectAutonomy } = await import("../tools/policy.ts");
  const permissions = createPermissions({ store, home: h.env.home });
  const chat = await h.chat();
  await h.call("threads.hat", { thread: chat, hat: "writer" });
  const self = store.agents.get(SUPER_AGENT_ID) as AgentRecord;
  const hat = store.agents.get(h.writer) as AgentRecord;
  const levels = ["never", "untrusted", "ask", "always"] as const;
  const effects = ["none", "local", "external"] as const;
  const rank = { allow: 0, confirm: 1, deny: 2 };
  const rules: Array<AgentRecord["rules"]> = [
    undefined,
    { write: "off" },
    { outside: "ask" },
    { write: "auto", outside: "auto", irreversible: "auto" },
  ];
  let compared = 0;
  for (const mine of Autonomy.options)
    for (const its of Autonomy.options)
      for (const own of rules)
        for (const worn of rules) {
          store.agents.upsert({ ...self, autonomy: mine, rules: own });
          store.agents.upsert({ ...hat, autonomy: its, rules: worn });
          const alone = withProjectAutonomy(store, store.agents.get(SUPER_AGENT_ID) as AgentRecord);
          const was = withProjectAutonomy(store, store.agents.get(h.writer) as AgentRecord);
          const now = permissions.agentIn(store.agents.get(SUPER_AGENT_ID) as AgentRecord, chat);
          for (const name of ["file_write", "shell", "file_read"])
            for (const effect of effects)
              for (const level of levels)
                for (const outside of [false, true]) {
                  const tool = { name, effect, confirm: () => level } as never;
                  const as = (a: AgentRecord) => rank[authorize(tool, {}, a, outside, level).kind];
                  const worn =
                    rank[
                      strictest(
                        limitsOf(now).map((l) =>
                          strictest([
                            authorize(tool, {}, l, outside, level),
                            hatSays(tool, {}, l, { known: [name], walled: false, agent: SUPER_AGENT_ID }),
                          ]),
                        ),
                      ).kind
                    ];
                  assert.ok(worn >= Math.max(as(alone), as(was)), `${name} ${effect} ${level} ${mine} ${its}`);
                  // What a part of the core that reads only the acting agent's mode and rules goes by.
                  assert.ok(as(now) >= Math.max(as(alone), as(was)), `${modeOf(now)} ${name} ${level} ${mine} ${its}`);
                  compared++;
                }
        }
  store.agents.upsert(self);
  store.agents.upsert(hat);
  assert.ok(compared > 10_000);
});

test("a tool the agent's instructions did not name asks with its hat on, and the super-agent's own are refused", async () => {
  const { hatSays } = await import("../tools/hat-policy.ts");
  const hat = { ...(h.store.agents.get(h.writer) as AgentRecord), tools: ["file_read", "file_write"] };
  const known = ["file_read", "file_write", "shell", "agent_set"];
  const says = (name: string, effect: "none" | "local", tools = hat.tools, walled = false) =>
    hatSays({ name, effect } as never, {}, { ...hat, tools }, { known, walled, agent: SUPER_AGENT_ID }).kind;
  assert.equal(says("file_write", "local"), "allow");
  assert.equal(says("shell", "local"), "confirm");
  assert.equal(says("shell", "none"), "allow", "it may still look");
  assert.equal(says("shell", "local", hat.tools, true), "deny", "outside the owner's work the list is a wall");
  assert.equal(says("agent_set", "local"), "deny");
  assert.equal(says("agent_set", "local", []), "deny");
  assert.equal(says("shell", "local", ["no_such_tool"]), "allow", "a list that names nothing says nothing");
});

test("the agent puts one hat on for its turn, which holds from its next call, and never a second", async () => {
  const thread = await h.chat();
  const first = await h.send(thread, asCall("load_skill", { name: "hat:reviewer" }));
  assert.match(answered(first), /Only read and report\.[\s\S]*until this turn ends/);
  assert.equal(hatOf(thread), undefined);
  assert.deepEqual(hatsOver(h.store, thread), [], "it is off once the turn ends");

  const run = first.runs[0];
  assert.ok(run);
  h.store.threads.mergeContext(thread, { hat: h.writer });
  const second = await h.send(thread, asCall("load_skill", { name: "hat:reviewer" }));
  assert.match(answered(second), /you have the hat Writer on/);
  assert.match(
    answered(await h.send(thread, asCall("load_skill", { name: "hat:nobody" }))),
    /no.*hat nobody|not.*nobody/i,
  );
});

test("a hat put on part way through a turn holds the calls after it", async () => {
  const calls = [asCall("load_skill", { name: "hat:reviewer" }), write("midway.txt")];
  const { callTool, say, scriptedLlm } = await import("./testkit.ts");
  let i = 0;
  const own = await hatsProject({
    llm: scriptedLlm((req) => {
      const next = calls[i++];
      if (!next) return say(`done: ${String(req.messages.at(-1)?.content)}`);
      const { name, args } = JSON.parse(next) as { name: string; args: object };
      return callTool(`c${i}`, name, args);
    }),
  });
  try {
    await own.apply();
    const end = await own.send(await own.chat(), "Go");
    assert.match(answered(end), /done: (refused|not run)/);
    assert.ok(!fs.existsSync(path.join(own.root, "midway.txt")));
  } finally {
    await own.close();
  }
});

test("a hat hands no work to an agent that is a hat", async () => {
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "writer" });
  assert.match(answered(await h.send(thread, asCall("delegate", { agent: "reviewer", task: "Check it" }))), /is a hat/);
  const run = (await h.call("threads.get", { thread })).runs[0];
  assert.ok(run);
  await assert.rejects(
    h.callAs("tasks.create", { title: "Check", description: "Check it", assignee: h.reviewer, project: h.project }, {
      actor: "agent",
      agent: { id: SUPER_AGENT_ID, run_id: run.id, thread_id: thread },
    } as never),
    /no other hat/,
  );
});

test("a helper asked with a hat on works under it, in a session apart, also after the hat is off", async () => {
  h.store.agents.upsert({
    id: "vera",
    name: "Vera",
    role: "Helper",
    kind: "agent",
    browser_profile: "shared",
    autonomy: "total",
  });
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "reviewer" });
  await h.call("threads.send", { thread, text: asCall("delegate", { agent: "vera", task: write("helper.txt") }) });
  const input = await inputOrEnd(h.env.client, thread);
  assert.equal(input?.tool, "delegate", "a tool its instructions did not name waits for the owner");
  await h.call("runs.respond", { input: input.id, decision: "approve" });
  await h.env.settle(thread);
  const [sub] = h.store.threads.sessions(thread);
  assert.ok(sub);
  await h.env.settle(sub.id);
  assert.ok(!exists("helper.txt"));
  await h.call("threads.hat", { thread, hat: null });
  assert.deepEqual(
    hatsOver(h.store, sub.id).map((x) => x.id),
    [h.reviewer],
  );
  await h.send(thread, asCall("delegate", { agent: "vera", task: "Go on" }));
  const all = h.store.threads.sessions(thread);
  assert.equal(all.length, 2, "without the hat it is another session");
});

test("a chat at work keeps its hat until its turn ends", async () => {
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "writer" });
  h.store.agents.upsert({ ...(h.store.agents.get(h.writer) as AgentRecord), autonomy: "manual" });
  try {
    await h.call("threads.send", { thread, text: write("busy.txt") });
    const input = await inputOrEnd(h.env.client, thread);
    assert.ok(input);
    await assert.rejects(h.call("threads.hat", { thread, hat: null }), /at work/);
    await h.call("runs.respond", { input: input.id, decision: "deny" });
    await h.env.settle(thread);
  } finally {
    h.store.agents.upsert({ ...(h.store.agents.get(h.writer) as AgentRecord), autonomy: undefined });
  }
  assert.deepEqual(await h.call("threads.hat", { thread, hat: null }), {});
});

test("words that only quote a name from outside put no hat on", async () => {
  const home = (await h.call("threads.list", {})).threads.find((t) => t.kind === "home");
  assert.ok(home);
  await h.send(home.id, "@writer are you there?");
  assert.equal(hatOf(home.id), undefined, "Home is no project's chat");
  const thread = await h.chat();
  await h.callAs("threads.send", { thread, text: "@reviewer look", mode: "queue" }, { actor: "agent" });
  await h.env.settle(thread);
  assert.equal(hatOf(thread), undefined, "nor does an outside agent's text");
});

test("a routine runs as the super-agent with its hat on, never looser than the hat", async () => {
  const routine = await h.call("routines.set", {
    name: "Nightly check",
    agent: h.reviewer,
    project: h.project,
    schedule: { kind: "every", minutes: 600 },
    prompt: write("routine.txt"),
    autonomy: "total",
    enabled: true,
  });
  assert.equal(routine.agent_id, h.reviewer, "it still points at the agent it was given to");
  const run = await h.call("routines.run", { routine: routine.id });
  const done = await h.env.settle(run.thread_id);
  assert.equal(done.runs[0]?.agent_id, SUPER_AGENT_ID);
  assert.equal(hatOf(run.thread_id), h.reviewer);
  assert.ok(!exists("routine.txt"), "read-only stays read-only");
});

test("a task named for a hat is worked with it on, and the task says so", async () => {
  const task = await h.call("tasks.create", {
    title: "Home page",
    description: write("task.txt"),
    assignee: h.reviewer,
    project: h.project,
  });
  assert.deepEqual([task.assignee, task.hat], [SUPER_AGENT_ID, h.reviewer]);
  const session = h.store.threads.byTask(task.id).at(-1);
  assert.ok(session);
  await h.env.settle(session.id);
  assert.equal(hatOf(session.id), h.reviewer);
  assert.ok(!exists("task.txt"));
  await h.call("threads.hat", { thread: session.id, hat: "writer" });
  assert.equal(h.store.tasks.get(task.id)?.hat, h.writer);
  assert.equal((await h.call("tasks.get", { task: task.id })).primary_session?.id, session.id);
});

test("work the agent gives itself with a hat on keeps the hat", async () => {
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "writer" });
  const run = (await h.send(thread, "Hello")).runs[0];
  assert.ok(run);
  const task = (await h.callAs("tasks.create", { title: "Later", assignee: SUPER_AGENT_ID, project: h.project }, {
    actor: "agent",
    agent: { id: SUPER_AGENT_ID, run_id: run.id, thread_id: thread },
  } as never)) as { hat?: string };
  assert.equal(task.hat, h.writer);
});

test("a note learned with a hat on is the project's and says which hat", async () => {
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "writer" });
  await h.send(thread, asCall("remember", { text: "Headlines stay under six words", scope: "project" }));
  const note = h.store.memories.list({ project_id: h.project, limit: 50 }).find((m) => m.text.includes("six words"));
  assert.deepEqual([note?.scope, note?.project_id, note?.hat], ["project", h.project, h.writer]);
  assert.match(
    answered(await h.send(thread, asCall("recall", { query: "Headlines words" }))),
    new RegExp(`hat ${h.writer}`),
  );
});

test("its preferred model runs only when the owner's settings use it", async () => {
  const thread = await h.chat();
  await h.call("threads.hat", { thread, hat: "writer" });
  await h.send(thread, "Hello");
  assert.deepEqual(h.llm.calls.at(-1)?.models, ["fake/fake-1"]);
  assert.equal(
    (await h.call("projects.hats", { project: h.project })).hats.find((x) => x.id === h.writer)?.model_used,
    false,
  );
  h.store.settings.write("model_router", { rules: [], chain: ["fake/fake-2"] });
  try {
    await h.send(thread, "Again");
    assert.equal(h.llm.calls.at(-1)?.models[0], "fake/fake-2");
  } finally {
    h.store.settings.write("model_router", { rules: [], chain: [] });
  }
});

test("the apps are told when a chat's hat changes, with nothing else going on there", async () => {
  const thread = await h.chat();
  const told: Array<string | undefined> = [];
  h.env.core.bus.on((e) => {
    if (e.type === "thread.updated" && e.thread.id === thread) told.push(e.thread.hat);
  });
  await h.call("threads.hat", { thread, hat: "writer" });
  await h.call("threads.hat", { thread, hat: null });
  assert.deepEqual(told, [h.writer, undefined]);
});

test("a project that has not switched works as before: its agents answer, and nothing speaks of hats", async () => {
  const other = await h.register("Contoso", { clerk: "---\nname: Clerk\nrole: Files\n---\n\nFile it.\n" });
  const clerk = h.store.agents.list().find((a) => a.project_id === other.project);
  assert.ok(clerk);
  const thread = await h.chat(other.project, clerk.id);
  const done = await h.send(thread, "@writer hello");
  assert.equal(done.runs[0]?.agent_id, clerk.id);
  assert.equal(hatOf(thread), undefined);
  assert.doesNotMatch(JSON.stringify(h.llm.calls.at(-1)?.messages), /\bhats?\b/i);
  await assert.rejects(h.call("threads.hat", { thread: await h.chat(other.project), hat: "writer" }), /no hats/);
});
