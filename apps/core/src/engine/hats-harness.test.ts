// A hat over a session another agent app works in: its own tools answer to the hat too (DECISIONS.md#d-322).
import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SUPER_AGENT_ID } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import type { Harness } from "../harness/index.ts";
import { tempDir } from "../testkit/platform.ts";
import { hatsProject } from "./hats.test-support.ts";
import { inputOrEnd, texts } from "./testkit.ts";

type Ask = { kind: string; command?: string; path?: string };

// "probe [...]" asks the core about each of its own tool calls, as Claude Code's canUseTool does.
const claude: Harness = {
  id: "claude",
  async run(io) {
    const asked = JSON.parse(/probe (\[.*\])/.exec(String(io.input.content))?.[1] ?? "[]") as Ask[];
    const said: boolean[] = [];
    for (const [i, a] of asked.entries())
      said.push(await io.approve({ callId: `${io.run.id}-p${i}`, title: a.kind, kind: a.kind as never, input: a }));
    return { text: JSON.stringify(said), model: "claude/model", sessionId: "probe" };
  },
};

let h: Awaited<ReturnType<typeof hatsProject>>;
let chat = "";
beforeEach(async () => {
  h = await hatsProject({ harnesses: { claude } });
  await h.apply();
  chat = (
    await h.call("threads.create", { kind: "code", agent_id: SUPER_AGENT_ID, project_id: h.project, engine: "claude" })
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
