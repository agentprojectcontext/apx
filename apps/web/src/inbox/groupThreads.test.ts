import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thread } from "@apx/protocol";
import {
  archivedThreads,
  bundleChats,
  delegatedByChat,
  inboxEntries,
  listedThreads,
  ofTask,
  pinnedFirst,
  standsAlone,
  unreadListed,
  unreadUnder,
  unreadWhere,
} from "./groupThreads.ts";

const thread = (id: string, extra: Partial<Thread> = {}): Thread =>
  ({
    id,
    kind: "loose",
    title: id,
    agent_ids: ["superagent"],
    state: "completed",
    preview: "",
    unread: 0,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: `2026-10-0${id.length}T10:00:00Z`,
    ...extra,
  }) as Thread;

/** The Inbox's rows in order, a bundle's chats in its place. */
const rows = (threads: Record<string, Thread>, opts: Parameters<typeof inboxEntries>[1] = {}) =>
  inboxEntries(threads, opts).flatMap((e) => (e.kind === "thread" ? [e.thread.id] : e.threads.map((t) => t.id)));

/** Every shape a task's chat comes in, unread, plus one chat of the owner's. */
const taskChats = {
  chat: thread("chat", { unread: 1, preview: "Inventory by hand" }),
  talk: thread("talk", { about_task: "task_inventory", unread: 1, preview: "Inventory" }),
  home: thread("home", { kind: "task", unread: 1, preview: "Inventory" }),
  work: thread("work", { task_id: "task_inventory", unread: 1, preview: "Inventory" }),
  session: thread("session", {
    kind: "code",
    engine: "claude",
    project_id: "p_acme",
    parent_id: "home",
    cwd: "/different/folder",
    task_id: "task_inventory",
    unread: 2,
    preview: "Inventory",
  }),
  fromwork: thread("fromwork", { kind: "code", engine: "claude", parent_id: "work", unread: 1, preview: "Inventory" }),
  asked: thread("asked", { kind: "a2a", parent_id: "home", project_id: "p_acme", unread: 1, preview: "Inventory" }),
  deeper: thread("deeper", { kind: "a2a", parent_id: "asked", unread: 1, preview: "Inventory" }),
  old: thread("old", { task_id: "task_inventory", archived: true, preview: "Inventory" }),
};

test("a task's chats are in no list: not as rows, unread, search results nor archived, in the Inbox or a project", () => {
  assert.deepEqual(rows(taskChats, { routines: true }), ["chat"]);
  assert.deepEqual(rows(taskChats, { query: "inventory" }), ["chat"]);
  assert.deepEqual(unreadListed(taskChats, { routines: true }), ["chat"]);
  assert.deepEqual(archivedThreads(taskChats, {}), []);
  for (const list of [rows, unreadListed, listedThreads])
    assert.deepEqual(list(taskChats, { projectId: "p_acme" }), [], "nor in the project it works in");
  const { chat: _, ...only } = taskChats;
  assert.deepEqual(inboxEntries(only, { routines: true }), [], "with only a task's chats the Inbox is empty");
});

test("a task's chat is told without its caller loaded: by its own task, or by the task's chat it hangs from", () => {
  assert.deepEqual(rows({ session: taskChats.session }, { projectId: "p_acme" }), []);
  const asked = { asked: taskChats.asked };
  assert.deepEqual(rows(asked), ["asked"], "nothing says yet that its caller is a task's");
  assert.deepEqual(rows(asked, { taskHomes: new Set(["home"]) }), []);
});

test("a chat of the owner's is not a task's, whatever it delegated, and a loop of callers ends", () => {
  const threads = {
    chat: thread("chat"),
    kid: thread("kid", { kind: "a2a", parent_id: "chat" }),
    code: thread("code", { kind: "code", engine: "claude", parent_id: "chat" }),
    loopa: thread("loopa", { kind: "a2a", parent_id: "loopb" }),
    loopb: thread("loopb", { kind: "a2a", parent_id: "loopa" }),
  };
  for (const t of Object.values(threads)) assert.equal(ofTask(t, threads), false, t.id);
  assert.deepEqual(rows(threads).sort(), ["chat", "code"]);
});

