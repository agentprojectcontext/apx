// The owner's cleanup by age: old chat files go and their messages say so, what something holds stays, finished
// commands' output goes while running ones and the job rows stay, and models list what they are for.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Part } from "@apx/protocol";
import { say, scriptedLlm, startCore } from "./engine/testkit.ts";
import { createStorageItems } from "./storage-items.ts";
import { createOldFiles } from "./storage-old.ts";

const DAY = 86_400_000;
const KB = 1024;

let env: Awaited<ReturnType<typeof startCore>>;
before(async () => {
  env = await startCore({ llm: scriptedLlm(() => say("Ready")) });
});
after(async () => {
  await env?.core.close();
  env?.cleanup();
});

/** A file in a chat folder, kept as media of `thread`. */
function file(rel: string, thread?: string, mime = "image/jpeg") {
  const abs = path.join(env.home, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.alloc(4 * KB, 1));
  const kind = mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : "file";
  return env.core.store.media.add({ kind, mime, bytes: 4 * KB, path: abs, thread_id: thread, prompt: "photo.jpg" });
}

test("old chat files go, their messages say so, and what something holds stays", async () => {
  const { store } = env.core;
  const chat = store.threads.create({ kind: "loose", title: "Errands", agent_ids: ["superagent"] });
  const pinned = store.threads.create({ kind: "loose", title: "Pinned", agent_ids: ["superagent"] });
  store.threads.arrange(pinned.id, { pinned: true });
  const gone = file("media/uploads/2026-01-01/aaaaaaaa-0000-4000-8000-000000000001.jpg", chat.id);
  const sent = file("media/sent/2026-01-01/aaaaaaaa-0000-4000-8000-000000000002.pdf", chat.id, "application/pdf");
  const inPinned = file("media/uploads/2026-01-01/aaaaaaaa-0000-4000-8000-000000000003.jpg", pinned.id);
  const inNote = file("media/uploads/2026-01-01/aaaaaaaa-0000-4000-8000-000000000004.jpg", chat.id);
  const inWidget = file("media/uploads/2026-01-01/aaaaaaaa-0000-4000-8000-000000000005.jpg", chat.id);
  const sticker = file("media/uploads/2026-01-01/aaaaaaaa-0000-4000-8000-000000000006.jpg", chat.id);
  const made = file("media/2026-01-01/aaaaaaaa-0000-4000-8000-000000000007.png", chat.id);
  const message = store.messages.add({
    thread_id: chat.id,
    author: { kind: "user" },
    parts: [
      { type: "text", text: "Here" },
      { type: "image", media_id: gone.id, alt: "image" },
      { type: "file", media_id: sent.id, mime: sent.mime, name: "invoice.pdf", bytes: 4 * KB },
    ],
    quiet: true,
  });
  store.memories.add({
    scope: "global",
    text: "The storefront photo is aaaaaaaa-0000-4000-8000-000000000004.jpg",
    source: "owner",
  });
  store.surfaces.upsert({
    name: "board",
    title: "Board",
    html: `<img src="media:${inWidget.id}">`,
    created_by: "superagent",
  });
  store.stickers.add({ platform: "whatsapp", hash: "h1", media_id: sticker.id });

  // Everything was made now: 100 days on, all of it is older than 90 days but not than 180.
  const later = Date.now() + 100 * DAY;
  let told = 0;
  const old = createOldFiles({
    home: env.home,
    store: store.mediaAging,
    limits: { maxEntries: 10_000, deadlineMs: 60_000, now: () => later },
    changed: () => told++,
  });
  const preview = await old.preview();
  const by = Object.fromEntries(preview.ages.map((a) => [a.days, a]));
  assert.equal(by[90]?.files, 2, "the received photo and the sent copy");
  assert.equal(by[90]?.kept, 4, "pinned chat, memory note, widget, sticker");
  assert.equal(by[90]?.files_bytes, 8 * KB);
  assert.equal(by[180]?.files, 0);

  assert.deepEqual(await old.clear({ days: 180, files: true, jobs: true }), { freed_bytes: 0, files: 0, jobs: 0 });
  const r = await old.clear({ days: 90, files: true, jobs: false });
  assert.equal(r.files, 2);
  assert.ok(r.freed_bytes >= 8 * KB);
  assert.equal(told, 1);
  assert.ok(!fs.existsSync(gone.path) && !fs.existsSync(sent.path));
  assert.ok(!fs.existsSync(path.dirname(sent.path)), "an emptied date folder goes");
  for (const m of [inPinned, inNote, inWidget, sticker, made]) {
    assert.ok(fs.existsSync(m.path), `kept: ${path.relative(env.home, m.path)}`);
    assert.ok(store.media.get(m.id));
  }
  assert.equal(store.media.get(gone.id), undefined);
  const parts = store.messages.list(chat.id).find((m) => m.id === message.id)?.parts as Part[];
  assert.equal(parts[0]?.type, "text");
  for (const p of parts.slice(1)) {
    assert.ok("removed_at" in p && p.removed_at, `${p.type} marked removed`);
    assert.ok("media_id" in p && p.media_id, "the part keeps what it was");
  }
  assert.equal((await old.preview()).ages.find((a) => a.days === 90)?.files, 0);
});

