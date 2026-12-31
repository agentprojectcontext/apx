import assert from "node:assert/strict";
import { test } from "node:test";
import { withComments } from "@apx/protocol/comment-mode";
import { contactPrompt } from "../engine/audience.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";
import { deliverInstagram, fakeInstagram, IG, IG_KEYS, igComment } from "./fake-instagram.test-support.ts";
import { instagramAdapter } from "./instagram.ts";
import { joinedSignIn } from "./instagram-secret.ts";
import { commentDraft } from "./suggestions.ts";

const { account: ACCOUNT, secret: SECRET, verify: VERIFY, access: ACCESS } = IG;
const KEYS = IG_KEYS;

async function connected(t: { after(fn: () => unknown): void }, token: string[]) {
  const graph = await fakeInstagram();
  t.after(() => graph.close());
  const prompts: string[] = [];
  const llm = scriptedLlm((req) => {
    prompts.push(req.messages.map((m) => String(m.content)).join("\n---\n"));
    const asked = /public reply to comment #(\d+)/.exec(String(req.messages.at(-1)?.content))?.[1];
    if (asked === "19") return say("REVIEW: it asks for a price");
    if (asked) return say(`BORRADOR: thanks for ${asked}`);
    const said = String(req.messages.at(-1)?.content);
    if (said.includes("hello 31")) return say("REVIEW: it asks for a refund");
    if (said.includes("hello 32")) return say("BORRADOR: it comes out in January");
    if (said.includes("hello 33")) throw new Error("the model is down");
    return say("On its own");
  });
  const env = await startCore({
    llm,
    channelAdapters: { instagram: (_c, secret) => instagramAdapter(secret, graph.url) },
  });
  t.after(async () => {
    await env.core.close();
    await env.cleanup();
  });
  const api = env.client;
  await api.call("webhooks.set", { mode: "custom", url: "https://example.org" });
  const { id } = await api.call("channels.add", { type: "instagram", label: "Photos", token: token.join("\n") });
  await api.call("channels.finish", { id, line: "business", answers: { kind: "new", name: "Editor" } });
  await waitFor(
    async () => (await api.call("channels.list", {})).channels.some((c) => c.id === id && c.status === "running"),
    "connected",
  );
  const { port } = await api.call("webhooks.get", {});
  const url = `http://127.0.0.1:${port}/hooks/${id}`;
  const deliver = (entry: object, sign = true) => deliverInstagram(url, entry, sign);
  const store = env.core.store;
  const messages = (key: string) => store.messages.list(store.threads.byConversation(id, key)?.id ?? "missing");
  const pending = async () => (await api.call("contacts.suggestions.list", {})).suggestions.reverse();
  return { api, store, id, url, deliver, messages, pending, graph, llm, prompts };
}

const comment = igComment;

test("Instagram: challenge, raw signatures, isolated live and DM notices, own comments and repeats left out", async (t) => {
  const { url, deliver, messages, store, id, llm } = await connected(t, KEYS);
  const q = `?hub.mode=subscribe&hub.challenge=001234&hub.verify_token=${VERIFY}`;
  assert.equal((await fetch(`${url + q}x`)).status, 403);
  assert.equal((await fetch(`${url + q}&hub.challenge=1`)).status, 403);
  assert.equal(await (await fetch(url + q)).text(), "001234");
  const entry = {
    changes: [comment("11"), comment("13", ACCOUNT), comment("14", "555", "914", "live_comments")],
    messaging: [
      { sender: { id: "777" }, recipient: { id: ACCOUNT }, message: { mid: "mid-123", text: "private words" } },
    ],
  };
  assert.equal(await deliver(entry, false), 401);
  assert.deepEqual(await Promise.all([deliver(entry), deliver(entry)]), [200, 200]);
  assert.equal(await deliver({ id: "111", changes: [comment("23")] }), 200, "another account's entry");
  await waitFor(() => llm.calls.length === 1, "one draft");
  assert.equal(messages("222").length, 1);
  assert.equal(messages("live_comments").length, 1);
  assert.equal(messages("messages").length, 1);
  assert.doesNotMatch(JSON.stringify(messages("messages")), /private words/);
  assert.equal(store.threads.byConversation(id, ACCOUNT), undefined);
  assert.equal(store.threads.byConversation(id, "comments"), undefined, "no shared chat for comments");
});

