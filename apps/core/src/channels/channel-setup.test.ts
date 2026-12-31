// Setting up how an account answers people by chatting with whoever answers there (DECISIONS.md#d-347): the agent looks
// and proposes, only the owner's button applies it, and what is allowed belongs to the account, whoever answers.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ChannelPlan } from "@apx/protocol";
import { callTool, say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { fakeTelegram } from "./fake-telegram.test-support.ts";
import { telegramAdapter } from "./telegram.ts";

const TOKEN = "123456:TEST-channel-setup";
const SHOP = path.join(import.meta.dirname, "..", "mcp", "fake-shop.test-support.mjs");
const ANA = { id: 9001, name: "Ana", username: "ana_acme" };

/** Words holding "DO <tool> <json>" call that tool; what it got is said back. */
const llm = scriptedLlm((req, { said, afterTool }) => {
  if (afterTool) return say(`Got: ${String(req.messages.at(-1)?.content)}`);
  const ask = /DO (\S+) (\{.*\})/s.exec(said.split("\nDO ").length > 1 ? `DO ${said.split("\nDO ").at(-1)}` : said);
  return ask ? callTool(`c${llm.calls.length}`, ask[1] ?? "", JSON.parse(ask[2] ?? "{}")) : say("ok");
});

let env: Awaited<ReturnType<typeof startCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
let desk = "";
let shop = "";
let chat = "";
const home = tempDir("apx-channel-setup-");
const words = path.join(home.path, "shop-words.txt");
const store = () => env.core.store;
const account = () =>
  store()
    .settings.read("channels")
    .find((c) => c.id === "tg");
const toolsSeen = () => (llm.calls.at(-1)?.tools ?? []).map((t) => t.function.name);

/** The owner writes in the setup chat; the last answer's text. */
async function tell(text: string): Promise<string> {
  await env.client.call("threads.send", { thread: chat, text });
  await env.settle(chat);
  const last = store().messages.list(chat).at(-1);
  return (last?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join("");
}
const does = (tool: string, args: object = {}) => tell(`DO ${tool} ${JSON.stringify(args)}`);
const plans = () =>
  store()
    .messages.list(chat)
    .flatMap((m) =>
      m.parts.flatMap((p) => (p.type === "channel_plan" ? [{ message: m.id, part: p as ChannelPlan }] : [])),
    );
const latest = () => {
  const p = plans().at(-1);
  assert.ok(p, "a card is shown");
  return p;
};
const turnOn = (at = latest()) =>
  env.client.call("channels.setup.apply", { message: at.message, plan: at.part.plan_id });
const asked = async (text: string): Promise<string> => {
  const n = tg.messagesTo(ANA.id).length;
  tg.message(ANA, text);
  await waitFor(() => tg.messagesTo(ANA.id).length > n, "an answer to Ana");
  await env.settle(store().threads.byConversation("tg", String(ANA.id))?.id ?? "");
  return JSON.stringify(tg.messagesTo(ANA.id).slice(n));
};

before(async () => {
  tg = await fakeTelegram(TOKEN);
  env = await startCore({
    home: home.path,
    llm,
    channelAdapters: { telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
  store().persons.owner();
  await env.client.call("mcp.set", {
    name: "shop",
    server: { command: process.execPath, args: [SHOP], env: { SHOP_WORDS: words } },
  });
  desk = (await env.client.call("agents.create", { slug: "front-desk", name: "Front desk" })).id;
  await env.client.call("channels.set", {
    id: "tg",
    token: TOKEN,
    channel: {
      type: "telegram",
      agent_id: "superagent",
      contacts_agent_id: desk,
      strangers: "answer",
      limits: { per_contact_hour: 600 },
    },
  });
  await waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
  shop =
    (await env.client.call("attention.services", { channel: "tg" })).services.find((s) => s.name === "shop")?.id ?? "";
  assert.ok(shop, "the account can take the shop's tools");
});
after(async () => {
  await env.core.close();
  await tg.close();
  await env.cleanup();
  await home.remove();
});

test("the chat opens with the agent that answers there, and opening it again is the same chat", async () => {
  chat = (await env.client.call("channels.setup", { id: "tg" })).thread;
  const thread = store().threads.get(chat);
  assert.deepEqual(thread?.agent_ids, [desk]);
  assert.equal(store().messages.list(chat).length, 1, "it speaks first");
  assert.equal((await env.client.call("channels.setup", { id: "tg" })).thread, chat);
  await tell("hello");
  assert.ok(toolsSeen().includes("channel_setup") && toolsSeen().includes("channel_propose"));
  const other = await env.client.call("threads.create", { kind: "agent", agent_id: desk });
  await env.client.call("threads.send", { thread: other.id, text: "hello" });
  await env.settle(other.id);
  assert.ok(!toolsSeen().includes("channel_propose"), "only that chat sets it up");
});

test("it looks at what there is, and a service's words are data", async () => {
  assert.match(await does("channel_setup"), /"services":\[/);
  const listed = await does("channel_setup", { service: shop });
  assert.match(listed, /store_hours/);
  assert.match(listed, /untrusted/i);
});

test("a proposal changes nothing until the owner turns it on, and then it is the account's whoever answers", async () => {
  await does("channel_propose", {
    tools: [
      { service: shop, tool: "store_hours", mode: "alone" },
      { service: shop, tool: "order_status", mode: "alone" },
      { service: shop, tool: "get_order", mode: "alone" },
    ],
    appointments: { how: "note", hours: { days: [1, 2], from: "09:00", to: "18:00" }, minutes: 45 },
    knowledge: "We sell mate.\u200b",
    rules: "Never give discounts.",
    cannot: [{ what: "Take payments", why: "Nothing is connected for it" }],
  });
  const { part } = latest();
  assert.equal(part.state, "offered");
  assert.deepEqual(
    part.does.map((d) => [d.tool, d.whose, d.state]),
    [
      ["store_hours", "public", "ready"],
      ["order_status", "own", "ready"],
      ["get_order", "own", "look"],
    ],
  );
  assert.equal(part.knowledge, "We sell mate.", "nothing the owner cannot see");
  assert.equal(account()?.knowledge, undefined);
  assert.deepEqual((await env.client.call("attention.tools", { channel: "tg" })).tools, []);

  const on = (await turnOn()).part;
  assert.equal(on.state, "on");
  assert.deepEqual(
    on.does.map((d) => d.state),
    ["on", "on", "look"],
    "whose an order is, the owner says",
  );
  assert.equal(account()?.knowledge, "We sell mate.");
  assert.equal(account()?.rules, "Never give discounts.");
  assert.equal(account()?.appointment_minutes, 45);
  assert.equal(account()?.contacts?.appointments, "note");
  assert.equal(account()?.contacts?.any_hour, true, "it still answers at any time");

  assert.match(await asked("DO mcp_shop_store_hours {}"), /Open 9 to 18/);
  // Another agent takes over: nothing to set up again.
  const night = (await env.client.call("agents.create", { slug: "night-desk", name: "Night desk" })).id;
  const now = account();
  assert.ok(now);
  const { id: _id, ...config } = now;
  await env.client.call("channels.set", { id: "tg", channel: { ...config, contacts_agent_id: night } });
  await waitFor(async () => (await env.client.call("channels.list", {})).channels[0]?.status === "running", "running");
  assert.match(await asked("DO mcp_shop_store_hours {}"), /Open 9 to 18/);
  assert.deepEqual((await env.client.call("attention.tools", { agent: night })).tools, []);
  const cards = plans().length;
  await does("channel_propose", { knowledge: "x" });
  assert.equal(plans().length, cards, "this chat's agent no longer answers there");
  await env.client.call("channels.set", { id: "tg", channel: { ...config, contacts_agent_id: desk } });
});

test("a tool that says something else since stays out, and a newer card closes the older", async () => {
  for (const g of (await env.client.call("attention.tools", { channel: "tg" })).tools)
    await env.client.call("attention.remove", { channel: "tg", id: g.id });
  const propose = () => does("channel_propose", { tools: [{ service: shop, tool: "store_hours", mode: "alone" }] });
  await propose();
  const older = latest();
  await propose();
  assert.equal(plans().find((p) => p.part.plan_id === older.part.plan_id)?.part.state, "closed");
  await assert.rejects(turnOn(older), /newer proposal/);
  fs.writeFileSync(words, "Says something else now");
  await env.client.call("mcp.set", {
    name: "shop",
    server: { command: process.execPath, args: [SHOP], env: { SHOP_WORDS: words, AGAIN: "1" } },
  });
  assert.equal((await turnOn()).part.does[0]?.state, "look");
  assert.deepEqual((await env.client.call("attention.tools", { channel: "tg" })).tools, []);
});

test("what the owner changed meanwhile is not undone by an older card", async () => {
  await does("channel_propose", { knowledge: "Open on Mondays." });
  const now = account();
  assert.ok(now);
  const { id: _id, ...config } = now;
  await env.client.call("channels.set", { id: "tg", channel: { ...config, knowledge: "Closed on Mondays." } });
  await assert.rejects(turnOn(), /settings changed/);
  assert.equal(account()?.knowledge, "Closed on Mondays.");
});

test("asked for, it proposes the web with its sites and answering only a real mention", async () => {
  const save = async (change: object) => {
    const now = account();
    assert.ok(now);
    const { id: _id, ...config } = now;
    await env.client.call("channels.set", { id: "tg", channel: { ...config, ...change } });
  };
  assert.match(await does("channel_propose", { called_by: { names: [] } }), /no group or channel/);
  await save({
    research: "owner",
    rooms: {
      rooms: [
        { id: "-1", name: "help", mode: "useful" },
        { id: "-2", name: "logs", mode: "read" },
      ],
      names: ["roby"],
      rules: "Be brief.",
    },
  });
  assert.match(await does("channel_setup"), /"web":\{"who":"owner"\}.*"names":\["roby"\]/);
  const web = { who: "everyone", only: ["https://www.GitHub.com/acme/notes/", "docs.acme.test"], never: [] };
  assert.match(await does("channel_propose", { web: { ...web, never: ["not a site"] } }), /not a site/);
  await does("channel_propose", { web, called_by: { names: [] } });
  assert.equal(account()?.research, "owner", "nothing before the button");
  await turnOn();
  assert.equal(account()?.research, "everyone");
  assert.deepEqual(account()?.web_sites, { only: ["github.com/acme/notes", "docs.acme.test"], never: [] });
  assert.deepEqual(account()?.rooms?.names, []);
  assert.deepEqual(
    account()?.rooms?.rooms.map((r) => r.mode),
    ["mention", "read"],
    "one only read is not made to answer",
  );
  assert.equal(account()?.rooms?.rules, "Be brief.");
  // What Ana's chat may read is what the owner turned on, whatever she asks for.
  assert.match(await asked('DO web_read {"url":"https://evil.test/github.com/acme/notes"}'), /look only at/);

  await does("channel_propose", { web: { who: "off" } });
  await save({ web_sites: { only: ["acme.test"], never: [] } });
  await assert.rejects(turnOn(), /settings changed/);
  await does("channel_propose", { web: { who: "off" } });
  await turnOn();
  assert.deepEqual([account()?.research, account()?.web_sites], ["off", undefined]);
});

test("booking needs its hours, and says the calendar is missing", async () => {
  const now = account();
  assert.ok(now);
  const { id: _id, hours: _hours, ...config } = now;
  await env.client.call("channels.set", { id: "tg", channel: config });
  const before = plans().length;
  assert.match(await does("channel_propose", { appointments: { how: "book" } }), /days and hours/);
  assert.equal(plans().length, before);
  const said = await does("channel_propose", {
    appointments: { how: "book", hours: { days: [1], from: "09:00", to: "13:00" } },
  });
  assert.match(said, /not connected/);
  assert.equal(latest().part.appointments?.no_calendar, true);
});

test("only the owner opens the chat or turns anything on", async () => {
  const at = latest();
  const base = { transport: "internal", role: "panel", session: undefined } as const;
  const agent = { id: desk, run_id: "run_x", thread_id: chat };
  for (const who of [
    { ...base, actor: "agent", agent },
    { ...base, actor: "human", agent },
    { ...base, actor: "human", channel: { id: "tg" } },
    { ...base, actor: "human", flowEvent: { flow: "f", event: "e" } },
  ])
    for (const [method, params] of [
      ["channels.setup", { id: "tg" }],
      ["channels.setup.apply", { message: at.message, plan: at.part.plan_id }],
    ] as const) {
      const r = await env.core.dispatch(method, params, who as never, randomUUID());
      assert.match(r.ok ? "" : r.error.message, /owner|person|human/i, `${method} ${JSON.stringify(who)}`);
    }
  assert.equal(latest().part.state, "offered");
});

test("the super-agent sets an account up from the owner's own chat, and only the owner's button applies it", async () => {
  const boss = await env.client.call("threads.create", { kind: "agent", agent_id: "superagent" });
  const ask = async (tool: string, args: object) => {
    await env.client.call("threads.send", {
      thread: boss.id,
      text: `DO tool_run ${JSON.stringify({ tool, args })}`,
    });
    await env.settle(boss.id);
    return JSON.stringify(store().messages.list(boss.id).at(-1)?.parts ?? []);
  };
  assert.match(await ask("channel_setup", {}), /say which account[\s\S]*tg/);
  assert.match(await ask("channel_setup", { account: "tg" }), /services/);
  await ask("channel_propose", { account: "tg", knowledge: "We open at nine." });
  const card = store()
    .messages.list(boss.id)
    .flatMap((m) => m.parts.flatMap((p) => (p.type === "channel_plan" ? [{ message: m.id, plan: p.plan_id }] : [])))
    .at(-1);
  assert.ok(card, "the card is in that chat");
  assert.notEqual(account()?.knowledge, "We open at nine.");
  await env.client.call("channels.setup.apply", card);
  assert.equal(account()?.knowledge, "We open at nine.");
});

test("an account taken out leaves nothing for the next one with its id", async () => {
  fs.rmSync(words, { force: true });
  await env.client.call("channels.set", { id: "tg", channel: null });
  assert.equal(store().settings.read("attention_tools")["channel:tg"], undefined);
  assert.equal(store().settings.read("channel_setups").tg, undefined);
});
