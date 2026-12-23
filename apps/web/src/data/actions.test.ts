import assert from "node:assert/strict";
import { after, beforeEach, type TestContext, test } from "node:test";
import { type Message, Surface, Thread } from "@apx/protocol";
import { ApxError } from "@apx/protocol/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useNotices } from "./notices.ts";
import { data } from "./state.ts";

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { location: { origin: "http://panel.example.test" } }),
});
const actions = await import("./actions.ts");
const { setLiveSocket } = await import("./socketCall.ts");
const { newChatId } = await import("./newChat.ts");
const { t: translate } = await import("../i18n/index.ts");
after(() => {
  if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
  else Reflect.deleteProperty(globalThis, "window");
});
const initial = data.get();
beforeEach(() => {
  data.set(initial);
});
test("loading all delegated chats counts only visible direct agent children, retaining external session access", async (t) => {
  const children = [
    { ...thread("helper"), kind: "a2a", parent_id: "parent" },
    { ...thread("consult"), kind: "agent", parent_id: "parent" },
    { ...thread("code"), kind: "code", engine: "claude", parent_id: "parent" },
    { ...thread("archived"), kind: "a2a", parent_id: "parent", archived: true },
    { ...thread("nested"), kind: "a2a", parent_id: "helper" },
  ].map((value) => Thread.parse(value));
  rpc(t, { "threads.list": { threads: children } });
  await actions.loadDelegated("parent");
  assert.equal(data.get().delegated.parent, 2);
  assert.ok(data.get().threads.code, "external sessions are still available to their task");
  assert.ok(data.get().threads.nested, "full descendant navigation is preserved");
});

const at = "2026-01-01T00:00:00Z";
const thread = (id = "thr_1", state = "idle") =>
  Thread.parse({ id, title: id, kind: "loose", state, agent_ids: ["superagent"], created_at: at, updated_at: at });
const message = (id: string, seq: number): Message => ({
  id,
  seq,
  thread_id: "thr_1",
  author: { kind: "user" },
  parts: [{ type: "text", text: id }],
  created_at: at,
});
const doc = () =>
  Surface.parse({
    id: "srf_1",
    name: "report",
    title: "Report",
    html: "<p>Acme</p>",
    pinned: false,
    app: false,
    version: 1,
    created_by: "owner",
    created_at: at,
    updated_at: at,
  });

function rpc(t: TestContext, replies: Record<string, unknown>) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls: [string, unknown][] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const method = url.split("/").at(-1) ?? "";
    const params: unknown = JSON.parse(String(init.body));
    calls.push([method, params]);
    assert.ok(Object.hasOwn(replies, method), `unexpected RPC ${method}`);
    const answer = replies[method];
    if (answer instanceof Error) throw answer;
    return Response.json({ ok: true, result: typeof answer === "function" ? await answer(params) : answer });
  });
  return calls;
}

for (const change of ["updated", "created", "deleted", "deleted-unloaded"] as const) {
  test(`bootstrap preserves a thread ${change} while its snapshot is pending`, async (t) => {
    const old = thread();
    const live = thread("thr_1", "working");
    data.set({ threads: change === "created" || change === "deleted-unloaded" ? {} : { thr_1: old } });
    const snapshot = Promise.withResolvers<unknown>();
    rpc(t, {
      "agents.list": { agents: [] },
      "projects.list": { projects: [], base: initial.base },
      "threads.list": { threads: change === "created" ? [] : [old] },
      "surfaces.list": () => snapshot.promise,
      "environments.status": { enabled: false },
      "browser.tabs": { tabs: [] },
      "jobs.list": { running: [], finished: [] },
      "engines.status": { engines: [] },
      "models.list": { engines: [] },
      "models.config": {},
      "marks.json": {},
    });
    const loading = actions.bootstrap();
    const deleted = change === "deleted" || change === "deleted-unloaded";
    if (deleted) (await import("./threadAdmin.ts")).forgetThreads(["thr_1"]);
    else data.set({ threads: { thr_1: live } });
    snapshot.resolve({ surfaces: [] });
    await loading;
    assert.equal(data.get().threads.thr_1, deleted ? undefined : live);
  });
}

