import assert from "node:assert/strict";
import { test } from "node:test";
import { type CommentMode, withComments } from "@apx/protocol/comment-mode";
import { contactPrompt } from "../engine/audience.ts";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { waitFor } from "../testkit/platform.ts";
import { deliverInstagram, fakeInstagram, IG, IG_KEYS, igComment } from "./fake-instagram.test-support.ts";
import { instagramAdapter } from "./instagram.ts";
import { joinedSignIn } from "./instagram-secret.ts";
import { commentDraft, keptDraft } from "./suggestions.ts";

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
    if (asked === "33") throw new Error("the model is down");
    if (asked) return say(`BORRADOR: thanks for ${asked}`);
    return say("What a turn says");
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
  const said = (key: string) =>
    messages(key).map((m) => [
      m.author.kind === "person" ? m.author.name : m.author.kind,
      m.parts.map((p) => (p.type === "text" ? p.text : "")).join(),
    ]);
  const answer = (how: CommentMode) => {
    const cfg = store.settings.read("channels").find((c) => c.id === id);
    assert.ok(cfg?.rooms);
    const { id: _id, ...rest } = cfg;
    return api.call("channels.set", { id, channel: { ...rest, rooms: withComments(cfg.rooms, how) } });
  };
  return { env, api, store, id, url, deliver, messages, said, answer, pending, graph, llm, prompts };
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
  assert.equal(messages("911").length, 1);
  assert.equal(messages("live_comments").length, 1);
  assert.equal(messages("messages").length, 1);
  assert.doesNotMatch(JSON.stringify(messages("messages")), /private words/);
  assert.equal(store.threads.byConversation(id, "913"), undefined, "the account's own comment");
  assert.equal(store.threads.byConversation(id, "222"), undefined, "no chat per person");
  assert.equal(store.threads.byConversation(id, "comments"), undefined, "no shared chat for comments");
});

