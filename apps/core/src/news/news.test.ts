import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createBus } from "../bus.ts";
import { buttonId, parseButton } from "../channels/notices.ts";
import { openDb, type StoreSize } from "../db/db.ts";
import type { Presentation } from "../domain/channels.ts";
import { seed } from "../domain/seed.ts";
import { createStore, type Store } from "../domain/store.ts";
import { say, scriptedLlm } from "../engine/testkit.ts";
import type { Log } from "../log.ts";
import { NEWS, type NewsEntry, newsAction, newsFacts } from "./entries.ts";
import { createNews } from "./news.ts";

const quiet: Log = { info: () => {}, warn: () => {}, error: () => {} };
/** A fixed catalog keeps delivery tests independent of new releases' eligibility rules. */
const SOME_NEWS = NEWS.filter((e) =>
  ["artifacts-kit", "google", "mail-alerts", "channel-hours", "more-apps", "more-channels"].includes(e.id),
);

function setup(
  o: {
    entries?: readonly NewsEntry[];
    models?: string[];
    fail?: boolean;
    noGoogle?: boolean;
    storeSize?: () => StoreSize;
  } = {},
) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "apx-news-"));
  const db = openDb(home);
  const store = createStore(db, createBus());
  seed(store, "Roby");
  // Calendar connected: the tests below are about widget news; Google's have one of their own.
  if (!o.noGoogle) store.settings.set("google_account:google-calendar", "owner@example.com");
  const llm = scriptedLlm(() => {
    if (o.fail) throw new Error("provider down");
    return say("¡Hola! Tus widgets ahora recuerdan su última lectura.");
  });
  const notices: Array<{ body: Presentation; thread: string }> = [];
  const news = createNews({
    store,
    llm,
    models: () => o.models ?? ["fake/fake-1"],
    notifyOwner: (body, thread) => {
      notices.push({ body, thread });
      return true;
    },
    log: quiet,
    entries: o.entries ?? SOME_NEWS,
    ...(o.storeSize ? { storeSize: o.storeSize } : {}),
  });
  const done = () => {
    db.close();
    fs.rmSync(home, { recursive: true, force: true });
  };
  return { store, llm, news, notices, done };
}

const ownerWrote = (store: Store) =>
  store.messages.add({ thread_id: "home", author: { kind: "user" }, parts: [{ type: "text", text: "hola" }] });
const aWidget = (store: Store, name = "weather") =>
  store.surfaces.upsert({ name, title: "Weather", html: "<p>sunny</p>", created_by: "superagent" });

const entry = (id: string, since = "2.7.3"): NewsEntry => ({
  id,
  since,
  title: { en: `Title ${id}`, es: `Título ${id}` },
  about: { en: `About ${id}.`, es: `Sobre ${id}.` },
  applies: () => true,
  text: `What ${id} brings.`,
  actions: [
    { label: { en: `Do ${id}`, es: `Hacer ${id}` }, prompt: `Please do ${id}.` },
    { label: { en: `Other ${id}`, es: `Otro ${id}` }, prompt: `Other ${id}.` },
  ],
});

test("retired headline news cannot be listed or replayed even with its model still configured", async () => {
  const retired = "headline-models-2026-11";
  for (const seen of [false, true]) {
    const { store, news, llm, notices, done } = setup({ entries: NEWS, models: ["google/gemini-4-argon"] });
    try {
      ownerWrote(store);
      const history = JSON.stringify(seen ? [retired] : []);
      store.settings.set("news_seen", history);
      store.settings.set("news_offered", history);
      const messages = store.messages.list("home");
      const listed = news.list();
      assert.ok(listed.length > 0);
      assert.equal(
        listed.some((item) => item.id === retired),
        false,
      );
      assert.doesNotMatch(JSON.stringify(listed), /Argon/i);
      assert.equal(newsAction(retired, 0), undefined);
      await assert.rejects(news.tell([retired]), /no such news/);
      assert.equal(store.settings.get("news_seen"), history);
      assert.equal(store.settings.get("news_offered"), history);
      assert.deepEqual(store.messages.list("home"), messages);
      assert.equal(llm.calls.length, 0);
      assert.equal(notices.length, 0);
    } finally {
      done();
    }
  }
});