test("sending renders an optimistic attachment once, then replaces it with the persisted message and run", async (t) => {
  const pending = Promise.withResolvers<unknown>();
  const calls = rpc(t, { "threads.send": () => pending.promise });
  data.set({ threads: { thr_1: thread() }, messages: { thr_1: [message("first", 1)] } });
  const sent = actions.send("thr_1", "Hello", {
    attachments: [
      { id: "img_1", kind: "image", name: "photo.png", mime: "image/png", bytes: 3 },
      { id: "audio_1", kind: "audio", name: "voice.ogg", mime: "audio/ogg", bytes: 4 },
      { id: "file_1", kind: "file", name: "report.pdf", mime: "application/pdf", bytes: 5 },
    ],
  });
  const optimistic = data.get().messages.thr_1?.at(-1);
  assert.ok(optimistic);
  assert.ok(optimistic.id.startsWith("local_"));
  assert.deepEqual(
    optimistic.parts.map((p) => p.type),
    ["text", "image", "audio", "file"],
  );
  assert.equal(data.get().threads.thr_1?.state, "submitted");
  const saved = message("saved", 2);
  pending.resolve({ message: saved, run: { id: "run_1", state: "submitted" } });
  await sent;
  assert.deepEqual(calls, [
    ["threads.send", { thread: "thr_1", text: "Hello", mode: "send", attachments: ["img_1", "audio_1", "file_1"] }],
  ]);
  assert.deepEqual(data.get().messages.thr_1, [message("first", 1), saved]);
  assert.equal(data.get().runs.run_1?.state, "submitted");
});

test("sending works without randomUUID and rejects missing randomness before sending or changing chat state", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const source = globalThis.crypto;
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
  });
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues: source.getRandomValues.bind(source) },
  });
  const calls = rpc(t, { "threads.send": { message: message("saved", 1) } });
  data.set({ threads: { thr_1: thread() } });
  await actions.send("thr_1", "HTTP draft");
  assert.equal(calls.length, 1);
  assert.deepEqual(data.get().messages.thr_1, [message("saved", 1)]);
  data.set({ threads: { thr_1: thread() } });
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: {} });
  await assert.rejects(actions.send("thr_1", "Keep this draft"), /secure request key generator/);
  assert.equal(calls.length, 1);
  assert.deepEqual(data.get().messages.thr_1, [message("saved", 1)]);
  assert.equal(data.get().threads.thr_1?.state, "idle");
  data.set({ threads: { thr_1: thread("thr_1", "submitted") } });
  await assert.rejects(actions.send("thr_1", "Still queued"), /secure request key generator/);
  assert.equal(data.get().threads.thr_1?.state, "submitted");
  assert.equal(calls.length, 1);
});

test("busy chats send to the transcript by default and queue only when explicitly chosen; failed sends remove placeholders", async (t) => {
  const replies: Record<string, unknown> = { "threads.send": { message: message("saved", 1) } };
  const calls = rpc(t, replies);
  data.set({ threads: { thr_1: thread("thr_1", "working") } });
  await actions.send("thr_1", "Direct");
  await actions.send("thr_1", "Later", { queue: true });
  assert.deepEqual(
    calls.map(([, p]) => p),
    [
      { thread: "thr_1", text: "Direct", mode: "send" },
      { thread: "thr_1", text: "Later", mode: "queue" },
    ],
  );
  assert.equal(data.get().threads.thr_1?.state, "working");
  const error = new Error("offline");
  replies["threads.send"] = error;
  data.set({ threads: { thr_1: thread() } });
  await assert.rejects(actions.send("thr_1", "Lost"), (e) => e === error);
  assert.equal(
    data.get().messages.thr_1?.some((m) => m.id.startsWith("local_")),
    false,
  );
  assert.equal(data.get().threads.thr_1?.state, "idle");
});