test("Instagram: one chat per reel with everyone's comments, and each draft published under its own comment", async (t) => {
  const { api, store, id, deliver, said, pending, graph, prompts } = await connected(t, [...KEYS, ACCESS]);
  assert.equal((await api.call("channels.list", {})).channels.find((c) => c.id === id)?.publishes, true);
  // Three people on one reel, one of them twice; the first of them on another reel too.
  await deliver({ changes: [comment("11"), comment("12", "333", "911"), comment("15", "444", "911")] });
  await deliver({ changes: [comment("16", "222", "911"), comment("17", "222", "912")] });
  await waitFor(async () => (await pending()).length === 5, "a draft for each comment");

  const at = (reel: string, c: string) =>
    `[Reel ${reel} · #${c} · https://www.instagram.com/reel/P${reel}/]\nhello ${c}`;
  assert.deepEqual(said("911"), [
    ["@visitor222", at("911", "11")],
    ["@visitor333", at("911", "12")],
    ["@visitor444", at("911", "15")],
    ["@visitor222", at("911", "16")],
  ]);
  assert.deepEqual(said("912"), [["@visitor222", at("912", "17")]]);
  const reel = store.threads.byConversation(id, "911");
  const other = store.threads.byConversation(id, "912");
  assert.equal(reel?.title, "Reel · About post 911");
  assert.deepEqual(reel?.channel?.post, {
    kind: "Reel",
    caption: "About post 911",
    link: "https://www.instagram.com/reel/P911/",
  });
  assert.equal(reel?.channel?.person_id, undefined);
  assert.equal(reel?.owner_writes, false);
  assert.equal(reel?.preview, "@visitor222: hello 16");
  assert.equal(graph.published.length, 0, "nothing is published by itself");

  // Every draft knows whose comment it answers, and nothing of the other reel.
  const forTwelve = prompts.find((p) => p.includes("public reply to comment #12"));
  assert.match(forTwelve ?? "", /You answer one of @visitor333's[\s\S]*About post 911/);
  assert.ok(prompts.filter((p) => p.includes("comment #17")).every((p) => !p.includes("hello 11")));

  const inReel = async (state: "pending" | "all" = "pending") =>
    (await api.call("contacts.suggestions.list", { thread: reel?.id ?? "", state })).suggestions;
  assert.deepEqual((await inReel()).map((s) => [s.comment, s.text]).sort(), [
    ["11", "thanks for 11"],
    ["12", "thanks for 12"],
    ["15", "thanks for 15"],
    ["16", "thanks for 16"],
  ]);
  const draft = async (c: string) => (await pending()).find((s) => s.comment === c)?.id ?? "";

  // Out of order, each on its own: one edited, one dropped, one as it is, one in the owner's name.
  const edited = await api.call("contacts.suggestions.send", { id: await draft("15"), text: "In my own words" });
  assert.equal(edited.delivery.state, "sent");
  await api.call("contacts.suggestions.discard", { id: await draft("12") });
  await api.call("contacts.suggestions.send", { id: await draft("17") });
  await api.call("contacts.suggestions.send", { id: await draft("11"), text: "It is me", author: "owner" });
  assert.deepEqual(graph.published, [
    { comment: "15", message: "In my own words" },
    { comment: "17", message: "thanks for 17" },
    { comment: "11", message: "It is me" },
  ]);
  assert.deepEqual(
    (await pending()).map((s) => s.comment),
    ["16"],
    "the others are untouched",
  );
  const sent = (await inReel("all")).filter((s) => s.state === "sent");
  const reply = (c: string) => store.messages.get(sent.find((s) => s.comment === c)?.message_id ?? "");
  assert.equal(reply("15")?.thread_id, reel?.id);
  assert.deepEqual(reply("11")?.parts, [{ type: "text", text: "It is me" }]);

  // Nothing written in the chat as a whole is published: it would have no comment to go under.
  await assert.rejects(api.call("threads.send", { thread: reel?.id ?? "", text: "hi all" }), /its own reply/);
  await assert.rejects(api.call("channels.send", { thread: other?.id ?? "", text: "hi all" }), /its own reply/);
  assert.equal(graph.published.length, 3);

  // What the agent leaves for the owner is never offered as a reply.
  await deliver({ changes: [comment("19", "333", "911")] });
  await waitFor(async () => (await pending()).some((s) => s.comment === "19"), "the one to review");
  const review = (await pending()).find((s) => s.comment === "19");
  assert.deepEqual([review?.text, review?.error], ["", "it asks for a price"]);

  // An expired token says so.
  graph.state.error = { status: 400, code: 190, message: "expired" };
  const failed = await api.call("contacts.suggestions.send", { id: await draft("16") });
  assert.equal(failed.delivery.state, "failed");
  assert.match(failed.delivery.error ?? "", /token expired/);
});

test("Instagram: shown first, nobody's comment is answered alone, whatever was chosen for them", async (t) => {
  const { store, id, deliver, pending, graph } = await connected(t, [...KEYS, ACCESS]);
  const known = store.persons.create({ name: "@visitor222", role: "contact" });
  store.persons.link(known.id, { channel: id, external_id: "222", label: "@visitor222" });
  store.persons.update(known.id, { supervised: false });
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "drafted");
  assert.deepEqual(graph.published, []);
});

test("Instagram: told to publish alone it does, each reply under its comment, and what it cannot answer waits", async (t) => {
  const { store, id, deliver, pending, graph, answer, said } = await connected(t, [...KEYS, ACCESS]);
  await deliver({ changes: [comment("11")] });
  await waitFor(async () => (await pending()).length === 1, "it asks at first");
  await answer("alone");
  await deliver({
    changes: [
      comment("12", "222", "911"),
      comment("15", "333", "911"),
      comment("19", "444", "911"),
      comment("33", "555", "911"),
    ],
  });
  await waitFor(() => graph.published.length === 2, "published");
  await waitFor(async () => (await pending()).length === 3, "left for the owner");
  assert.deepEqual(graph.published, [
    { comment: "12", message: "thanks for 12" },
    { comment: "15", message: "thanks for 15" },
  ]);
  assert.deepEqual((await pending()).map((s) => s.comment).sort(), ["11", "19", "33"]);
  assert.ok(said("911").every(([, text]) => !/REVIEW|BORRADOR|down/.test(text ?? "")));
  assert.equal(store.threads.byConversation(id, "911")?.state, "idle");
  await answer("ask");
  await deliver({ changes: [comment("16", "333", "911")] });
  await waitFor(async () => (await pending()).some((s) => s.comment === "16"), "it asks again");
  assert.equal(graph.published.length, 2);
});

