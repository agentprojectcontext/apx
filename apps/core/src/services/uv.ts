// uv runs APX's own voice: the one on this computer, or else the build APX downloads into its own folder, so a Mac
// that got APX from its installer has a voice without a terminal. See DECISIONS.md#d-236.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { findProgram } from "../programs.ts";
import { readZip } from "../skills/zip.ts";
import { voiceProcessEnv } from "./voice-process-env.ts";

const RELEASE = "https://github.com/astral-sh/uv/releases/download/0.13.8";
const DOWNLOAD_MS = 10 * 60_000;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

async function readArchive(res: Response): Promise<Buffer> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("uv download: empty response");
  const limitError = () => new Error("uv download: archive exceeds the size limit");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    if (Number(res.headers.get("content-length")) > MAX_ARCHIVE_BYTES) throw limitError();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > MAX_ARCHIVE_BYTES) throw limitError();
      chunks.push(value);
    }
  } catch (err) {
    void reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}

/** The archive for each system the voice runs on, with the sha256 its release publishes. */
const BUILDS: Record<string, { name: string; sha: string }> = {
  "darwin-arm64": {
    name: "uv-aarch64-apple-darwin",
    sha: "6b71028a6b904f2ae3340ef52e595512de807d06c0a20eaef2f692581b246558",
  },
  "darwin-x64": {
    name: "uv-x86_64-apple-darwin",
    sha: "a04c2ffeac28b2003a2c13caf538ab425fcd7def3e4a41571f4a8fb370a66af3",
  },
  "linux-x64": {
    name: "uv-x86_64-unknown-linux-gnu",
    sha: "5acfd9177cfecf0bf87578f059728215ccc884388988f55f7a65041b57387d91",
  },
  "linux-arm64": {
    name: "uv-aarch64-unknown-linux-gnu",
    sha: "74f2f5c6024d397481db228db8fc25eed420db192243f88438c118e7e013e585",
  },
  "win32-x64": {
    name: "uv-x86_64-pc-windows-msvc",
    sha: "529e78a9cec6cd7e3e014f7ecd8bda0c113969d4ed0f2efeedb85c30943325b8",
  },
  "win32-arm64": {
    name: "uv-aarch64-pc-windows-msvc",
    sha: "59e6d919bed1f72035e622a7c930058f08a8931c4c78ceaf9f56e7fb74dd2c48",
  },
};

export function lockedUvCommands(o: {
  python: string;
  downloadsUrl: string;
  dir: string;
  executable: string;
  lock: string;
}): string[][] {
  return [
    [
      "python",
      "install",
      "--no-config",
      "--no-bin",
      "--no-registry",
      "--python-downloads-json-url",
      o.downloadsUrl,
      o.python,
    ],
    ["venv", "--no-project", "--no-config", "--managed-python", "--no-python-downloads", "--python", o.python, o.dir],
    [
      "pip",
      "install",
      "--no-config",
      "--default-index",
      "https://pypi.org/simple",
      "--require-hashes",
      "--only-binary",
      ":all:",
      "--python",
      o.executable,
      "-r",
      o.lock,
    ],
  ];
}