test("a failed send or late send failure cannot erase a turn that is still working", async (t) => {
  const replies: Record<string, unknown> = { "threads.send": new Error("offline") };
  rpc(t, replies);
  data.set({ threads: { thr_1: thread("thr_1", "working") } });
  await assert.rejects(actions.send("thr_1", "Direct"), /offline/);
  assert.equal(data.get().threads.thr_1?.state, "working");
  const pending = Promise.withResolvers<unknown>();
  replies["threads.send"] = () => pending.promise;
  data.set({ threads: { thr_1: thread() } });
  const sent = actions.send("thr_1", "Next");
  data.set({ threads: { thr_1: thread("thr_1", "working") } });
  pending.reject(new Error("late failure"));
  await assert.rejects(sent, /late failure/);
  assert.equal(data.get().threads.thr_1?.state, "working");
});

test("thread loading deduplicates pending reads and keeps locally optimistic messages in sequence order", async (t) => {
  const pending = Promise.withResolvers<unknown>();
  const calls = rpc(t, { "threads.get": () => pending.promise });
  const local = message("local_1", 2.5);
  data.set({ messages: { thr_1: [local] } });
  const loading = actions.loadThread("thr_1");
  pending.resolve({ thread: thread(), messages: [message("second", 2), message("first", 1)], runs: [] });
  await loading;
  assert.deepEqual(
    data.get().messages.thr_1?.map((m) => m.id),
    ["first", "second", "local_1"],
  );
  assert.equal(data.get().threadLoad.thr_1, "ready");
  assert.equal(calls.length, 1);
  data.set({ threadLoad: { thr_1: "loading" } });
  await actions.loadThread("thr_1");
  assert.equal(calls.length, 1);
});

test("a late transcript snapshot cannot put a dispatched message back in the tray", async (t) => {
  const pending = Promise.withResolvers<unknown>();
  rpc(t, { "threads.get": () => pending.promise });
  const queued: Message = { ...message("queued", 1), waiting: { until: "turn", run: "run_1" } };
  const visible: Message = { ...queued, seq: 3, waiting: { until: "turn", run: "run_1", place: "chat" } };
  data.set({ messages: { thr_1: [queued] } });
  const loading = actions.loadThread("thr_1");
  data.set({ messages: { thr_1: [visible] } });
  pending.resolve({ thread: thread(), messages: [queued], runs: [] });
  await loading;
  assert.deepEqual(data.get().messages.thr_1, [visible]);
});

test("failed transcript reads distinguish empty errors from cached transcripts, and reconnect refetches loaded chats", async (t) => {
  const replies: Record<string, unknown> = { "threads.get": new Error("offline") };
  const calls = rpc(t, replies);
  await actions.loadThread("missing");
  assert.equal(data.get().threadLoad.missing, "error");
  data.set({ messages: { thr_1: [message("saved", 1)] } });
  await actions.loadThread("thr_1");
  assert.equal(data.get().threadLoad.thr_1, "ready");
  replies["threads.get"] = { thread: thread(), messages: [message("new", 2)], runs: [] };
  const hide = actions.showTranscript("thr_1");
  await actions.refetchLoaded();
  hide();
  assert.equal(calls.length, 3);
  assert.deepEqual(
    data.get().messages.thr_1?.map((m) => m.id),
    ["new"],
  );
});

test("coming back re-reads only the transcripts on screen; one in memory off screen is read again when shown", async (t) => {
  let answered = Promise.withResolvers<void>();
  const calls = rpc(t, {
    "threads.get": () => {
      answered.resolve();
      return { thread: thread(), messages: [message("fresh", 3)], runs: [] };
    },
  });
  data.set({
    messages: { thr_1: [message("held", 1)], thr_2: [{ ...message("other", 1), thread_id: "thr_2" }] },
    threadLoad: { thr_1: "ready", thr_2: "ready" },
  });
  const hide = actions.showTranscript("thr_1");
  await actions.refetchLoaded();
  assert.deepEqual(
    calls.filter(([m]) => m === "threads.get").map(([, p]) => (p as { thread: string }).thread),
    ["thr_1"],
  );
  hide();
  answered = Promise.withResolvers<void>();
  // A read reaches the core without waiting: it is counted as soon as the transcript shows.
  const hideOther = actions.showTranscript("thr_2");
  await answered.promise;
  hideOther();
  assert.deepEqual(
    calls.filter(([m]) => m === "threads.get").map(([, p]) => (p as { thread: string }).thread),
    ["thr_1", "thr_2"],
  );
  // Shown again with nothing missed: no new read.
  actions.showTranscript("thr_2")();
  assert.equal(calls.filter(([m]) => m === "threads.get").length, 2);
});