test("Instagram: told to publish alone with no access token, replies wait as drafts instead of being lost", async (t) => {
  const { store, id, deliver, pending, answer } = await connected(t, KEYS);
  await answer("alone");
  await deliver({ changes: [comment("11"), comment("12", "333", "912")] });
  await waitFor(async () => (await pending()).length === 2, "drafted");
  // Nothing says what either reel is about: its first comment tells them apart.
  assert.equal(store.threads.byConversation(id, "911")?.title, "Reel · «hello 11»");
  assert.equal(store.threads.byConversation(id, "912")?.title, "Reel · «hello 12»");
});

test("Instagram: someone blocked takes their drafts along, not the reel's chat", async (t) => {
  const { api, store, id, deliver, pending } = await connected(t, KEYS);
  await deliver({ changes: [comment("11"), comment("12", "333", "911")] });
  await waitFor(async () => (await pending()).length === 2, "drafted");
  const who = store.persons.byAddress(id, "333");
  await api.call("contacts.set", { id: who?.id ?? "", name: who?.name ?? "", role: "blocked" });
  assert.deepEqual(
    (await pending()).map((s) => s.comment),
    ["11"],
  );
  assert.equal(store.threads.byConversation(id, "911")?.archived, undefined);
  await deliver({ changes: [comment("15", "333", "911"), comment("16", "222", "911")] });
  await waitFor(async () => (await pending()).length === 2, "only the other's");
  assert.deepEqual((await pending()).map((s) => s.comment).sort(), ["11", "16"]);
});

test("Instagram: comments kept per person go to their reels with their drafts, and it happens once", async (t) => {
  const { env, store, id, said } = await connected(t, KEYS);
  const agent = store.settings.read("channels").find((c) => c.id === id)?.agent_id ?? "";
  // As they were kept before: a chat per person, whatever the reel.
  const old = (from: string, comments: Array<[reel: string, id: string]>) => {
    const person = store.persons.create({ name: `@visitor${from}`, role: "contact" });
    store.persons.link(person.id, { channel: id, external_id: from, label: person.name });
    const thread = store.threads.create({
      kind: "channel",
      title: person.name,
      agent_ids: [agent],
      channel: { id, conversation: from, person_id: person.id },
    });
    store.threads.mergeContext(thread.id, { comments: { posts: { "912": { caption: "A jump" } } } });
    for (const [reel, c] of comments) {
      store.messages.add({
        thread_id: thread.id,
        author: { kind: "person", id: person.id, name: person.name, channel: id },
        parts: [{ type: "text", text: `[Reel ${reel} · #${c}]\nhello ${c}` }],
      });
      const s = store.suggestions.add({
        person_id: person.id,
        thread_id: thread.id,
        channel: id,
        agent_id: agent,
        said: [`hello ${c}`],
        text: `thanks for ${c}`,
        comment: c,
      });
      store.notifications.add({
        kind: "channel",
        level: "info",
        title: person.name,
        body: c,
        thread_id: thread.id,
        ref: `suggestion:${s.id}`,
      });
    }
    store.threads.patch(thread.id, { unread: comments.length });
    return thread.id;
  };
  const first = old("222", [
    ["911", "11"],
    ["912", "12"],
  ]);
  const second = old("333", [["911", "15"]]);
  const answered = store.suggestions.list({ thread: second, limit: 1 })[0];
  const reply = store.messages.add({
    thread_id: second,
    author: { kind: "agent", id: agent },
    parts: [{ type: "text", text: "thanks for 15" }],
  });
  store.suggestions.decide(answered?.id ?? "", "sent", reply.id);
  const third = old("444", [["911", "16"]]);
  store.messages.add({ thread_id: third, author: { kind: "user" }, parts: [{ type: "text", text: "tell them soon" }] });

  for (const _ of [1, 2]) await env.core.channels.start();
  assert.deepEqual(said("911"), [
    ["@visitor222", "[Reel 911 · #11]\nhello 11"],
    ["@visitor333", "[Reel 911 · #15]\nhello 15"],
    ["agent", "thanks for 15"],
    ["@visitor444", "[Reel 911 · #16]\nhello 16"],
  ]);
  assert.deepEqual(said("912"), [["@visitor222", "[Reel 912 · #12]\nhello 12"]]);
  const reel = store.threads.byConversation(id, "911");
  assert.equal(store.threads.byConversation(id, "912")?.title, "Reel · A jump");
  assert.equal(reel?.unread, 3);
  assert.equal(reel?.preview, "@visitor444: hello 16");
  const drafts = store.suggestions.list({ thread: reel?.id, limit: 10 });
  assert.deepEqual(drafts.map((s) => [s.comment, s.state]).sort(), [
    ["11", "pending"],
    ["15", "sent"],
    ["16", "pending"],
  ]);
  const notice = store.notifications
    .list({ unreadOnly: false, limit: 50 })
    .find((n) => n.ref === `suggestion:${drafts.find((s) => s.comment === "11")?.id}`);
  assert.equal(notice?.thread_id, reel?.id);
  assert.equal(store.threads.get(first), undefined);
  assert.equal(store.threads.get(second), undefined);
  assert.deepEqual(
    store.messages.list(third).map((m) => m.author.kind),
    ["user"],
    "what is not a comment stays where it was",
  );
});

