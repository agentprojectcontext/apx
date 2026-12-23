// A hat over a session another agent app works in: its own tools answer to the hat too (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import { codexWrites } from "../harness/codex.ts";
import type { Harness } from "../harness/index.ts";
import { tempDir } from "../testkit/platform.ts";
import { hatsProject } from "./hats.test-support.ts";
import { inputOrEnd, texts } from "./testkit.ts";

type Ask = { kind: string; command?: string; path?: string };

// "probe [...]" asks the core about each of its own tool calls, as Claude Code's canUseTool does.
const claude: Harness = {
  id: "claude",
  async run(io) {
    seen = String(codexWrites(io, { reach: "all", forOwner: true }));
    searches = io.heldBack?.("web") !== true;
    const asked = JSON.parse(/probe (\[.*\])/.exec(String(io.input.content))?.[1] ?? "[]") as Ask[];
    const said: boolean[] = [];
    for (const [i, a] of asked.entries())
      said.push(await io.approve({ callId: `${io.run.id}-p${i}`, title: a.kind, kind: a.kind as never, input: a }));
    return { text: JSON.stringify(said), model: "claude/model", sessionId: "probe" };
  },
};

let h: Awaited<ReturnType<typeof hatsProject>>;
let chat = "";
/** Whether Codex would write in the last turn (codexWrites): as it is asked at the start of each. */
let seen = "";
/** Whether it would let Codex search the web. */
let searches = false;
beforeEach(async () => {
  h = await hatsProject({ harnesses: { claude } });
  await h.apply();
  chat = (
    await h.call("threads.create", {
      kind: "code",
      agent_id: SUPER_AGENT_ID,
      project_id: h.project,
      engine: "claude",
      write: "auto",
    })
  ).id;
  await h.call("threads.hat", { thread: chat, hat: h.writer });
});
afterEach(() => h.close());

const change = (fields: Partial<AgentRecord>) =>
  h.store.agents.upsert({ ...(h.store.agents.get(h.writer) as AgentRecord), ...fields });

/** Asks for one call: whether the owner was asked, and what the other app heard. */
async function probe(ask: Ask, answer: { decision: "approve" | "deny"; scope?: "always" } = { decision: "deny" }) {
  await h.call("threads.send", { thread: chat, text: `probe ${JSON.stringify([ask])}` });
  const card = await inputOrEnd(h.env.client, chat);
  if (card) await h.call("runs.respond", { input: card.id, ...answer });
  return { card, said: texts((await h.env.settle(chat)).messages).at(-1) };
}

test("a folder opened for good on a hat's card is the hat's, not the agent's", async () => {
  await using away = tempDir("apx-away-");
  change({ autonomy: "accept_edits" });
  const edit = { kind: "edit", path: path.join(away.path, "page.txt") };
  const first = await probe(edit, { decision: "approve", scope: "always" });
  assert.deepEqual(first.card?.folders, [away.path]);
  assert.deepEqual(h.store.approvals.writeFolders(h.writer), [away.path]);
  assert.deepEqual(h.store.approvals.writeFolders(SUPER_AGENT_ID), []);
  const again = await probe(edit);
  assert.deepEqual([again.card, again.said], [undefined, "[true]"], "it answers for the hat");
});

test("another app's own tools are held to the hat's list as ours are", async () => {
  const edit = { kind: "edit", path: path.join(h.root, "page.txt") };
  const command = { kind: "execute", command: "touch made.txt" };
  assert.equal((await probe(edit)).said, "[true]", "a hat with no list says nothing of tools");
  change({ tools: ["file_read"] });
  for (const ask of [edit, command, { kind: "fetch" }, { kind: "delete" }]) {
    const { card, said } = await probe(ask);
    assert.ok(card, `${ask.kind} asks`);
    assert.equal(said, "[false]", ask.kind);
  }
  const read = await probe({ kind: "read", path: path.join(h.root, "AGENTS.md") });
  assert.deepEqual([read.card, read.said], [undefined, "[true]"]);
  assert.equal((await probe(edit, { decision: "approve" })).said, "[true]", "the owner lets it");
  change({ tools: ["file_read", "files"] });
  assert.equal((await probe(edit)).said, "[true]");
  assert.ok((await probe(command)).card, "commands are still not its own");
});

test("in Total, another app's edit of agent files or APX command still asks with a hat on", async () => {
  change({ autonomy: "total" });
  for (const ask of [
    { kind: "edit", path: path.join(h.root, ".apx/agents/writer.md") },
    { kind: "execute", command: "apx send superagent hello" },
  ]) {
    const { card, said } = await probe(ask);
    assert.ok(card, ask.kind);
    assert.equal(said, "[false]");
  }
});

test("an engine that never asks only reads under a hat whose list leaves changes out", async () => {
  const writes = async () => {
    await h.send(chat, "Hello");
    return seen === "true";
  };
  assert.equal(await writes(), true);
  change({ tools: ["file_read"] });
  assert.equal(await writes(), false);
  change({ tools: ["files"] });
  assert.equal(await writes(), false, "it runs commands with no say of ours");
  change({ tools: ["files", "shell"] });
  assert.equal(await writes(), true);
});

test("a hat's list decides whether an app that cannot ask searches the web", async () => {
  const command = { kind: "execute", command: "touch made.txt" };
  const under = async (tools: string[] | undefined) => {
    change({ autonomy: "total", tools });
    await probe(command);
    return searches;
  };
  assert.deepEqual(
    [await under(undefined), await under(["file_read"]), await under(["web_search"])],
    [true, false, true],
  );
});
