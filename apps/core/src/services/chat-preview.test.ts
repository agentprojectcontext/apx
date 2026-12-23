import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { chatPreviews } from "./chat-preview.ts";

test("concurrent preview reads share one conversion, keep poster separate and never replace the original", async () => {
  await using tmp = tempDir();
  const file = path.join(tmp.path, "original");
  await writeFile(file, "source");
  const record = { id: "med_test", kind: "file" as const, created_at: "", mime: "video/mp4", bytes: 6, path: file };
  let count = 0;
  const preview = chatPreviews(tmp.path, async (_, out, variant) => {
    count++;
    await writeFile(out, variant);
    if (count === 1) throw new Error("failed");
  });
  await assert.rejects(preview(record, "preview"), /failed/);
  const results = await Promise.all([preview(record, "preview"), preview(record, "preview")]);
  assert.equal(results[0]?.bytes, 7);
  assert.equal((await preview(record, "poster")).mime, "image/webp");
  assert.equal(await readFile((await preview(record, "preview")).path, "utf8"), "preview");
  assert.equal(count, 3);
  assert.equal(await readFile(file, "utf8"), "source");
});

test("a conversion cut short by a stopped core leaves nothing behind once APX makes another", async () => {
  await using tmp = tempDir();
  const file = path.join(tmp.path, "original");
  await writeFile(file, "source");
  const dir = path.join(tmp.path, "cache", "chat-video-v1");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "med_old-a.preview.x.partial"), "half");
  await writeFile(path.join(dir, "med_old-a.preview"), "whole");
  const preview = chatPreviews(tmp.path, async (_, out) => writeFile(out, "made"));
  const record = { id: "med_new", kind: "file" as const, created_at: "", mime: "video/mp4", bytes: 6, path: file };
  const made = await preview(record, "preview");
  assert.deepEqual((await readdir(dir)).sort(), ["med_old-a.preview", path.basename(made.path)].sort());
});