test("Instagram: the account's one chat of comments is shared out by reel, with what the agent wrote as each one's draft", async (t) => {
  const { env, store, id, said } = await connected(t, KEYS);
  const agent = store.settings.read("channels").find((c) => c.id === id)?.agent_id ?? "";
  const room = store.threads.create({
    kind: "channel",
    title: "Comments",
    agent_ids: [agent],
    channel: { id, conversation: "comments" },
  });
  const known = store.persons.create({ name: "Ana", role: "contact" });
  store.persons.link(known.id, { channel: id, external_id: "222", label: "@ana" });
  const add = (from: string | undefined, text: string) =>
    store.messages.add({
      thread_id: room.id,
      author: from
        ? { kind: "person", id: `${id}:${from}`, name: `@visitor${from}`, channel: id }
        : { kind: "agent", id: agent },
      parts: [{ type: "text", text }],
    });
  add("222", "[Reel 911 · #11]\nIs it on phones?");
  add(undefined, "#11 · REVISAR (falta contexto del reel)\nBORRADOR: ¿Android o iPhone?");
  add("333", "[Reel 912 · #12]\nMore tracks!");
  add("444", "[Reel 911 · #15 ↳ #11]\nI think so");
  add(undefined, "#12 · REVISAR (no se pudo leer el reel).");

  for (const _ of [1, 2]) await env.core.channels.start();
  assert.deepEqual(said("911"), [
    ["@visitor222", "[Reel 911 · #11]\nIs it on phones?"],
    ["@visitor444", "[Reel 911 · #15 ↳ #11]\nI think so"],
  ]);
  assert.deepEqual(said("912"), [["@visitor333", "[Reel 912 · #12]\nMore tracks!"]]);
  const drafts = store.suggestions.list({ limit: 10 });
  assert.deepEqual(drafts.map((s) => [s.comment, s.text, s.error, s.state]).sort(), [
    ["11", "¿Android o iPhone?", undefined, "pending"],
    ["12", "", "no se pudo leer el reel", "pending"],
  ]);
  assert.equal(drafts.find((s) => s.comment === "11")?.person_id, known.id, "who was a contact already stays the same");
  assert.equal(drafts.find((s) => s.comment === "12")?.thread_id, store.threads.byConversation(id, "912")?.id);
  const wrote = store.messages.list(store.threads.byConversation(id, "912")?.id ?? "")[0]?.author;
  assert.equal(wrote?.kind === "person" && wrote.id, store.persons.byAddress(id, "333")?.id);
  assert.equal(store.threads.get(room.id), undefined, "the shared chat is gone");
});

test("Instagram: a reply kept as a message is read as its comment's draft", () => {
  assert.deepEqual(keptDraft("[Reel 911 · #1812345] BORRADOR: ¡Gracias!"), { comment: "1812345", text: "¡Gracias!" });
  assert.deepEqual(keptDraft("#1812345 · Thanks for that!"), { comment: "1812345", text: "Thanks for that!" });
  assert.equal(keptDraft("I will look at it soon"), undefined);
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
  await waitFor(() => messages("912").length === 1, "kept past the limit");
  await set("read");
  await deliver({ changes: [comment("15", "333")] });
  await waitFor(() => messages("915").length === 1, "kept");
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

test("a reel's chat tells the agent that everyone reads the answer, and whose comment it answers", () => {
  const agent = { name: "Editor" } as Parameters<typeof contactPrompt>[0];
  const post = { id: "911", kind: "Reel", caption: "A demo" };
  assert.match(
    contactPrompt(agent, { name: "@visitor", post }, "es"),
    /@visitor's[\s\S]*for everyone to read[\s\S]*A demo/,
  );
  assert.doesNotMatch(contactPrompt(agent, { name: "@visitor" }, "es"), /for everyone to read/);
});