test("portable voice is offered only to hosts with the CPU alternative", () => {
  const entry = NEWS.find((item) => item.id === "portable-local-voice");
  assert.ok(entry);
  const { store, done } = setup();
  try {
    const facts = newsFacts(store);
    assert.equal(entry.applies({ ...facts, cpuVoice: false }), false);
    assert.equal(entry.applies({ ...facts, cpuVoice: true }), true);
    assert.equal(entry.since, "2.18.4");
  } finally {
    done();
  }
});

test("the phone news reaches only owners with a paired phone, not a browser or a desktop", () => {
  const entry = NEWS.find((item) => item.id === "phone-node");
  assert.ok(entry);
  const { store, done } = setup();
  try {
    store.devices.create("Browser", "other");
    store.devices.create("Desk", "desktop");
    assert.equal(entry.applies(newsFacts(store)), false);
    store.devices.create("Pixel", "android");
    assert.equal(entry.applies(newsFacts(store)), true);
  } finally {
    done();
  }
});

test("the errands widget news applies only to paired Android phones", () => {
  const entry = NEWS.find((item) => item.id === "car-phone-widget");
  assert.ok(entry);
  assert.equal(entry.since, "2.18.1");
  const { store, done } = setup();
  try {
    assert.equal(entry.applies(newsFacts(store)), false);
    store.devices.create("Browser", "other");
    store.devices.create("Desk", "desktop");
    store.devices.create("Phone", "ios");
    assert.equal(entry.applies(newsFacts(store)), false);
    store.devices.create("Android phone", "android");
    assert.equal(entry.applies(newsFacts(store)), true);
    assert.ok(newsAction(entry.id, 0));
  } finally {
    done();
  }
});

test("prepared greeting news applies to owners with a paired device", () => {
  const entry = NEWS.find((item) => item.id === "voice-instant-greeting");
  assert.ok(entry);
  assert.equal(entry.since, "2.18.1");
  const { store, done } = setup();
  try {
    assert.equal(entry.applies(newsFacts(store)), false);
    store.devices.create("Desk", "desktop");
    assert.equal(entry.applies(newsFacts(store)), true);
    assert.ok(newsAction(entry.id, 0));
  } finally {
    done();
  }
});

test("contextual connection news only reaches owners with a private MCP server", () => {
  const entry = NEWS.find((item) => item.id === "mcp-context");
  assert.ok(entry);
  const { store, done } = setup();
  try {
    assert.equal(entry.applies(newsFacts(store)), false);
    store.settings.set("mcp_servers", JSON.stringify({ mcpServers: { acme: { url: "https://example.com/mcp" } } }));
    assert.equal(entry.applies(newsFacts(store)), true);
    assert.equal(newsFacts(store).mcp, 1);
  } finally {
    done();
  }
});

test("compacting the chats' file is told only while a big store keeps its free space", async () => {
  const compact = NEWS.find((item) => item.id === "store-compact");
  assert.ok(compact);
  const GB = 1024 ** 3;
  let size: StoreSize = { bytes: 4 * GB, free_bytes: GB, incremental: false };
  const { store, news, done } = setup({ entries: [compact], storeSize: () => size });
  try {
    ownerWrote(store);
    assert.equal(compact.applies(newsFacts(store)), false, "no size known, nothing told");
    assert.equal(compact.applies(newsFacts(store, { storeSize: { ...size, bytes: 100 * 1024 * 1024 } })), false);
    assert.equal(compact.applies(newsFacts(store, { storeSize: { ...size, incremental: true } })), false);
    size = { ...size, incremental: true };
    assert.deepEqual((await news.atBoot("2.12.5")).told, [], "a compacted store is not told");
    size = { ...size, incremental: false };
    assert.deepEqual((await news.atBoot("2.12.5")).told, [compact.id]);
  } finally {
    done();
  }
});