test("finished commands' output goes by age; a running command's and the job rows stay", async () => {
  const { store } = env.core;
  const chat = store.threads.create({ kind: "loose", title: "Build", agent_ids: ["superagent"] });
  const log = (id: string) => {
    const p = path.join(env.home, "jobs", `${id}.log`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "output\n");
    return p;
  };
  const done = store.jobs.create({ thread_id: chat.id, title: "pnpm test", cwd: env.home, background: false });
  store.jobs.finish(done.id, "completed", 0);
  const running = store.jobs.create({ thread_id: chat.id, title: "pnpm dev", cwd: env.home, background: true });
  const finishedLog = log(done.id);
  const runningLog = log(running.id);
  // A log whose row went with its chat: its own time says how old it is.
  const orphan = log("job_00000000orphan");
  const long = new Date(Date.now() - 400 * DAY);
  fs.utimesSync(orphan, long, long);

  const now = createOldFiles({ home: env.home, store: store.mediaAging });
  const today = (await now.preview()).ages.find((a) => a.days === 30);
  assert.equal(today?.jobs, 1, "only the orphan is old today");

  const later = createOldFiles({
    home: env.home,
    store: store.mediaAging,
    limits: { maxEntries: 10_000, deadlineMs: 60_000, now: () => Date.now() + 40 * DAY },
  });
  const r = await later.clear({ days: 30, files: false, jobs: true });
  assert.equal(r.jobs, 2);
  assert.ok(!fs.existsSync(finishedLog) && !fs.existsSync(orphan));
  assert.ok(fs.existsSync(runningLog), "a running command keeps its output");
  assert.equal(store.jobs.get(done.id)?.exit_code, 0, "the job's row keeps its result");
});

test("through the protocol: counting and removing by age, and models with what they are for", async () => {
  const counted = await env.client.call("storage.old", {});
  assert.deepEqual(
    counted.ages.map((a) => a.days),
    [30, 90, 180],
  );
  const r = await env.client.call("storage.old.clear", { days: 180, files: true, jobs: true });
  assert.equal(r.files, 0, "nothing in this home is that old");

  const models = path.join(env.home, "models");
  fs.mkdirSync(models, { recursive: true });
  fs.writeFileSync(path.join(models, "ggml-base.bin"), Buffer.alloc(8 * KB, 1));
  fs.writeFileSync(path.join(models, "ggml-small.bin"), Buffer.alloc(4 * KB, 1));
  fs.writeFileSync(path.join(models, "ggml-large.bin.part"), Buffer.alloc(KB, 1));
  const items = createStorageItems({ home: env.home, modelsInUse: () => [path.join(models, "ggml-base.bin")] });
  assert.deepEqual(
    items.listModels().map((m) => [m.id, m.purpose, m.name, m.in_use]),
    [
      ["ggml-base.bin", "transcription", "base", true],
      ["ggml-small.bin", "transcription", "small", false],
    ],
  );
  assert.throws(() => items.deleteModel("ggml-base.bin"), /voice notes use/);
  assert.throws(() => items.deleteModel("../apx.db"));
  assert.equal(items.deleteModel("ggml-small.bin").freed_bytes, 4 * KB);
  assert.ok(fs.existsSync(path.join(models, "ggml-base.bin")));
  assert.ok(fs.existsSync(path.join(env.home, "apx.db")));
  const listed = await env.client.call("storage.models.list", {});
  assert.deepEqual(
    listed.models.map((m) => m.id),
    ["ggml-base.bin"],
  );
});

