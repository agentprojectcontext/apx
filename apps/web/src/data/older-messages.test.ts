import assert from "node:assert/strict";
import { after, beforeEach, type TestContext, test } from "node:test";
import { type Message, Thread } from "@apx/protocol";
import { data } from "./state.ts";

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { location: { origin: "http://panel.example.test" } }),
});
const actions = { ...(await import("./actions.ts")), ...(await import("./olderMessages.ts")) };
after(() => {
  if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
  else Reflect.deleteProperty(globalThis, "window");
});
const initial = data.get();
beforeEach(() => data.set(initial));

const at = "2026-01-01T00:00:00Z";
const thread = Thread.parse({
  id: "thr_1",
  title: "Acme",
  kind: "loose",
  state: "idle",
  agent_ids: ["superagent"],
  created_at: at,
  updated_at: at,
});
const message = (seq: number, text = `m${seq}`): Message => ({
  id: `msg_${seq}`,
  seq,
  thread_id: "thr_1",
  author: { kind: "user" },
  parts: [{ type: "text", text }],
  created_at: at,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
const seqs = () => data.get().messages.thr_1?.map((m) => m.seq);

/** A core holding messages 1..total that answers threads.get pages like the real one. */
function core(t: TestContext, total: number) {
  const calls: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const p = JSON.parse(String(init.body)) as { limit: number; before?: number };
    calls.push(p);
    const top = Math.min(total, (p.before ?? total + 1) - 1);
    const from = Math.max(1, top - p.limit + 1);
    return Response.json({
      ok: true,
      result: { thread, messages: range(from, top), runs: [], more: from > 1 },
    });
  });
  return calls;
}

test("a chat opens on its newest page and reads earlier pages in front of it until there are none", async (t) => {
  const calls = core(t, 90);
  await actions.loadThread("thr_1");
  assert.deepEqual(calls[0], { thread: "thr_1", limit: actions.FIRST_PAGE, trim: true });
  assert.deepEqual(
    seqs(),
    range(51, 90).map((m) => m.seq),
  );
  assert.equal(data.get().older.thr_1, "more");

  await actions.loadOlder("thr_1");
  assert.deepEqual(calls[1], { thread: "thr_1", limit: actions.FIRST_PAGE, before: 51, trim: true });
  assert.deepEqual(
    seqs(),
    range(11, 90).map((m) => m.seq),
  );
  assert.equal(data.get().older.thr_1, "more");

  await actions.loadOlder("thr_1");
  assert.deepEqual(
    seqs(),
    range(1, 90).map((m) => m.seq),
  );
  assert.equal(data.get().older.thr_1, undefined, "the first message is here");
  await actions.loadOlder("thr_1");
  assert.equal(calls.length, 3, "nothing more to ask for");
});

test("a refetch keeps earlier pages already read when they reach the newest page", async (t) => {
  core(t, 90);
  await actions.loadThread("thr_1");
  await actions.loadOlder("thr_1");
  await actions.loadOlder("thr_1");
  await actions.refetchLoaded();
  assert.deepEqual(
    seqs(),
    range(1, 90).map((m) => m.seq),
  );
  assert.equal(data.get().older.thr_1, undefined);
});

test("a refetch after a gap drops what it cannot join and offers the earlier pages again", async (t) => {
  data.set({ threads: { thr_1: thread }, messages: { thr_1: range(1, 10) } });
  core(t, 90);
  await actions.loadThread("thr_1");
  assert.deepEqual(
    seqs(),
    range(51, 90).map((m) => m.seq),
    "no hole between 10 and 51",
  );
  assert.equal(data.get().older.thr_1, "more");
});

test("merging a newest page keeps live edits and deletions inside it, and older messages that join it", () => {
  const before = [...range(1, 5)];
  const edited = { ...message(4), parts: [{ type: "text" as const, text: "edited live" }] };
  const current = [...range(1, 3), edited, message(5)];
  const read = [message(3), message(5)]; // 4 was deleted in the core before the edit landed; then re-added live
  const merged = actions.mergeTranscript(read, before, current, true);
  assert.deepEqual(
    merged.map((m) => m.seq),
    [1, 2, 3, 4, 5],
  );
  assert.equal(merged[3], edited, "a live change beats the snapshot");
  const gone = actions.mergeTranscript([message(3), message(5)], before, before, true);
  assert.deepEqual(
    gone.map((m) => m.seq),
    [1, 2, 3, 5],
    "a message missing from the page is gone; older ones stay",
  );
});
