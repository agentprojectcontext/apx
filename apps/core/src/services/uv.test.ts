import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { createLog } from "../log.ts";
import { samePath } from "../paths.ts";
import { writeZip } from "../skills/zip.ts";
import { tempDir } from "../testkit/platform.ts";
import { createUv, fromTar } from "./uv.ts";

const log = createLog("test", true);
const none = () => undefined;

/** A tar archive holding these files (ustar headers, as uv's release is packed). */
function tar(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(`${Buffer.byteLength(body).toString(8).padStart(11, "0")}\0`, 124);
    head.write("0", 156);
    head.write("ustar\0", 257);
    parts.push(head, Buffer.from(body), Buffer.alloc((512 - (Buffer.byteLength(body) % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

test("uv's program is taken out of its release archive, and nothing else is", () => {
  const archive = tar({ "uv-aarch64-apple-darwin/uvx": "uvx program", "uv-aarch64-apple-darwin/uv": "uv program" });
  assert.equal(String(fromTar(archive, "uv-aarch64-apple-darwin/uv")), "uv program");
  assert.equal(fromTar(archive, "uv-aarch64-apple-darwin/ruff"), undefined);
});

test("the uv on this Mac is used and nothing is downloaded", async () => {
  await using tmp = tempDir("apx-uv-");
  const uv = createUv({ dir: tmp.path, log, find: () => "/opt/homebrew/bin/uv", fetchImpl: () => assert.fail() });
  assert.equal(await uv.path(), "/opt/homebrew/bin/uv");
});

test("a Mac without uv gets the published build into APX's folder, ready to run, once", async () => {
  await using tmp = tempDir("apx-uv-");
  const gz = zlib.gzipSync(tar({ "uv-aarch64-apple-darwin/uv": "uv program" }));
  let downloads = 0;
  const uv = createUv({
    dir: tmp.path,
    log,
    find: none,
    platform: "darwin",
    arch: "arm64",
    build: { name: "uv-aarch64-apple-darwin", sha: sha(gz) },
    fetchImpl: async () => {
      downloads++;
      return new Response(gz);
    },
  });
  assert.equal(uv.downloadable, true);
  assert.equal(uv.now(), undefined);
  const file = await uv.path();
  assert.equal(file, path.join(tmp.path, "uv"));
  assert.equal(fs.readFileSync(file, "utf8"), "uv program");
  if (process.platform !== "win32") assert.ok(fs.statSync(file).mode & 0o100, "it can run");
  assert.equal(await uv.path(), file);
  assert.equal(downloads, 1, "kept, not downloaded again");
});

test("a download that is not the published build is refused, leaves nothing, and is tried again", async () => {
  await using tmp = tempDir("apx-uv-");
  let downloads = 0;
  const uv = createUv({
    dir: tmp.path,
    log,
    find: none,
    platform: "darwin",
    arch: "arm64",
    fetchImpl: async () => {
      downloads++;
      return new Response(zlib.gzipSync(tar({ "uv-aarch64-apple-darwin/uv": "something else" })));
    },
  });
  await assert.rejects(uv.path(), /not the published build/);
  await assert.rejects(uv.path(), /not the published build/);
  assert.equal(downloads, 2);
  assert.deepEqual(fs.readdirSync(tmp.path), []);
});

test("uv stops an oversized streamed download even without Content-Length, then allows a retry", async () => {
  await using tmp = tempDir("apx-uv-");
  const name = "uv-test";
  const gz = zlib.gzipSync(tar({ [`${name}/uv`]: "uv program" }));
  let downloads = 0;
  let cancelled = false;
  const uv = createUv({
    dir: tmp.path,
    log,
    find: none,
    platform: "linux",
    arch: "x64",
    build: { name, sha: sha(gz) },
    fetchImpl: async () => {
      if (++downloads > 1) return new Response(gz);
      let sent = 0;
      const chunk = new Uint8Array(1024 * 1024);
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (++sent <= 67) controller.enqueue(chunk);
            else controller.close();
          },
          cancel() {
            cancelled = true;
          },
        }),
      );
    },
  });
  await assert.rejects(uv.path(), /archive exceeds the size limit/);
  assert.equal(cancelled, true);
  assert.deepEqual(fs.readdirSync(tmp.path), []);
  assert.equal(fs.readFileSync(await uv.path(), "utf8"), "uv program");
});

test("Windows extracts only uv.exe from its verified release and shares concurrent installation", async () => {
  await using tmp = tempDir("apx-uv-");
  const archive = writeZip([
    { path: "uv.exe", data: Buffer.from("uv program") },
    { path: "uvx.exe", data: Buffer.from("not needed") },
  ]);
  let downloads = 0;
  const uv = createUv({
    dir: tmp.path,
    log,
    find: none,
    platform: "win32",
    arch: "x64",
    build: { name: "uv-x86_64-pc-windows-msvc", sha: sha(archive) },
    fetchImpl: async (url) => {
      assert.match(String(url), /uv-x86_64-pc-windows-msvc\.zip$/);
      downloads++;
      return new Response(archive);
    },
  });
  const [first, second] = await Promise.all([uv.path(), uv.path()]);
  assert.equal(first, second);
  assert.equal(path.basename(first), "uv.exe");
  assert.equal(fs.readFileSync(first, "utf8"), "uv program");
  assert.deepEqual(fs.readdirSync(tmp.path), ["uv.exe"]);
  assert.equal(downloads, 1);
});

test("locked installs skip an unusable host and replace an outdated cached uv with the verified build", async () => {
  await using tmp = tempDir("apx-uv-");
  const host = path.join(tmp.path, "host-uv");
  const file = path.join(tmp.path, "uv.exe");
  fs.writeFileSync(host, "unusable");
  fs.writeFileSync(file, "old");
  const archive = writeZip([{ path: "uv.exe", data: Buffer.from("published") }]);
  let downloads = 0;
  const uv = createUv({
    dir: tmp.path,
    log,
    find: () => host,
    platform: "win32",
    arch: "x64",
    build: { name: "uv-test", sha: sha(archive) },
    fetchImpl: async () => {
      downloads++;
      return new Response(archive);
    },
    execHelp: async (bin, args) => {
      const build = fs.readFileSync(bin, "utf8");
      if (build === "unusable") throw new Error("cannot execute binary");
      if (build === "old" && args.includes("--no-bin")) throw new Error("unsupported flag");
      if (build === "published") throw new Error("first launch exceeded the short help timeout");
      return `Usage: uv ${args[0]} [OPTIONS]`;
    },
  });
  assert.ok(samePath(await uv.path(), host), "unlocked callers are unchanged");
  const [first, second] = await Promise.all([uv.path("locked"), uv.path("locked")]);
  assert.ok(samePath(first, file));
  assert.ok(samePath(second, file));
  assert.ok(samePath(await uv.path("locked"), file));
  assert.equal(downloads, 1);
  assert.equal(fs.readFileSync(file, "utf8"), "published");
  fs.writeFileSync(host, "updated host uv");
  assert.ok(samePath(await uv.path("locked"), host), "retests a host binary replaced at the same path");
  assert.equal(downloads, 1);
});

test("locked installs reuse the verified uv after restart without probing it or reaching GitHub", async () => {
  await using tmp = tempDir("apx-uv-");
  const published = Buffer.from("published");
  const archive = writeZip([{ path: "uv.exe", data: published }]);
  const deps = {
    dir: tmp.path,
    log,
    find: none,
    platform: "win32" as const,
    arch: "x64",
    build: { name: "uv-test", sha: sha(archive), programSha: sha(published) },
    execHelp: async () => {
      throw new Error("help probe timed out");
    },
  };
  const file = await createUv({ ...deps, fetchImpl: async () => new Response(archive) }).path("locked");
  let downloads = 0;
  const restarted = createUv({
    ...deps,
    fetchImpl: async () => {
      downloads++;
      throw new Error("GitHub unavailable");
    },
  });
  assert.ok(samePath(await restarted.path("locked"), file));
  assert.equal(downloads, 0);
  fs.writeFileSync(file, "modified!");
  await assert.rejects(restarted.path("locked"), /GitHub unavailable/);
  assert.equal(downloads, 1, "changed bytes must be checked again");
});

test("every supported desktop host has a verified uv build", () => {
  for (const platform of ["darwin", "linux", "win32"] as const) {
    for (const arch of ["x64", "arm64"]) {
      assert.equal(createUv({ dir: "unused", log, find: none, platform, arch }).downloadable, true);
    }
  }
});

test("unsupported systems do not advertise a uv download", () => {
  const uv = createUv({ dir: "unused", log, find: none, platform: "freebsd", arch: "x64" });
  assert.equal(uv.downloadable, false);
});