function uvHelp(bin: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { env: voiceProcessEnv(process.env), timeout: 5000, killSignal: "SIGKILL", windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
}

const lockedProbes = lockedUvCommands({
  python: "cpython-3.12.12",
  downloadsUrl: "file:///unused.json",
  dir: "unused",
  executable: "unused",
  lock: "unused.txt",
});

export type Uv = {
  /** uv already here (on this computer or downloaded before), without downloading. */
  now(): string | undefined;
  /** Whether this computer can get uv by downloading it. */
  downloadable: boolean;
  /** uv, downloading it when no suitable copy exists. Locked CPU installs need the full pinned-install CLI. */
  path(mode?: "locked"): Promise<string>;
};

export function createUv(deps: {
  /** Where a downloaded build is kept. */
  dir: string;
  log: Log;
  fetchImpl?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
  /** The program already on this computer (PATH and where package managers put it). */
  find?: (name: string) => string | undefined;
  execHelp?: typeof uvHelp;
  base?: string;
  /** The archive and its sha256, instead of this system's published one. */
  build?: { name: string; sha: string };
}): Uv {
  const system = `${deps.platform ?? process.platform}-${deps.arch ?? process.arch}`;
  const build = deps.build ?? BUILDS[system];
  const windows = (deps.platform ?? process.platform) === "win32";
  const executable = windows ? "uv.exe" : "uv";
  const file = path.join(deps.dir, executable);
  let pending: Promise<string> | undefined;

  const systemUv = () => (deps.find ?? findProgram)("uv");
  const managed = () => (fs.existsSync(file) ? file : undefined);
  const now = () => systemUv() ?? managed();
  const probes = new Map<string, { identity: string; compatible: Promise<boolean> }>();

  function programIdentity(bin: string): string | undefined {
    try {
      const stat = fs.statSync(bin);
      if (stat.isFile()) return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    } catch {
      return undefined;
    }
  }

  async function acceptsLockedInstall(bin: string): Promise<boolean> {
    const identity = programIdentity(bin);
    if (!identity) return false;
    const previous = probes.get(bin);
    if (previous?.identity === identity) return previous.compatible;
    // uv parses these arguments before showing help, without installing anything.
    const compatible = (async () => {
      try {
        for (const args of lockedProbes) {
          const output = await (deps.execHelp ?? uvHelp)(bin, [...args, "--help"]);
          if (!/^Usage: uv /m.test(output)) return false;
        }
        return true;
      } catch {
        return false;
      }
    })();
    probes.set(bin, { identity, compatible });
    return compatible;
  }

  async function download(): Promise<string> {
    if (!build) throw new Error(`no uv build for ${system}`);
    deps.log.info({ system }, "downloading uv");
    const res = await (deps.fetchImpl ?? fetch)(`${deps.base ?? RELEASE}/${build.name}.${windows ? "zip" : "tar.gz"}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_MS),
    });
    if (!res.ok) throw new Error(`uv download: HTTP ${res.status}`);
    const gz = await readArchive(res);
    if (crypto.createHash("sha256").update(gz).digest("hex") !== build.sha)
      throw new Error("uv download: the file is not the published build");
    const program = windows
      ? readZip(gz, { entries: 20, bytes: 200 * 1024 * 1024, strict: true }).files.find(
          (entry) => entry.path === executable || entry.path === `${build.name}/${executable}`,
        )?.data
      : fromTar(zlib.gunzipSync(gz, { maxOutputLength: 200 * 1024 * 1024 }), `${build.name}/uv`);
    if (!program) throw new Error("uv download: the archive has no uv");
    fs.mkdirSync(deps.dir, { recursive: true });
    const part = `${file}.part`;
    fs.writeFileSync(part, program, { mode: 0o755 });
    fs.renameSync(part, file);
    // The verified release already supports the locked CLI; a first launch can outlast the help probe.
    const identity = programIdentity(file);
    if (identity) probes.set(file, { identity, compatible: Promise.resolve(true) });
    deps.log.info({ system }, "uv ready");
    return file;
  }

  return {
    now,
    downloadable: Boolean(build),
    async path(mode) {
      if (mode === "locked") {
        const installed = systemUv();
        if (installed && (await acceptsLockedInstall(installed))) return installed;
        const cached = managed();
        if (cached && (await acceptsLockedInstall(cached))) return cached;
      } else {
        const found = now();
        if (found) return found;
      }
      // One download at a time; a failed one is tried again the next time the voice is asked for.
      pending ??= download()
        .catch((err) => {
          deps.log.warn({ err: errorMessage(err, 200) }, "uv not downloaded");
          throw err;
        })
        .finally(() => {
          pending = undefined;
        });
      const downloaded = await pending;
      if (mode === "locked" && !(await acceptsLockedInstall(downloaded))) {
        throw new Error("APX's downloaded uv cannot run the pinned CPU voice installer");
      }
      return downloaded;
    },
  };
}

/** One file's bytes from a tar archive (512-byte ustar headers, each file padded to 512). */
export function fromTar(tar: Buffer, name: string): Buffer | undefined {
  const text = (at: number, len: number) =>
    tar
      .subarray(at, at + len)
      .toString("utf8")
      .replace(/\0.*$/s, "");
  for (let at = 0; at + 512 <= tar.length; ) {
    const base = text(at, 100);
    if (!base) return undefined;
    const prefix = text(at + 345, 155);
    const size = Number.parseInt(text(at + 124, 12).trim() || "0", 8);
    const full = (prefix ? `${prefix}/${base}` : base).replace(/^\.\//, "");
    if (full === name) return Buffer.from(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return undefined;
}
