// What a drafted reply may look up: public pages where everyone may, and the services anyone may read; nothing else.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AttentionChoice } from "@apx/protocol";
import { attentionGrants } from "../domain/attention-grants.ts";
import type { ChatItem } from "../providers/types.ts";
import type { Tool } from "../tools/types.ts";
import type { GrantedService } from "./attention-tools.ts";
import { createDrafter } from "./suggest.ts";
import { callTool, say, scriptedLlm, startCore } from "./testkit.ts";

let env: Awaited<ReturnType<typeof startCore>>;
const ran: string[] = [];
const fake = (name: string, confirm: Tool["confirm"] = () => "never"): Tool => ({
  name,
  description: name,
  parameters: { type: "object", properties: { url: { type: "string" } } },
  effect: "none",
  confirm,
  deadlineMs: 5000,
  parse: (args) => ({ ok: true, args }),
  title: () => name,
  async run(args) {
    ran.push(`${name} ${JSON.stringify(args)}`);
    return `found by ${name}`;
  },
});
const granted: GrantedService = (_p, g) => ({ ...fake(`mcp_reels_${g.tool.name}`), data: async () => ({}) });
const web = [fake("web_read", (a) => (String(a.url).includes("?") ? "untrusted" : "never"))];

const allow = (name: string, reads: boolean, choice: Partial<AttentionChoice>) =>
  attentionGrants(env.core.store).allow("superagent", {
    service: "reels",
    service_id: "reels",
    key: name,
    tool: {
      name,
      inputSchema: { type: "object", properties: { client: { type: "string" } } },
      annotations: { readOnlyHint: reads, destructiveHint: false },
    },
    choice: { data: "public", bind: [], fixed: {}, open: [], mode: "alone", per_day: 2, ...choice },
  });

let n = 0;
function chat(): string {
  const { store } = env.core;
  const { id } = store.persons.create({ name: "Ana", role: "contact" });
  store.persons.update(id, { supervised: true });
  const address = `9${++n}`;
  store.persons.link(id, { channel: "tg", external_id: address, label: "tg" });
  return store.threads.create({
    kind: "channel",
    title: "Ana",
    agent_ids: ["superagent"],
    channel: { id: "tg", conversation: address, person_id: id },
  }).id;
}
const drafting = (answers: (asked: ChatItem[], round: number) => ReturnType<typeof say>) => {
  let round = 0;
  const llm = scriptedLlm((req) => answers(req.messages, ++round));
  const { draft } = createDrafter({
    store: env.core.store,
    llm,
    fallbackModels: () => ["test/model"],
    lookup: { web, granted },
  });
  return { draft, llm };
};
const research = (level: "everyone" | "owner") =>
  env.client.call("channels.set", {
    id: "tg",
    channel: { type: "telegram", agent_id: "superagent", enabled: false, research: level },
    token: "123456:TEST-drafts",
  });

before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("ok")) });
  allow("public_reel", true, {});
  allow("edit_reel", false, {});
  allow("my_orders", true, { data: "own", bind: [{ param: "client", from: "address" }] });
  allow("ask_first", true, { mode: "ask" });
});
beforeEach(() => {
  ran.length = 0;
});
after(async () => {
  await env.core.close();
  await env.cleanup();
});

test("a draft reads the web and what anyone may read, then writes the reply", async () => {
  await research("everyone");
  const { draft, llm } = drafting((_m, round) =>
    round === 1
      ? callTool("c1", "mcp_reels_public_reel", {})
      : round === 2
        ? callTool("c1", "web_read", { url: "https://a.test" })
        : say("Hi"),
  );
  assert.equal((await draft(chat(), "superagent")).text, "Hi");
  assert.deepEqual(ran, ["mcp_reels_public_reel {}", 'web_read {"url":"https://a.test"}']);
  const names = llm.calls[0]?.tools?.map((t) => t.function.name).sort();
  assert.deepEqual(names, ["mcp_reels_public_reel", "web_read"], "none that changes, asks or is about one person");
  assert.match(JSON.stringify(llm.calls[2]?.messages), /found by mcp_reels_public_reel[\s\S]*found by web_read/);
});

test("with the web only for the owner, a draft has just the services", async () => {
  await research("owner");
  const { draft, llm } = drafting(() => say("Hi"));
  await draft(chat(), "superagent");
  assert.deepEqual(
    llm.calls[0]?.tools?.map((t) => t.function.name),
    ["mcp_reels_public_reel"],
  );
});

test("what would need a yes is refused, the day's limit holds, and it never looks things up for ever", async () => {
  await research("everyone");
  const asks = drafting((_m, round) =>
    round === 1 ? callTool("c1", "web_read", { url: "https://a.test?q=words" }) : say("Hi"),
  );
  await asks.draft(chat(), "superagent");
  assert.deepEqual(ran, []);
  assert.match(JSON.stringify(asks.llm.calls[1]?.messages), /needs your owner's yes/);
  const loops = drafting(() => callTool("c1", "mcp_reels_public_reel", {}));
  await assert.rejects(loops.draft(chat(), "superagent"), /wrote no reply/);
  assert.equal(ran.length, 2, "the owner's limit for a day");
  assert.equal(loops.llm.calls.length, 6);
});
