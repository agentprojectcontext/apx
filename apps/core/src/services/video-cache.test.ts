// What APX makes from a chat's videos goes with them: deleting the chat leaves no picture of it in a cache.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { say, scriptedLlm, startCore } from "../engine/testkit.ts";
import { tempDir, waitFor } from "../testkit/platform.ts";
import { pruneVideoCaches } from "./video-cache.ts";

function put(home: string, rel: string): string {
  const file = path.join(home, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "made");
  return file;
}

test("what was made from a deleted video goes; the rest, and one being made, stays", async () => {
  await using tmp = tempDir("apx-video-cache-");
  const gone = [
    "cache/chat-video-v1/med_a1-f0.preview",
    "cache/chat-video-v1/med_a1-f0.poster",
    "media/posters/med_a1.jpg",
  ].map((f) => put(tmp.path, f));
  const kept = [
    "cache/chat-video-v1/med_b2-f0.preview",
    "cache/chat-video-v1/med_a1-f0.preview.u.partial",
    "media/posters/med_b2.jpg",
    "media/uploads/med_a1.mp4",
  ].map((f) => put(tmp.path, f));
  const r = await pruneVideoCaches(tmp.path, (id) => id === "med_b2");
  assert.deepEqual(r, { files: 3, freed_bytes: 12 });
  assert.deepEqual(gone.filter(fs.existsSync), []);
  assert.deepEqual(kept.filter(fs.existsSync), kept);
});

test("deleting a chat removes the pictures and previews of its videos, and no other chat's", async () => {
  const env = await startCore({ llm: scriptedLlm(() => say("Ready")) });
  try {
    const made = async (title: string) => {
      const t = await env.client.call("threads.create", { kind: "loose", agent_id: "superagent", title });
      const data = Buffer.from("video").toString("base64");
      const { media } = await env.client.call("media.upload", {
        name: "clip.mp4",
        mime: "video/mp4",
        data,
        thread: t.id,
      });
      return {
        thread: t.id,
        files: [`cache/chat-video-v1/${media.id}-f0.preview`, `media/posters/${media.id}.jpg`].map((f) =>
          put(env.home, f),
        ),
      };
    };
    const deleted = await made("Acme");
    const other = await made("Northwind");
    await env.client.call("threads.delete", { thread: deleted.thread }, "del-1");
    await waitFor(() => !deleted.files.some(fs.existsSync), "the deleted chat's pictures to go");
    assert.deepEqual(other.files.filter(fs.existsSync), other.files);
  } finally {
    await env.core.close();
    env.cleanup();
  }
});
