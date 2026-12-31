// A project with a lead and two more agents, for the tests of one agent with hats (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { APX_DIR } from "../apc/folder.ts";
import type { CallContext } from "../rpc/context.ts";
import { tempDir } from "../testkit/platform.ts";
import { callTool, say, scriptedLlm, startCore, unasked } from "./testkit.ts";

/** Runs the call a message names (`{"name": …, "args": …}`), then says what the tool answered. */
const callingLlm = () => {
  /** Calls the model makes on its own, each once and in order, whatever the message says. */
  type Call = { name: string; args: object };
  const own: { next?: Call | Call[] | undefined } = {};
  const llm = scriptedLlm((req, { said, afterTool }) => {
    const [call, ...rest] = [own.next ?? []].flat();
    own.next = rest;
    if (call) return unasked("own", call.name, call.args);
    if (afterTool) return say(`done: ${String(req.messages.at(-1)?.content)}`);
    const at = said.indexOf('{"name"');
    if (at < 0) return say("ok");
    const { name, args } = JSON.parse(said.slice(at, said.lastIndexOf("}") + 1)) as { name: string; args: object };
    return callTool("c1", name, args);
  });
  return Object.assign(own, llm);
};

export const TEAM = {
  lead: "---\nname: Rosa\nrole: Runs the project\norchestrator: true\nautonomy: total\n---\n\nYou look after the page.\n",
  writer:
    "---\nname: Writer\nrole: Writes the copy\nskills: [house-style]\nmodel: fake:fake-2\n---\n\nWrite in short sentences.\n",
  reviewer:
    "---\nname: Reviewer\nrole: Checks the copy\nautonomy: plan\ntools: [file_read]\n---\n\nOnly read and report.\n",
};

export async function hatsProject(o: Partial<Parameters<typeof startCore>[0]> = {}) {
  const tmp = tempDir("apx-hats-");
  const llm = callingLlm();
  const env = await startCore({ llm, superAgentAutonomy: "total", ...o });
  const register = async (name: string, team: Record<string, string>) => {
    const root = path.join(tmp.path, name);
    fs.mkdirSync(path.join(root, APX_DIR, "agents"), { recursive: true });
    fs.writeFileSync(path.join(root, APX_DIR, "project.json"), JSON.stringify({ name }));
    fs.writeFileSync(path.join(root, "AGENTS.md"), `# ${name}\n`);
    for (const [slug, text] of Object.entries(team))
      fs.writeFileSync(path.join(root, APX_DIR, "agents", `${slug}.md`), text);
    const { project } = await env.client.call("projects.register", { path: root });
    return { root, project: project.id };
  };
  const acme = await register("Acme", TEAM);
  const { store } = env.core;
  /** A connection of its own to the same store, to read rows as they are and to break a write on purpose. */
  const db = new DatabaseSync(path.join(env.home, "apx.db"));
  const idOf = (slug: string) => {
    const found = [...store.agents.list(), ...store.agents.hats([acme.project])].find(
      (a) => a.slug === slug && a.project_id === acme.project,
    );
    assert.ok(found, slug);
    return found.id;
  };
  return {
    env,
    llm,
    store,
    db,
    call: env.client.call.bind(env.client),
    ...acme,
    lead: idOf("lead"),
    writer: idOf("writer"),
    reviewer: idOf("reviewer"),
    register,
    /** A method called as someone else (an agent's turn, an outside app): what the router answers, or its refusal. */
    async callAs(method: string, params: unknown, ctx: Partial<CallContext>) {
      const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
      const out = await env.core.dispatch(method, params, { actor: "human", log, ...ctx } as CallContext, randomUUID());
      if (!out.ok) throw new Error(`${out.error.code}: ${out.error.message}`);
      return out.result;
    },
    /** Applies the switch as the owner does: read it, then say yes to what they read. */
    async apply(project = acme.project) {
      const { id, revision, agent } = await env.client.call("projects.hats_preview", { project });
      return env.client.call("projects.hats_apply", { project, agent: agent?.id ?? "", id, revision });
    },
    chat: async (project_id = acme.project, agent_id = idOf("lead")) =>
      (await env.client.call("threads.create", { kind: "loose", agent_id, project_id })).id,
    /** The owner writes and the turn ends. */
    async send(thread: string, text: string) {
      await env.client.call("threads.send", { thread, text });
      return env.settle(thread);
    },
    async close() {
      db.close();
      await env.core.close();
      await env.cleanup();
      await tmp.remove();
    },
  };
}

export const asCall = (name: string, args: object = {}) => JSON.stringify({ name, args });
