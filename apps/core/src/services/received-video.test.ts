// What reaches ffmpeg from a chat, decoded for real: ordinary recordings give a picture, and a file that only claims
// to be a video does not get to read another one or reach a decoder nobody's phone needs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { tempDir } from "../testkit/platform.ts";
import { chatPreviews } from "./chat-preview.ts";
import { videoPosters } from "./video-poster.ts";

const encoders = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout ?? "";
/** Without ffmpeg APX makes no pictures at all, and there is nothing to decode here. */
function canEncode(t: TestContext, ...names: string[]): boolean {
  const missing = names.filter((n) => !encoders.includes(` ${n} `));
  if (missing.length) t.diagnostic(`no ffmpeg with ${missing.join(", ")} on this computer`);
  return !missing.length;
}

function studio(dir: string) {
  const posters = videoPosters(path.join(dir, "posters"));
  const preview = chatPreviews(dir);
  let n = 0;
  const record = (file: string) => ({
    id: `med_${++n}`,
    kind: "file" as const,
    created_at: "",
    mime: "video/mp4",
    bytes: fs.statSync(file).size,
    path: file,
  });
  return {
    /** A test pattern of `size` lasting `s` seconds, encoded with `args`, in a file called `name`. */
    film(name: string, size: string, s: number, args: string[], rate = 10): string {
      const file = path.join(dir, name);
      const pattern = `testsrc=s=${size}:r=${rate}:d=${s}`;
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", pattern, ...args, file]);
      return file;
    },
    poster: (file: string) => posters.of(`med_p${++n}`, file),
    async chat(file: string, variant: "poster" | "preview"): Promise<number | undefined> {
      return (await preview(record(file), variant).catch(() => undefined))?.bytes;
    },
  };
}

const H264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];

test("a phone's recording gets its picture and its preview, in the formats phones and browsers make", async (t) => {
  await using tmp = tempDir("apx-video-");
  const s = studio(tmp.path);
  const sound = ["-f", "lavfi", "-i", "sine=d=1", "-shortest"];
  for (const [name, args] of [
    ["clip.mp4", [...sound, ...H264, "-c:a", "aac"]],
    ["clip.mov", [...sound, "-c:v", "libx265", "-tag:v", "hvc1", "-pix_fmt", "yuv420p", "-c:a", "aac"]],
    ["vp8.webm", [...sound, "-c:v", "libvpx", "-c:a", "libopus"]],
    ["vp9.webm", [...sound, "-c:v", "libvpx-vp9", "-c:a", "libopus"]],
    ["old.mp4", [...sound, "-c:v", "mpeg4", "-c:a", "aac"]],
  ] as const) {
    if (!canEncode(t, "libx264", ...args.filter((a) => encoders.includes(` ${a} `) || a.startsWith("lib")))) continue;
    const file = s.film(name, "320x240", 1, [...args]);
    assert.ok((await s.poster(file))?.length, `${name}: poster`);
    assert.ok(await s.chat(file, "poster"), `${name}: chat poster`);
    assert.ok(await s.chat(file, "preview"), `${name}: chat preview`);
  }
});

test("a playlist sent as a video never shows the file it names", async (t) => {
  if (!canEncode(t, "libx264")) return;
  await using tmp = tempDir("apx-video-");
  const s = studio(tmp.path);
  s.film("private.mp4", "64x64", 2, ["-vf", "scale=out_range=pc", ...H264, "-color_range", "pc"]);
  const sent = path.join(tmp.path, "sent.mp4");
  fs.writeFileSync(sent, "ffconcat version 1.0\nfile private.mp4\nduration 2\nfile private.mp4\n");
  assert.equal(await s.poster(sent), undefined);
  assert.equal(await s.chat(sent, "poster"), undefined);
  assert.equal(await s.chat(sent, "preview"), undefined);
});

test("a codec no phone records in, or a frame too large, is not decoded", async (t) => {
  if (!canEncode(t, "libx264", "ffv1")) return;
  await using tmp = tempDir("apx-video-");
  const s = studio(tmp.path);
  const rare = s.film("rare.mkv", "64x64", 1, ["-c:v", "ffv1"]);
  const huge = s.film("huge.mp4", "7680x4320", 1, [...H264, "-preset", "ultrafast"], 2);
  for (const file of [rare, huge]) {
    assert.equal(await s.poster(file), undefined, file);
    assert.equal(await s.chat(file, "poster"), undefined, file);
    assert.equal(await s.chat(file, "preview"), undefined, file);
  }
});

test("a very tall video gives a poster of an ordinary size", async (t) => {
  if (!canEncode(t, "libx264")) return;
  await using tmp = tempDir("apx-video-");
  const s = studio(tmp.path);
  const jpg = await s.poster(s.film("tall.mp4", "16x1600", 1, H264));
  assert.ok(jpg);
  const { height = 0 } = await (await import("sharp")).default(jpg).metadata();
  assert.ok(height > 0 && height <= 854, String(height));
});

test("a video past ten minutes keeps its picture and is played from the original", async (t) => {
  if (!canEncode(t, "libx264")) return;
  await using tmp = tempDir("apx-video-");
  const s = studio(tmp.path);
  const long = s.film("long.mp4", "64x64", 660, H264, 1);
  assert.ok(await s.chat(long, "poster"));
  assert.equal(await s.chat(long, "preview"), undefined);
});