test("transcripts past the kept number are dropped least recently used first, never one on screen", async (t) => {
  rpc(t, {
    "threads.get": ({ thread: id }: { thread: string }) => ({
      thread: thread(id),
      messages: [{ ...message(`m_${id}`, 1), thread_id: id }],
      runs: [],
    }),
  });
  const ids = Array.from({ length: 16 }, (_, i) => `keep_${i}`);
  const hide = actions.showTranscript(ids[0] as string);
  for (const id of ids) await actions.loadThread(id);
  hide();
  const held = Object.keys(data.get().messages).filter((id) => id.startsWith("keep_"));
  assert.equal(held.length, 12);
  assert.ok(held.includes("keep_0"), "the transcript on screen stays");
  assert.ok(!held.includes("keep_1") && held.includes("keep_15"), "the oldest unseen ones go first");
  assert.equal(data.get().threadLoad.keep_1, undefined, "a dropped one is read again when opened");
  assert.ok(actions.wasForgotten("keep_1"));
});

test("new chats preserve code policy, cache their transcript and reject malformed draft ids before calling core", async (t) => {
  const created = thread("new-thread");
  const calls = rpc(t, { "threads.create": created });
  assert.deepEqual(
    await actions.createThread({ agentId: "superagent", projectId: "prj_1", code: { write: "read-only" } }),
    created,
  );
  assert.deepEqual(calls[0], [
    "threads.create",
    { kind: "code", agent_id: "superagent", project_id: "prj_1", write: "read-only" },
  ]);
  assert.deepEqual(data.get().messages[created.id], []);
  assert.equal(data.get().threadLoad[created.id], "ready");
  await actions.makeChat(newChatId({ agent: "superagent" }));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ["threads.create", { kind: "loose", agent_id: "superagent" }]);
  await assert.rejects(actions.makeChat("bad-id"), /not a new chat/);
  assert.equal(calls.length, 2);
});

test("new chat titles remain automatic while explicit names and code session settings are preserved", async (t) => {
  const calls = rpc(t, { "threads.create": thread("created") });
  await actions.makeChat(newChatId({ agent: "superagent", project: "prj_1" }));
  await actions.makeChat(newChatId({ agent: "superagent", project: "prj_1", code: true }));
  await actions.makeChat(newChatId({ agent: "superagent", engine: "codex" }));
  await actions.createThread({ agentId: "superagent", title: "Budget" });
  assert.deepEqual(calls, [
    ["threads.create", { kind: "loose", agent_id: "superagent", project_id: "prj_1" }],
    ["threads.create", { kind: "code", agent_id: "superagent", project_id: "prj_1", write: "ask" }],
    ["threads.create", { kind: "code", agent_id: "superagent", engine: "codex", title: "engine.newTitle" }],
    ["threads.create", { kind: "loose", agent_id: "superagent", title: "Budget" }],
  ]);
});

test("bulk read requests and cancellation leave unread counts and the server untouched", async (t) => {
  const { closeThreadDialog } = await import("./threadAdmin.ts");
  const calls = rpc(t, {});
  data.set({ threads: { unread: { ...thread("unread"), unread: 3 }, read: thread("read") } });
  const before = data.get().threads;
  await actions.markAllRead(["unread", "read", "missing"]);
  assert.deepEqual(calls, []);
  assert.deepEqual(data.get().threads, before);
  closeThreadDialog();
  assert.deepEqual(calls, []);
  assert.deepEqual(data.get().threads, before);
});