test("Instagram: one chat per person across reels, a draft per comment, published only when the owner says so", async (t) => {
  const { api, store, id, deliver, messages, pending, graph, prompts } = await connected(t, [...KEYS, ACCESS]);
  assert.equal((await api.call("channels.list", {})).channels.find((c) => c.id === id)?.publishes, true);
  await deliver({ changes: [comment("11"), comment("12"), comment("15", "333")] });
  await deliver({ changes: [comment("16", "222", "911")] });
  await waitFor(async () => (await pending()).length === 4, "a draft for each comment");

  const said = (key: string) => messages(key).map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join());
  assert.deepEqual(said("222"), [
    "[Reel 911 · #11 · https://www.instagram.com/reel/P911/]\nhello 11",
    "[Reel 912 · #12 · https://www.instagram.com/reel/P912/]\nhello 12",
    "[Reel 911 · #16 · https://www.instagram.com/reel/P911/]\nhello 16",
  ]);
  assert.deepEqual(said("333"), ["[Reel 915 · #15 · https://www.instagram.com/reel/P915/]\nhello 15"]);
  assert.equal(store.threads.byConversation(id, "222")?.title, "@visitor222");
  assert.equal(graph.published.length, 0, "nothing is published by itself");
  assert.ok(
    prompts.some((p) => p.includes("About post 911") && p.includes("https://www.instagram.com/reel/P911/")),
    "the draft knows what the reel is about",
  );
  assert.ok(prompts.filter((p) => p.includes("hello 15")).every((p) => !p.includes("hello 11")));

  // The older comment is approved after a newer one came: the reply goes under the one it answers.
  const drafts = await pending();
  const first = drafts.find((s) => s.said[0] === "hello 11");
  assert.equal(first?.text, "thanks for 11", "without its label");
  const sent = await api.call("contacts.suggestions.send", { id: first?.id ?? "" });
  assert.equal(sent.delivery.state, "sent");
  const second = drafts.find((s) => s.said[0] === "hello 12");
  await api.call("contacts.suggestions.send", { id: second?.id ?? "", text: "In my own words", author: "owner" });
  // Written straight in the chat: under the last comment.
  const thread = store.threads.byConversation(id, "222")?.id ?? "";
  await api.call("channels.send", { thread, text: "And one more" });
  await waitFor(() => graph.published.length === 3, "published");
  assert.deepEqual(graph.published, [
    { comment: "11", message: "thanks for 11" },
    { comment: "12", message: "In my own words" },
    { comment: "16", message: "And one more" },
  ]);

  // What the agent leaves for the owner is never offered as a reply.
  await deliver({ changes: [comment("19", "333")] });
  await waitFor(async () => (await pending()).some((s) => s.said[0] === "hello 19"), "the one to review");
  const review = (await pending()).find((s) => s.said[0] === "hello 19");
  assert.equal(review?.text, "");
  assert.equal(review?.error, "it asks for a price");

  // An expired token says so.
  graph.state.error = { status: 400, code: 190, message: "expired" };
  const third = drafts.find((s) => s.said[0] === "hello 15");
  const failed = await api.call("contacts.suggestions.send", { id: third?.id ?? "" });
  assert.equal(failed.delivery.state, "failed");
  assert.match(failed.delivery.error ?? "", /token expired/);
});

test("Instagram: someone the owner lets the agent answer alone is answered under their comment", async (t) => {
  const { api, store, id, deliver, pending, graph } = await connected(t, [...KEYS, ACCESS]);
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "supervised at first");
  const person = store.threads.byConversation(id, "222")?.channel?.person_id ?? "";
  await api.call("contacts.set", { id: person, name: "@visitor222", supervised: false });
  await deliver({ changes: [comment("12")] });
  await waitFor(() => graph.published.length === 1, "published");
  assert.deepEqual(graph.published, [{ comment: "12", message: "On its own" }]);
});

test("Instagram: an account told to publish alone does, only with its access token, and goes back to asking", async (t) => {
  const { api, store, id, deliver, pending, graph } = await connected(t, [...KEYS, ACCESS]);
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "it asks at first");
  const change = (how: "ask" | "alone" | "keep") =>
    store.tx(() => {
      const all = store.settings.read("channels");
      const cfg = all.find((c) => c.id === id);
      assert.ok(cfg?.rooms);
      const { id: _id, ...rest } = cfg;
      return api.call("channels.set", { id, channel: { ...rest, rooms: withComments(cfg.rooms, how) } });
    });
  await change("alone");
  const supervised = () => {
    const person = store.threads.byConversation(id, "222")?.channel?.person_id ?? "";
    return store.persons.get(person)?.supervised;
  };
  assert.equal(supervised(), false, "whoever went by the account's way goes on so");
  await deliver({ changes: [comment("12"), comment("15", "333")] });
  await waitFor(() => graph.published.length === 2, "published");
  assert.deepEqual(graph.published.map((p) => p.comment).sort(), ["12", "15"]);
  await change("ask");
  assert.equal(supervised(), true);
  await deliver({ changes: [comment("16")] });
  await waitFor(async () => (await pending()).some((s) => s.said[0] === "hello 16"), "it asks again");
  assert.equal(graph.published.length, 2);
});

