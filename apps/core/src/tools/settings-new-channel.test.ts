// The super-agent connects a new account with a variable the owner saved: it names it, the owner sees on the card which
// one goes where, and the value reaches the app and nothing else (DECISIONS.md#d-360).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fakeTelegram } from "../channels/fake-telegram.test-support.ts";
import { instagramAdapter } from "../channels/instagram.ts";
import { telegramAdapter } from "../channels/telegram.ts";
import { settingsCore } from "./settings.test-support.ts";

const TOKEN = "123456:TEST-new-channel-token";

let h: Awaited<ReturnType<typeof settingsCore>>;
let tg: Awaited<ReturnType<typeof fakeTelegram>>;
before(async () => {
  tg = await fakeTelegram(TOKEN);
  h = await settingsCore({
    channelAdapters: { instagram: (_c, t) => instagramAdapter(t), telegram: (c, t) => telegramAdapter(c, t, tg.url) },
  });
  await h.env.client.call("secrets.set", { name: "ACME_BOT", value: TOKEN });
});
after(async () => {
  await h.env.core.close();
  await tg.close();
  await h.env.cleanup();
});

const saved = () => h.env.core.store.settings.read("channels");
const add = (params: object) => ({ method: "channels.add", params });
const seen = () => JSON.stringify(h.llm.calls);

test("a new account connects with the variable the agent names, once the owner approves, and waits to be finished", async () => {
  const call = add({ type: "telegram", label: "Acme desk", token: "secret://ACME_BOT" });
  await h.ask(call, "deny");
  assert.deepEqual(saved(), []);

  const { detail, answer } = await h.ask(call, "approve");
  assert.match(detail, /^Connect a new Telegram account: Acme desk\n.*ACME_BOT.*Telegram's servers/);
  assert.match(answer, /connected: id telegram/);
  assert.equal(h.env.core.secrets.resolve("secret://channel-telegram"), TOKEN);
  assert.ok(!seen().includes(TOKEN), "the model never has the value");
  assert.ok(!detail.includes(TOKEN) && !answer.includes(TOKEN));

  const finish = {
    method: "channels.finish",
    params: { id: "telegram", line: "personal", answers: { kind: "nobody" } },
  };
  const done = await h.ask(finish, "approve");
  assert.match(done.detail, /^Finish Acme desk, a personal account: nobody but you is answered there/);
  assert.match(done.answer, /^done: saved/);
  assert.equal(saved()[0]?.owner_only, true);
  assert.match((await h.ask(finish)).answer, /set up already/);
});

test("a wrong key leaves no account behind, and the agent is told what the app said", async () => {
  await h.env.client.call("secrets.set", { name: "ACME_OLD_BOT", value: "999999:TEST-wrong-token-value" });
  const { answer } = await h.ask(add({ type: "telegram", label: "Old", token: "secret://ACME_OLD_BOT" }), "approve");
  assert.match(answer, /^not connected: Telegram answered/);
  assert.ok(!saved().some((c) => c.label === "Old"));
  assert.ok(!seen().includes("999999:TEST"));
});

test("a key's value, a variable nobody saved and an app linked by hand are refused before the owner is asked", async () => {
  const refused = async (params: object) => (await h.ask(add(params))).answer;
  assert.match(await refused({ type: "telegram", token: "123456:TEST-pasted-token-value" }), /never as its value/);
  assert.match(await refused({ type: "telegram", token: "secret://NOBODY_SAVED" }), /no variable named NOBODY_SAVED/);
  assert.match(await refused({ type: "whatsapp" }), /connected by the owner/);
  assert.match(await refused({ type: "email", token: "secret://ACME_BOT" }), /needs the mailbox/);
});

test("an app and its key are enough for the card: the name comes by itself", async () => {
  const { detail } = await h.ask(add({ type: "telegram", token: "secret://ACME_BOT" }), "deny");
  assert.match(detail, /^Connect a new Telegram account\n/);
});

test("APX's own keys are not the owner's variables", async () => {
  const { answer } = await h.ask(add({ type: "telegram", token: "secret://channel-telegram" }));
  assert.match(answer, /no variable named channel-telegram/);
});

test("Instagram from Home binds the approved project key, never a same-named global or another project", async () => {
  const { project } = await h.env.client.call("projects.create", { name: "Northwind social" });
  const name = "SOCIAL_APP";
  const key = "ac".repeat(16);
  const verify = "verify-example-social";
  await h.env.client.call("secrets.set", { name, value: key, project: project.id });
  await h.env.client.call("secrets.set", { name: "SOCIAL_VERIFY", value: verify });
  const connect = (ref: string) =>
    add({ type: "instagram", token: `17855555555555555\nsecret://${ref}\nsecret://SOCIAL_VERIFY` });
  const ref = `~${project.id}/${name}`;
  assert.ok((await h.ask(connect(name))).answer.includes(`secret://${ref}`));
  await h.env.client.call("secrets.set", { name, value: "bb".repeat(16) });
  assert.match((await h.ask(connect(`~missing/${name}`))).answer, /no variable named/);
  assert.match((await h.ask(connect(`~${project.id}/channel-telegram`))).answer, /no variable named/);
  assert.match((await h.ask(connect(`~${project.id}/../${name}`))).answer, /invalid variable/);
  const { detail, answer } = await h.ask(connect(ref), "approve");
  assert.match(detail, /Northwind social/);
  assert.match(detail, /SOCIAL_VERIFY/);
  assert.match(answer, /connected: id instagram/);
  assert.equal(h.env.core.secrets.resolve("secret://channel-instagram"), `17855555555555555\n${key}\n${verify}`);
  for (const value of [key, verify]) assert.ok(!(detail + answer + seen()).includes(value));
});