test("read actions avoid already-read or missing chats and mark unread chats locally before the server responds", async (t) => {
  const calls = rpc(t, { "threads.read": {} });
  data.set({ threads: { unread: { ...thread("unread"), unread: 3 }, read: thread("read") } });
  await Promise.all(["unread", "read", "missing"].map((id) => actions.markRead(id)));
  assert.deepEqual(calls, [["threads.read", { thread: "unread" }]]);
  assert.equal(data.get().threads.unread?.unread, 0);
});

test("surface operations retain fetched documents, update metadata, copy, publish and bound prompt size", async (t) => {
  const surface = doc();
  const updated = { ...surface, pinned: true };
  const shared = { ...updated, share_path: "/s/test-share" };
  const calls = rpc(t, {
    "surfaces.get": surface,
    "surfaces.update": updated,
    "surfaces.copy": { ...surface, id: "srf_copy" },
    "surfaces.share": shared,
    "surfaces.prompt": { run: "run_1" },
  });
  await actions.loadSurfaceDoc(surface.id);
  await actions.setSurfaceFlags(surface.id, { pinned: true, in_apps: false });
  await actions.copySurface(surface.id, undefined, true);
  assert.equal(await actions.shareSurface(surface.id, true), "/s/test-share");
  assert.equal(data.get().surfaces.srf_1?.pinned, true);
  assert.equal(data.get().surfaceDocs.srf_1?.html, surface.html);
  assert.equal(data.get().surfaceDocs.srf_1?.share_path, "/s/test-share");
  assert.equal(data.get().surfaces.srf_copy?.id, "srf_copy");
  await actions.surfacePrompt(surface.id, "x".repeat(5000));
  assert.deepEqual(calls.at(-1), ["surfaces.prompt", { surface: "srf_1", text: "x".repeat(4000) }]);
  assert.deepEqual(calls[2], ["surfaces.copy", { surface: "srf_1", project_id: null, pinned: true }]);
});

test("a widget's document is read over the live socket, never queued behind the panel's HTTP requests", async (t) => {
  const surface = doc();
  const calls = rpc(t, { "surfaces.get": surface });
  const overSocket: [string, unknown][] = [];
  setLiveSocket({
    call: (async (method: string, params: unknown) => {
      overSocket.push([method, params]);
      return surface;
    }) as never,
  });
  t.after(() => setLiveSocket(undefined));
  await actions.loadSurfaceDoc(surface.id);
  assert.deepEqual(overSocket, [["surfaces.get", { surface: "srf_1" }]]);
  assert.deepEqual(calls, []);
  assert.equal(data.get().surfaceDocs.srf_1?.html, surface.html);

  // A socket that closed meanwhile: the same read goes over HTTP instead.
  data.set(initial);
  setLiveSocket({ call: (async () => Promise.reject(new Error("socket closed"))) as never });
  await actions.loadSurfaceDoc(surface.id);
  assert.deepEqual(calls, [["surfaces.get", { surface: "srf_1" }]]);
  assert.equal(data.get().surfaceDocs.srf_1?.html, surface.html);
});

test("browser actions update tabs without duplicates, preserve other tabs and encode screenshot mime", async (t) => {
  const tab = { tab: "t1", url: "https://example.com", title: "Acme", profile: "shared", control: { kind: "user" } };
  const replies: Record<string, unknown> = {
    "browser.open": tab,
    "browser.control": { ...tab, control: { kind: "idle" } },
    "browser.screenshot": { mime: "image/jpeg", data: "AA==" },
    "browser.close": {},
    "browser.navigate": {},
    "browser.history": {},
    "browser.tabs": { tabs: [tab] },
  };
  const calls = rpc(t, replies);
  assert.equal(await actions.browserOpen(tab.url), "t1");
  await actions.browserOpen(tab.url);
  assert.equal(data.get().tabs.length, 1);
  await actions.browserControl("t1", "idle");
  assert.equal(data.get().tabs[0]?.control.kind, "idle");
  assert.equal(await actions.screenshot("t1"), "data:image/jpeg;base64,AA==");
  await actions.browserNavigate("t1", "https://example.com/prices");
  await actions.browserHistory("t1", "back");
  await actions.browserClose("t1");
  assert.deepEqual(data.get().tabs, []);
  assert.ok(
    calls.some(
      ([method, params]) =>
        method === "browser.navigate" &&
        JSON.stringify(params) === JSON.stringify({ tab: "t1", url: "https://example.com/prices", by: "operator" }),
    ),
  );
  replies["browser.open"] = new Error("offline");
  assert.equal(await actions.browserOpen(tab.url), undefined);
  replies["browser.tabs"] = new Error("offline");
  await actions.loadTabs();
  assert.deepEqual(data.get().tabs, []);
});