test("pinned chats come first within their group, newest first among each kind", () => {
  const list = [thread("a"), thread("bb", { pinned: true }), thread("ccc"), thread("dddd", { pinned: true })];
  assert.deepEqual(
    [...list].sort(pinnedFirst).map((t) => t.id),
    ["dddd", "bb", "ccc", "a"],
  );
});

test("a pinned chat tops the list, the rest newest first", () => {
  const threads = {
    a: thread("a", { pinned: true }),
    bb: thread("bb", { agent_ids: ["vera"] }),
    ccc: thread("ccc"),
  };
  assert.deepEqual(rows(threads), ["a", "ccc", "bb"]);
});

test("archived chats leave the list and are listed apart", () => {
  const threads = {
    a: thread("a", { pinned: true }),
    bb: thread("bb", { state: "working" }),
    ccc: thread("ccc", { archived: true }),
  };
  assert.deepEqual(rows(threads), ["a", "bb"]);
  assert.deepEqual(
    archivedThreads(threads, {}).map((t) => t.id),
    ["ccc"],
  );
});

test("routine runs that told something show only when the owner lists them; quiet or running ones never", () => {
  const all = {
    a: thread("a"),
    bb: thread("bb", { kind: "routine", title: "golf · 10/12/26" }),
    ccc: thread("ccc", { kind: "routine", archived: true }),
    dddd: thread("dddd", { kind: "routine", state: "working" }),
    eeeee: thread("eeeee", { kind: "routine", state: "input-required" }),
  };
  const ids = (routines: boolean) => rows(all, { routines }).sort();
  assert.deepEqual(ids(false), ["a"]);
  assert.deepEqual(ids(true), ["a", "bb", "eeeee"]);
});

test("a chat's delegated chats hang under it, newest first, and never as rows of their own", () => {
  const threads = {
    home: thread("home", { kind: "home" }),
    a: thread("a", { kind: "a2a", parent_id: "home" }),
    ccc: thread("ccc", { kind: "a2a", parent_id: "home" }),
    bb: thread("bb", { kind: "a2a", parent_id: "home", archived: true }),
    dddd: thread("dddd"),
  };
  assert.deepEqual(
    delegatedByChat(threads)
      .get("home")
      ?.map((t) => t.id),
    ["ccc", "a"],
    "archived ones left out",
  );
  assert.equal(delegatedByChat(threads), delegatedByChat(threads), "one pass per snapshot");
  assert.deepEqual(rows(threads).sort(), ["dddd", "home"]);
  // Mark all as read reads what the list shows: the rows and what hangs under them.
  assert.deepEqual(
    listedThreads(threads, {})
      .map((t) => t.id)
      .sort(),
    ["a", "ccc", "dddd", "home"],
  );
  const unread = { ...threads, ccc: { ...threads.ccc, unread: 2 }, dddd: { ...threads.dddd, unread: 1 } };
  assert.deepEqual(unreadListed(unread, {}).sort(), ["ccc", "dddd"], "a delegated chat's unread goes too");
});

test("a chat delegated into a project from Home is listed in that project, and only under Home in the Inbox", () => {
  const threads = {
    home: thread("home", { kind: "home" }),
    sub: thread("sub", { kind: "a2a", parent_id: "home", project_id: "p_acme" }),
    mine: thread("mine", { project_id: "p_acme" }),
    near: thread("near", { kind: "a2a", parent_id: "mine", project_id: "p_acme" }),
    lost: thread("lost", { kind: "a2a", parent_id: "gone" }),
  };
  assert.equal(standsAlone(threads.sub, threads, "p_acme"), true);
  assert.equal(standsAlone(threads.sub, threads), false, "in the Inbox it hangs under Home");
  assert.equal(standsAlone(threads.near, threads, "p_acme"), false, "its caller is in the project too");
  assert.equal(standsAlone(threads.lost, threads), true, "its caller is not loaded");
  assert.deepEqual(rows(threads, { projectId: "p_acme" }).sort(), ["mine", "sub"]);
  assert.equal(rows(threads).includes("sub"), false, "listed once, under its caller");
});