test("public ingress news applies to widget or channel owners and is told once without publishing anything", async () => {
  const publicNews = NEWS.find((item) => item.id === "restricted-public-ingress");
  assert.ok(publicNews);
  const { store, news, notices, done } = setup({ entries: [publicNews] });
  try {
    ownerWrote(store);
    assert.equal(publicNews.applies(newsFacts(store)), false);
    assert.deepEqual((await news.atBoot("2.11.0")).told, []);
    const widget = aWidget(store);
    assert.equal(publicNews.applies(newsFacts(store)), true);
    assert.deepEqual((await news.atBoot("2.11.0")).told, [publicNews.id]);
    assert.equal(notices.length, 1);
    assert.equal(store.surfaces.get(widget.id)?.share_path, undefined);
    assert.equal(store.settings.read("webhooks").mode, "off");
    assert.deepEqual((await news.atBoot("2.11.0")).told, []);
    store.surfaces.remove(widget.id);
    const channel = {
      id: "tg",
      type: "telegram",
      label: "Telegram",
      enabled: true,
      agent_id: "superagent",
      strangers: "pair",
      concurrency: "steer",
      owner_thread: "home",
    } as const;
    store.settings.write("channels", [channel]);
    assert.equal(publicNews.applies(newsFacts(store)), true);
  } finally {
    done();
  }
});

test("coordinated update news only applies to owners with a paired Desktop", () => {
  const { store, done } = setup();
  try {
    const update = NEWS.find((item) => item.id === "coordinated-desktop-update");
    assert.ok(update);
    assert.equal(update.applies(newsFacts(store)), false);
    store.devices.create("Phone", "android");
    assert.equal(update.applies(newsFacts(store)), false);
    store.devices.create("Computer", "desktop");
    assert.equal(update.applies(newsFacts(store)), true);
  } finally {
    done();
  }
});

test("a fresh install knows every entry and is told none, with no model call", async () => {
  const { store, llm, news, notices, done } = setup();
  try {
    aWidget(store);
    const r = await news.atBoot();
    assert.deepEqual(r.told, []);
    assert.equal(llm.calls.length, 0);
    assert.equal(notices.length, 0);
    assert.ok(news.list().every((e) => e.seen));
    ownerWrote(store);
    await news.atBoot();
    assert.equal(llm.calls.length, 0, "known from the start: never told later");
  } finally {
    done();
  }
});

test("an upgrade with nothing that applies sends nothing to the model", async () => {
  const { store, llm, news, notices, done } = setup();
  try {
    ownerWrote(store);
    const r = await news.atBoot("2.7.2");
    assert.deepEqual(r.told, []);
    assert.equal(llm.calls.length, 0, "no widgets: the kit's news does not apply");
    assert.equal(notices.length, 0);
    const kit = news.list().find((e) => e.id === "artifacts-kit");
    assert.equal(kit?.seen, false, "kept for when it applies");
    assert.equal(kit?.applies, false);
  } finally {
    done();
  }
});

test("an upgrade with one entry that applies runs one capped, toolless call and tells it once", async () => {
  const { store, llm, news, notices, done } = setup();
  try {
    ownerWrote(store);
    aWidget(store);
    const r = await news.atBoot("2.7.2");
    assert.deepEqual(r.told, ["artifacts-kit"]);
    assert.equal(r.voiced, true);
    assert.equal(llm.calls.length, 1);
    const call = llm.calls[0];
    assert.deepEqual(call?.tools, [], "no tools");
    assert.ok(call?.maxOutputTokens && call.maxOutputTokens <= 500, "a small output cap");
    const input = String(call?.messages.at(-1)?.content);
    assert.ok(input.length < 900, `a compact input (${input.length} chars)`);
    assert.match(input, /remember their last reading/);
    assert.match(input, /their language \(es\)/);
    assert.match(input, /one or two short sentences/);
    assert.match(input, /in \*\*bold\*\*/, "the one thing that matters stands out");
    assert.match(String(call?.messages[0]?.content), /You are Roby/);

    assert.equal(notices.length, 1);
    const [notice] = notices;
    assert.equal(notice?.thread, "home");
    assert.match(notice?.body.text ?? "", /widgets ahora recuerdan/);
    assert.deepEqual(
      notice?.body.buttons?.map((b) => b.label),
      ["Actualizar mis widgets", "Convertir uno en app"],
      "one entry: its own actions, in the owner's language",
    );
    const home = store.threads.get("home");
    assert.equal(home?.unread, 1);
    assert.ok(store.messages.list("home", 10).some((m) => m.author.kind === "agent"));

    assert.ok(news.list().find((e) => e.id === "artifacts-kit")?.seen, "seen once delivered");
    await news.atBoot("2.7.3");
    assert.equal(llm.calls.length, 1, "told once");
  } finally {
    done();
  }
});