test("browser cookie reads do not request a desktop-only operation while no browser node is available", async (t) => {
  const replies: Record<string, unknown> = {
    "system.health": { subsystems: { browser: { status: "off" } } },
    "browser.cookie_sources": { sources: [{ id: "firefox", family: "firefox" }] },
    "browser.cookie_domains": { domains: [{ domain: "example.com", count: 1 }] },
    "browser.import_cookies": { imported: 1, skipped: 2, failed: 1 },
  };
  const calls = rpc(t, replies);
  assert.deepEqual(await actions.cookieSources(), []);
  assert.deepEqual(calls, [["system.health", {}]]);
  replies["system.health"] = { subsystems: { browser: { status: "ok" } } };
  assert.deepEqual(await actions.cookieSources(), [{ id: "firefox", family: "firefox" }]);
  assert.deepEqual(await actions.cookieDomains("firefox", "example"), [{ domain: "example.com", count: 1 }]);
  await actions.importCookies("firefox", ["example.com"]);
  assert.deepEqual(calls.at(-1), [
    "browser.import_cookies",
    { source: "firefox", domains: ["example.com"], profile: "shared" },
  ]);
});

test("stop, input responses and compaction target the selected entity and keep approval scope", async (t) => {
  const calls = rpc(t, {
    "jobs.cancel": {},
    "threads.cancel": {},
    "runs.respond": {},
    "threads.compact": { compacted: false, reason: "short chat" },
  });
  await actions.cancelJob("job_1");
  await actions.cancel("thr_1");
  await actions.respond("input_1", { decision: "approve", scope: "session" });
  await actions.compactThread("thr_1");
  assert.deepEqual(calls, [
    ["jobs.cancel", { job: "job_1" }],
    ["threads.cancel", { thread: "thr_1" }],
    ["runs.respond", { input: "input_1", decision: "approve", scope: "session" }],
    ["threads.compact", { thread: "thr_1" }],
  ]);
});

test("an unavailable input refreshes its saved card and the attention tray even without a live event", async (t) => {
  const input = {
    type: "input",
    input_id: "in_1",
    kind: "question",
    prompt: "Which draft?",
    state: "pending",
  } as const;
  const pending: Message = { ...message("msg_1", 1), parts: [input] };
  const expired: Message = { ...pending, parts: [{ ...input, state: "expired" }] };
  const calls = rpc(t, {
    "runs.respond": new ApxError({ code: "conflict", message: "Unavailable", detail: { reason: "input_unavailable" } }),
    "threads.get": { thread: thread(), messages: [expired], runs: [] },
    "notifications.list": { notifications: [], unread: 0 },
  });
  data.set({ messages: { thr_1: [pending] } });
  await actions.respond("in_1", { text: "Blue" });
  assert.deepEqual(calls, [
    ["runs.respond", { input: "in_1", text: "Blue" }],
    ["threads.get", { thread: "thr_1", limit: actions.FIRST_PAGE, trim: true }],
    ["notifications.list", {}],
  ]);
  assert.deepEqual(data.get().messages.thr_1, [expired]);
});

test("a reload keeps a sent copy until its message is stored, and never shows both", () => {
  const sent = (id: string, seq: number, text: string): Message => ({
    ...message(id, seq),
    parts: [{ type: "text", text }],
  });
  const copy = sent("local_1", 4.5, "Is the Acme folder there?");
  const older = sent("msg_1", 2, "Is the Acme folder there?");
  assert.deepEqual(actions.pendingCopies([copy], [older]), [copy], "an older message with the same words is not it");
  assert.deepEqual(actions.pendingCopies([copy], [older, sent("msg_5", 5, "Is the Acme folder there?")]), []);
  assert.deepEqual(actions.pendingCopies([older, copy], [sent("msg_5", 5, "Something else")]), [copy]);
});