test("Instagram: publishing alone, what everyone reads is only the reply: no label, no doubt, no failure", async (t) => {
  const { api, store, id, deliver, pending, graph } = await connected(t, [...KEYS, ACCESS]);
  const cfg = store.settings.read("channels").find((c) => c.id === id);
  assert.ok(cfg?.rooms);
  const { id: _id, ...rest } = cfg;
  await api.call("channels.set", { id, channel: { ...rest, rooms: withComments(cfg.rooms, "alone") } });
  await deliver({ changes: [comment("31"), comment("32", "333"), comment("33", "444")] });
  await waitFor(() => graph.published.length === 1, "published");
  await waitFor(async () => (await pending()).length === 1, "left for the owner");
  const failed = store.threads.byConversation(id, "444")?.id ?? "";
  await waitFor(() => store.runs.list(failed, 1)[0]?.state === "failed", "failed");
  const [s] = await pending();
  assert.deepEqual([s?.said, s?.text, s?.error], [["hello 31"], "", "it asks for a refund"]);
  await api.call("contacts.suggestions.send", { id: s?.id ?? "", text: "Write to us and we sort it out" });
  await waitFor(() => graph.published.length === 2, "the owner's words");
  assert.deepEqual(graph.published, [
    { comment: "32", message: "it comes out in January" },
    { comment: "31", message: "Write to us and we sort it out" },
  ]);
});

test("Instagram: someone known from before with no chat of their own is not answered without the owner", async (t) => {
  const { store, id, deliver, pending, graph } = await connected(t, [...KEYS, ACCESS]);
  const known = store.persons.create({ name: "@visitor222", role: "contact" });
  store.persons.link(known.id, { channel: id, external_id: "222", label: "@visitor222" });
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "drafted");
  assert.deepEqual(graph.published, []);
});

test("Instagram: told to publish alone with no access token, replies wait as drafts instead of being lost", async (t) => {
  const { api, store, id, deliver, pending } = await connected(t, KEYS);
  const cfg = store.settings.read("channels").find((c) => c.id === id);
  assert.ok(cfg?.rooms);
  const { id: _id, ...rest } = cfg;
  await api.call("channels.set", { id, channel: { ...rest, rooms: withComments(cfg.rooms, "alone") } });
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "drafted");
});

test("Instagram: only-when-called still answers comments, read-only keeps them, and past the hourly limit none is drafted", async (t) => {
  const { api, id, deliver, messages, pending, llm } = await connected(t, KEYS);
  const set = async (mode: "mention" | "read", cap = 30) => {
    const { channels } = await api.call("channels.list", {});
    const now = channels.find((c) => c.id === id);
    assert.ok(now?.rooms);
    const { id: _i, token_set: _t, token_hint: _h, publishes: _p, status: _s, account: _a, ...channel } = now;
    const rooms = now.rooms.rooms.map((r) => (r.id === "comments" ? { ...r, mode } : r));
    await api.call("channels.set", {
      id,
      channel: {
        ...channel,
        rooms: { ...now.rooms, rooms, limits: { ...now.rooms.limits, room_replies_per_hour: cap } },
      },
    });
  };
  await set("mention", 1);
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "drafted");
  await deliver({ changes: [comment("12")] });
  await waitFor(() => messages("222").length === 2, "kept past the limit");
  await set("read");
  await deliver({ changes: [comment("15", "333")] });
  await waitFor(() => messages("333").length === 1, "kept");
  assert.equal(llm.calls.length, 1);
  // With no access token it says what is missing, and nothing is lost.
  const [draft] = await pending();
  const { delivery } = await api.call("contacts.suggestions.send", { id: draft?.id ?? "" });
  assert.equal(delivery.state, "failed");
  assert.match(delivery.error ?? "", /access token/);
});

test("Instagram: an access token added later joins the keys, and new keys keep it", () => {
  const stored = KEYS.join("\n");
  assert.equal(joinedSignIn(stored, ACCESS), [...KEYS, ACCESS].join("\n"));
  assert.equal(joinedSignIn([...KEYS, ACCESS].join("\n"), stored), [...KEYS, ACCESS].join("\n"));
  const other = ["17822222222222222", SECRET, VERIFY].join("\n");
  assert.equal(joinedSignIn([...KEYS, ACCESS].join("\n"), other), other, "another account's token is not kept");
});

test("a comment's draft loses its label and id, and one to review has no words to publish", () => {
  assert.deepEqual(commentDraft("[Reel 911 · #1812345] BORRADOR: ¡Gracias!"), { text: "¡Gracias!" });
  assert.deepEqual(commentDraft("#1812345 — **Draft:** Thanks!"), { text: "Thanks!" });
  assert.deepEqual(commentDraft("#1812345 «Revisar»: falta contexto"), { text: "", why: "falta contexto" });
  assert.deepEqual(commentDraft("Revisaremos eso pronto"), { text: "Revisaremos eso pronto" });
});

test("a chat of comments tells the agent that everyone reads the answer", () => {
  const agent = { name: "Editor" } as Parameters<typeof contactPrompt>[0];
  const comments = { posts: { "911": { caption: "A demo" } } };
  assert.match(contactPrompt(agent, { name: "@visitor", comments }, "es"), /for everyone to read[\s\S]*A demo/);
  assert.doesNotMatch(contactPrompt(agent, { name: "@visitor" }, "es"), /for everyone to read/);
});