test("a reference created between removal slices protects the remaining files", async () => {
  const { store } = env.core;
  const chat = store.threads.create({ kind: "loose", title: "Live cleanup references", agent_ids: ["superagent"] });
  const media = store.tx(() =>
    Array.from({ length: 401 }, (_, index) =>
      file(`media/uploads/2026-01-01/slice-${index}.txt`, chat.id, "text/plain"),
    ),
  );
  let protectedBetweenSlices = false;
  const old = createOldFiles({
    home: env.home,
    store: {
      ...store.mediaAging,
      forget: (ids, at) => {
        store.mediaAging.forget(ids, at);
        if (!protectedBetweenSlices && media.some((m) => fs.existsSync(m.path))) {
          store.threads.arrange(chat.id, { pinned: true });
          protectedBetweenSlices = true;
        }
      },
    },
    limits: { maxEntries: 10_000, deadlineMs: 60_000, now: () => Date.now() + 100 * DAY },
  });
  const removed = await old.clear({ days: 90, files: true, jobs: false });
  assert.ok(protectedBetweenSlices, "the pin was saved with files still awaiting removal");
  assert.ok(removed.files > 0 && removed.files < media.length);
  const kept = media.filter((m) => fs.existsSync(m.path));
  assert.ok(kept.length > 0);
  for (const m of kept) assert.ok(store.media.get(m.id));
});

for (const protection of ["pinned chat", "memory note"] as const) {
  test(`a ${protection} created after the cleanup snapshot keeps its file`, async () => {
    const { store } = env.core;
    const chat = store.threads.create({ kind: "loose", title: "Concurrent reference", agent_ids: ["superagent"] });
    const media = file(`media/uploads/2026-01-01/${protection.replaceAll(" ", "-")}.txt`, chat.id, "text/plain");
    const message = store.messages.add({
      thread_id: chat.id,
      author: { kind: "user" },
      parts: [{ type: "file", media_id: media.id, mime: media.mime, name: "reference.txt", bytes: media.bytes }],
      quiet: true,
    });
    let protectedAfterSnapshot = false;
    const protect = () => {
      if (protectedAfterSnapshot) return;
      protectedAfterSnapshot = true;
      if (protection === "pinned chat") store.threads.arrange(chat.id, { pinned: true });
      else store.memories.add({ scope: "global", text: `Keep ${media.id}`, source: "owner" });
    };
    const old = createOldFiles({
      home: env.home,
      store: {
        ...store.mediaAging,
        held: () => {
          const snapshot = store.mediaAging.held();
          if (protection === "pinned chat") protect();
          return snapshot;
        },
        quoted: () => {
          const snapshot = store.mediaAging.quoted();
          if (protection === "memory note") protect();
          return snapshot;
        },
      },
      limits: { maxEntries: 10_000, deadlineMs: 60_000, now: () => Date.now() + 100 * DAY },
    });
    await old.clear({ days: 90, files: true, jobs: false });
    assert.ok(protectedAfterSnapshot);
    assert.ok(fs.existsSync(media.path), "a new live reference prevents removing its file");
    assert.ok(store.media.get(media.id), "the referenced media row stays");
    const kept = store.messages.list(chat.id).find((m) => m.id === message.id)?.parts[0];
    assert.ok(kept && !("removed_at" in kept && kept.removed_at));
  });
}