for (const kind of ["thread", "project", "delegated"] as const) {
  for (const [from, to] of [
    ["idle", "working"],
    ["working", "idle"],
    ["working", "input-required"],
  ]) {
    test(`${kind} reads cannot replace a live ${to} state with an older ${from} snapshot`, async (t) => {
      const old = thread("thr_1", from);
      const live = thread("thr_1", to);
      const pending = Promise.withResolvers<unknown>();
      data.set({ threads: { thr_1: old } });
      rpc(t, { [kind === "thread" ? "threads.get" : "threads.list"]: () => pending.promise });
      const loading =
        kind === "thread"
          ? actions.loadThread("thr_1")
          : kind === "project"
            ? actions.loadProjectThreads("read-project")
            : actions.loadDelegated("parent");
      data.set({ threads: { thr_1: live } });
      pending.resolve(kind === "thread" ? { thread: old, messages: [], runs: [], more: false } : { threads: [old] });
      await loading;
      assert.equal(data.get().threads.thr_1, live);
    });
  }
  for (const loaded of [false, true]) {
    test(`${kind} reads cannot resurrect a deleted ${loaded ? "loaded" : "unloaded"} thread`, async (t) => {
      const old = thread();
      const pending = Promise.withResolvers<unknown>();
      data.set({ threads: loaded ? { thr_1: old } : {} });
      rpc(t, { [kind === "thread" ? "threads.get" : "threads.list"]: () => pending.promise });
      const loading =
        kind === "thread"
          ? actions.loadThread("thr_1")
          : kind === "project"
            ? actions.loadProjectThreads("read-project")
            : actions.loadDelegated("parent");
      (await import("./threadAdmin.ts")).forgetThreads(["thr_1"]);
      pending.resolve(
        kind === "thread" ? { thread: old, messages: [message("gone", 1)], runs: [], more: false } : { threads: [old] },
      );
      await loading;
      assert.equal(data.get().threads.thr_1, undefined);
      assert.equal(data.get().messages.thr_1, undefined);
    });
  }
}

test("a send whose answer was lost tries again with the draft's key and shows the message once", async (t) => {
  const keys: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    keys.push((init.headers as Record<string, string>)["idempotency-key"] ?? "");
    if (keys.length === 1) throw new DOMException("signal timed out", "TimeoutError");
    return Response.json({ ok: true, result: { message: message("saved", 1) } });
  });
  data.set({ threads: { thr_1: thread() }, messages: { thr_1: [] } });
  await actions.send("thr_1", "Plan the Acme launch", { key: "draft-1" });
  assert.deepEqual(keys, ["draft-1", "draft-1"]);
  assert.deepEqual(data.get().messages.thr_1, [message("saved", 1)]);
});

/** The newest notice at the bottom, as the panel shows it. */
const said = () => renderToStaticMarkup(createElement(() => useNotices().at(-1)?.text));

test("a message that never left says why; only a lost answer says APX did not answer", async (t) => {
  let asked = 0;
  t.mock.method(globalThis, "fetch", async () => {
    asked++;
    throw new DOMException("signal timed out", "TimeoutError");
  });
  data.set({ threads: { thr_1: thread() }, messages: { thr_1: [] } });
  const random = t.mock.method(crypto, "randomUUID", () => {
    throw new Error("Random source refused");
  });
  await assert.rejects(actions.send("thr_1", "Keep my draft"), /Random source refused/);
  assert.equal(asked, 0);
  assert.equal(said(), translate("error.send", { error: "Random source refused" }));
  random.mock.restore();
  await assert.rejects(actions.send("thr_1", "Keep my draft"));
  assert.equal(asked, 3);
  assert.equal(said(), translate("error.sendLost"));
});