test("chats on one channel account go together where its newest chat is", () => {
  const on = (account: string) => ({ channel: { id: account, conversation: "c1" } }) as Partial<Thread>;
  const list = [
    thread("a", on("wa_sales")),
    thread("b"),
    thread("c", on("mail")),
    thread("d", on("wa_sales")),
    thread("e", on("wa_home")),
  ];
  const got = bundleChats(list).map(entryId);
  assert.deepEqual(got, ["wa_sales:a,d", "b", "mail:c", "wa_home:e"]);
  assert.deepEqual(bundleChats(list, false).map(entryId), ["a", "b", "c", "d", "e"], "not grouped by account");
});

const entryId = (e: ReturnType<typeof bundleChats>[number]) =>
  e.kind === "thread"
    ? e.thread.id
    : `${e.kind === "channel" ? e.account : "calls"}:${e.threads.map((t) => t.id).join(",")}`;

test("every call goes into one Calls row where the newest call is, grouped by account or not", () => {
  const list = [
    thread("a"),
    thread("b", { kind: "call" }),
    thread("c", { channel: { id: "wa_sales", conversation: "c1" } as Thread["channel"] }),
    thread("d", { kind: "call" }),
  ];
  assert.deepEqual(bundleChats(list).map(entryId), ["a", "calls:b,d", "wa_sales:c"]);
  assert.deepEqual(bundleChats(list, false).map(entryId), ["a", "calls:b,d", "c"]);
});

test("calls with any agent go into the same Calls row", () => {
  const list = [
    thread("b", { kind: "call", agent_ids: ["superagent"] }),
    thread("c", { kind: "call", agent_ids: ["dev"] }),
    thread("d", { kind: "call", agent_ids: ["design"] }),
  ];
  assert.deepEqual(bundleChats(list).map(entryId), ["calls:b,c,d"]);
});

test("what a call asked the super-agent hangs under the call, never as a row of its own", () => {
  const threads = {
    call: thread("call", { kind: "call" }),
    ask: thread("ask", { kind: "agent", parent_id: "call" }),
    other: thread("other", { kind: "agent" }),
  };
  assert.deepEqual(
    delegatedByChat(threads)
      .get("call")
      ?.map((t) => t.id),
    ["ask"],
  );
  assert.deepEqual(rows(threads).sort(), ["call", "other"]);
  assert.equal(standsAlone(threads.ask, { ask: threads.ask }), true, "its call is not loaded");
});

test("one tab's Mark all as read takes its chats and what hangs under them, nothing else", () => {
  const threads = {
    run: thread("run", { kind: "routine", routine_id: "r1", unread: 1 }),
    sub: thread("sub", { kind: "a2a", parent_id: "run", unread: 3 }),
    quiet: thread("quiet", { kind: "routine", routine_id: "r1" }),
    chat: thread("chat", { unread: 2, channel: { id: "acc_1" } as Thread["channel"] }),
    other: thread("other", { unread: 1, channel: { id: "acc_2" } as Thread["channel"] }),
  };
  assert.deepEqual(unreadUnder(threads, [threads.run, threads.quiet]).sort(), ["run", "sub"]);
  assert.deepEqual(unreadUnder(threads, [threads.chat]), ["chat"], "another tab's chats stay unread");
  assert.deepEqual(
    unreadWhere(threads, (t) => t.channel?.id === "acc_1"),
    ["chat"],
  );
  assert.deepEqual(unreadWhere(threads, (t) => !!t.channel).sort(), ["chat", "other"]);
});