test("the offer names the buttons as the owner sees them, in their language", async () => {
  const spanish = setup({ entries: [entry("a")] });
  try {
    ownerWrote(spanish.store);
    await spanish.news.atBoot("2.7.2");
    const input = String(spanish.llm.calls[0]?.messages.at(-1)?.content);
    assert.match(input, /then offer: "Hacer a", "Otro a"\./);
    assert.doesNotMatch(input, /"Do a"/);
    assert.deepEqual(
      spanish.notices[0]?.body.buttons?.map((b) => b.label),
      ["Hacer a", "Otro a"],
    );
  } finally {
    spanish.done();
  }
  const english = setup({ entries: [entry("a")] });
  try {
    english.store.settings.set("owner_language", "en");
    ownerWrote(english.store);
    await english.news.atBoot("2.7.2");
    const input = String(english.llm.calls[0]?.messages.at(-1)?.content);
    assert.match(input, /then offer: "Do a", "Other a"\./);
  } finally {
    english.done();
  }
});

test("several entries at once: the message names one and points to Help for the rest", async () => {
  const { store, llm, news, done } = setup({ entries: [entry("a"), entry("b"), entry("c")] });
  try {
    ownerWrote(store);
    await news.atBoot("2.7.2");
    const input = String(llm.calls[0]?.messages.at(-1)?.content);
    assert.match(input, /Do not list the rest: say the whole list is in Help › What's new/);
  } finally {
    done();
  }
});

test("the list carries each entry's words for the person and its actions with what they ask", () => {
  const { news, done } = setup({ entries: [entry("a")] });
  try {
    const [item] = news.list();
    assert.deepEqual(item?.title, { en: "Title a", es: "Título a" });
    assert.deepEqual(item?.about, { en: "About a.", es: "Sobre a." });
    assert.deepEqual(item?.actions[0], { label: { en: "Do a", es: "Hacer a" }, prompt: "Please do a." });
  } finally {
    done();
  }
});

test("the news go on with a conversation under way, and greet only after a silence", async () => {
  const talking = setup({ entries: [entry("a")] });
  try {
    ownerWrote(talking.store);
    await talking.news.atBoot("2.7.2");
    const input = String(talking.llm.calls[0]?.messages.at(-1)?.content);
    assert.match(input, /\[last talk\] The owner last wrote 1 min ago\./);
    assert.match(input, /mid-conversation: go on as in a chat, with no greeting/);
  } finally {
    talking.done();
  }
  const quiet = setup({ entries: [entry("a")] });
  try {
    quiet.store.messages.add({
      thread_id: "home",
      author: { kind: "user" },
      parts: [{ type: "text", text: "hola" }],
      at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    });
    await quiet.news.atBoot("2.7.2");
    const input = String(quiet.llm.calls[0]?.messages.at(-1)?.content);
    assert.match(input, /The owner last wrote 2 days ago\./);
    assert.match(input, /open with one short greeting for the time of day/);
  } finally {
    quiet.done();
  }
});

test("a failed model call marks nothing seen: the next start tries again", async () => {
  const failing = setup({ fail: true });
  try {
    ownerWrote(failing.store);
    aWidget(failing.store);
    await assert.rejects(failing.news.atBoot("2.7.2"), /provider down/);
    assert.equal(failing.notices.length, 0);
    assert.equal(failing.news.list().find((e) => e.id === "artifacts-kit")?.seen, false);
  } finally {
    failing.done();
  }
});

test("several entries: one action each, at most three, and the rest counted in the message", async () => {
  const entries = ["a", "b", "c", "d", "e"].map((id) => entry(id));
  const { store, llm, news, notices, done } = setup({ entries });
  try {
    ownerWrote(store);
    const r = await news.atBoot();
    assert.deepEqual(r.told, ["a", "b", "c", "d", "e"]);
    assert.equal(llm.calls.length, 1, "one message for all of them");
    assert.deepEqual(
      notices[0]?.body.buttons?.map((b) => b.label),
      ["Hacer a", "Hacer b", "Hacer c"],
    );
    assert.match(String(llm.calls[0]?.messages.at(-1)?.content), /there are 2 more things/);
  } finally {
    done();
  }
});

test("news from a release the install was already on when news began are known, not told", async () => {
  const entries = [entry("old", "2.7.0"), entry("new", "2.7.3")];
  const { store, news, done } = setup({ entries });
  try {
    ownerWrote(store);
    const r = await news.atBoot("2.7.2");
    assert.deepEqual(r.told, ["new"]);
    assert.ok(news.list().every((e) => e.seen));
  } finally {
    done();
  }
});

test("without an API model one line goes out in English: the first in bold, the rest counted", async () => {
  const { store, llm, news, notices, done } = setup({ models: [] });
  try {
    ownerWrote(store);
    aWidget(store);
    const r = await news.atBoot("2.7.2");
    assert.equal(r.voiced, false);
    assert.equal(llm.calls.length, 0);
    const text = notices[0]?.body.text ?? "";
    assert.match(text, /^APX has something new for you: \*\*Widgets remember and can become apps\*\*/);
    assert.match(text, /Update my widgets, or Make one an app/);
    assert.doesNotMatch(text, /\n- /, "no list: the Help menu has the rest");
  } finally {
    done();
  }
});

test("a replay tells the given entry again; an unknown id is refused", async () => {
  const { store, llm, news, done } = setup();
  try {
    ownerWrote(store);
    await news.atBoot();
    const r = await news.tell(["artifacts-kit"]);
    assert.deepEqual(r.told, ["artifacts-kit"], "told even though no widget makes it apply");
    assert.equal(llm.calls.length, 1);
    await assert.rejects(news.tell(["nope"]), /no such news: nope/);
  } finally {
    done();
  }
});

test("a channel button carries the entry and action, and fits Telegram's 64 bytes", () => {
  for (const e of NEWS)
    e.actions.forEach((a, i) => {
      const id = buttonId.news(e.id, i);
      assert.ok(Buffer.byteLength(id) <= 64, id);
      const b = parseButton(id);
      assert.deepEqual(b, { kind: "news", entry: e.id, index: i });
      assert.equal(newsAction(e.id, i)?.prompt, a.prompt);
    });
  assert.equal(newsAction("artifacts-kit", 9), undefined);
});

test("Google news reach an owner without Calendar; mail alerts only a secretary owner who can read Gmail", () => {
  const { store, news, done } = setup({ noGoogle: true });
  try {
    const applies = (id: string) => news.list().find((n) => n.id === id)?.applies;
    assert.equal(applies("google"), true, "nothing connected yet");
    assert.equal(applies("mail-alerts"), false);

    store.settings.set("google_account:google-calendar", "owner@example.com");
    assert.equal(applies("google"), false, "Calendar already connected: nothing to tell");

    store.settings.set("google_account:gmail", "owner@example.com");
    store.settings.set("google_client:gmail", "apx");
    store.settings.write("profile", { id: "secretary", values: {} });
    assert.equal(applies("mail-alerts"), false, "APX's sign-in only sends mail");
    store.settings.set("google_client:gmail", "own");
    assert.equal(applies("mail-alerts"), true);
    store.settings.write("profile", { id: null, values: {} });
    assert.equal(applies("mail-alerts"), false, "without the secretary nobody reads mail");
  } finally {
    done();
  }
});

test("attention hours news reach only an owner whom contacts write to on a channel", () => {
  const { store, news, done } = setup();
  try {
    const applies = () => news.list().find((n) => n.id === "channel-hours")?.applies;
    assert.equal(applies(), false, "nobody but the owner");
    const saved = store.persons.create({ name: "Northwind Buyer", role: "contact" });
    assert.equal(applies(), false, "a saved contact nobody hears from on a channel");
    store.persons.link(saved.id, { channel: "tg", external_id: "2201" });
    assert.equal(applies(), true);
  } finally {
    done();
  }
});

test("settings changed from chat reach every owner, with no contacts or channels yet", () => {
  const { news, done } = setup({ entries: NEWS });
  try {
    assert.equal(news.list().find((n) => n.id === "super-agent-settings")?.applies, true);
  } finally {
    done();
  }
});

test("more integrations reach an owner who connected one; new channels an owner with a channel", () => {
  const { store, news, done } = setup();
  try {
    const applies = (id: string) => news.list().find((n) => n.id === id)?.applies;
    assert.equal(applies("more-apps"), false, "no integration yet");
    assert.equal(applies("more-channels"), false, "no channel yet");
    store.settings.set("mcp_servers", JSON.stringify({ mcpServers: { notion: { command: "npx" }, acme: {} } }));
    assert.equal(applies("more-apps"), true, "a catalog one counts; the owner's own servers do not");
    const telegram = {
      id: "telegram",
      type: "telegram",
      label: "Telegram",
      enabled: true,
      agent_id: "superagent",
    } as const;
    store.settings.write("channels", [{ ...telegram, strangers: "pair", concurrency: "steer", owner_thread: "home" }]);
    assert.equal(applies("more-channels"), true);
  } finally {
    done();
  }
});

test("the prompt review is offered to an owner whose agents have instructions of their own, with its skill", () => {
  const { store, done } = setup();
  try {
    const review = NEWS.find((item) => item.id === "agent-prompts");
    assert.ok(review);
    store.agents.upsert({ id: "plain", name: "Plain", role: "Helper", kind: "agent", browser_profile: "shared" });
    assert.equal(review.applies(newsFacts(store)), false, "no agent with a prompt of its own");
    store.agents.upsert({
      id: "dev",
      name: "Dev",
      role: "Developer",
      kind: "agent",
      browser_profile: "shared",
      prompt: "You report to Ana. Do not push unless authorized.",
    });
    assert.equal(review.applies(newsFacts(store)), true);
    assert.match(review.text, /load_skill apx-agents/);
    assert.match(review.text, /Change nothing until the owner says yes/);
  } finally {
    done();
  }
});

test("agents working across projects is told to an owner with a teammate of the super-agent and a project", () => {
  const { store, done } = setup();
  try {
    const reach = NEWS.find((item) => item.id === "agents-reach");
    assert.ok(reach);
    assert.equal(reach.applies(newsFacts(store)), false, "no project of the owner's to work across");
    store.projects.upsert({ id: "acme", name: "Acme" });
    assert.equal(reach.applies(newsFacts(store)), true);
    for (const a of store.agents.list().filter((x) => x.kind !== "secretary")) store.agents.archive(a.id);
    assert.equal(reach.applies(newsFacts(store)), false, "the super-agent alone has no teammate to tell about");
    assert.match(reach.text, /change nothing until the owner says yes/);
  } finally {
    done();
  }
});

test("research's offer reaches a fresh install when research is turned on, and only once", async () => {
  const entry = NEWS.find((item) => item.id === "research-from-chat");
  assert.ok(entry);
  const { store, news, notices, done } = setup({ entries: [entry] });
  try {
    assert.deepEqual((await news.atBoot()).told, [], "a fresh install is told nothing at start");
    assert.equal(entry.applies(newsFacts(store)), false, "it is about research, which is off");
    store.settings.write("discovery", { ...store.settings.read("discovery"), enabled: true });
    assert.equal(newsFacts(store).research, true);
    assert.deepEqual((await news.offer(entry.id)).told, [entry.id], "seen at start, still offered once turned on");
    assert.deepEqual((await news.offer(entry.id)).told, [], "never offered twice");
    assert.equal(notices.length, 1);
    assert.deepEqual(
      notices[0]?.body.buttons?.map((b) => b.label),
      ["Cargar mi información para la investigación"],
    );
  } finally {
    done();
  }
});
