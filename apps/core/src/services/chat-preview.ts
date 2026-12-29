import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { MediaRecord } from "../domain/media.ts";
import { receivedVideo } from "./received-video.ts";
import { CHAT_VIDEO } from "./video-cache.ts";

const run = promisify(execFile);
type Variant = "poster" | "preview";
/** A longer video gets no preview: cut short it would pass for the whole one, so the phone opens the original. */
const PREVIEW_S = 10 * 60;
async function encode(input: string, out: string, variant: Variant) {
  const args = [
    ...receivedVideo(input, variant === "preview" ? ["-t", String(PREVIEW_S + 10)] : []),
    "-map",
    "0:V:0",
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
  ];
  if (variant === "poster") {
    const { stdout } = await run(
      "ffmpeg",
      [
        ...args,
        "-frames:v",
        "1",
        "-vf",
        "scale=360:480:force_original_aspect_ratio=decrease",
        "-f",
        "image2pipe",
        "-c:v",
        "mjpeg",
        "pipe:1",
      ],
      { encoding: "buffer", timeout: 8000, killSignal: "SIGKILL" },
    );
    const sharp = (await import("sharp")).default;
    await sharp(stdout).webp({ quality: 74 }).toFile(out);
  } else {
    const { stdout } = await run(
      "ffmpeg",
      [
        ...args,
        "-progress",
        "pipe:1",
        "-map",
        "0:a:0?",
        "-vf",
        "scale='if(gt(iw,ih),min(854,iw),min(480,iw))':'if(gt(iw,ih),min(480,ih),min(854,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "26",
        "-maxrate",
        "900k",
        "-bufsize",
        "1500k",
        "-g",
        "48",
        "-c:a",
        "aac",
        "-ac",
        "2",
        "-b:a",
        "80k",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        out,
      ],
      { timeout: 60000, killSignal: "SIGKILL" },
    );
    const seconds = Number(/.*^out_time_us=(\d+)/ms.exec(stdout)?.[1] ?? 0) / 1e6;
    if (seconds > PREVIEW_S) throw new Error("Video too long for a preview");
  }
}

export function chatPreviews(home: string, make = encode) {
  const dir = path.join(home, ...CHAT_VIDEO.split("/"));
  const jobs = new Map<string, Promise<number>>();
  // What a core that stopped half way left; the first conversion waits, so its own is never taken for one.
  const swept = readdir(dir)
    .catch(() => [])
    .then((names) =>
      Promise.all(names.filter((n) => n.endsWith(".partial")).map((n) => rm(path.join(dir, n), { force: true }))),
    )
    .catch(() => {});
  async function build(input: string, file: string, variant: Variant) {
    const temp = `${file}.${randomUUID()}.partial`;
    await swept;
    // A read that looked before another one finished arrives here with the preview already made.
    const made = (await stat(file).catch(() => undefined))?.size;
    if (made) return made;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      await make(input, temp, variant);
      const { size } = await stat(temp);
      if (!size) throw new Error("Empty preview");
      await rename(temp, file);
      return size;
    } finally {
      await rm(temp, { force: true });
    }
  }
  return async (record: MediaRecord, variant: Variant) => {
    const source = await stat(record.path);
    if (source.size !== record.bytes || !source.isFile()) throw new Error("Incomplete video");
    const version = createHash("sha256").update(`${source.size}:${source.mtimeMs}`).digest("hex").slice(0, 16);
    const file = path.join(dir, `${record.id}-${version}.${variant}`);
    let bytes = (await stat(file).catch(() => undefined))?.size;
    if (!bytes) {
      let job = jobs.get(file);
      if (!job) {
        if (
          jobs.size >= 6 ||
          (variant === "preview" && [...jobs.keys()].filter((k) => k.endsWith(".preview")).length >= 2)
        )
          throw new Error("Video encoder busy");
        job = build(record.path, file, variant).finally(() => jobs.delete(file));
        jobs.set(file, job);
      }
      bytes = await job;
    }
    return { path: file, bytes, mime: variant === "poster" ? "image/webp" : "video/mp4" };
  };
}
