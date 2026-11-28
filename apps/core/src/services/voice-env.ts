// The Python environment APX's voice runs in: one per machine under APX's home, made with uv from what the script
// declares and shared by every checkout of the code. See DECISIONS.md#d-290
import { type ChildProcess, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { errorMessage } from "../errors.ts";
import type { Log } from "../log.ts";
import { voiceProcessEnv } from "./voice-process-env.ts";

const INSTALL_MS = 20 * 60_000;
/** An environment of `uv run --script` changed this recently may still be installing: left alone. */
const FRESH_MS = 30 * 60_000;
/** Bumped to remake every environment even when no script changed what it declares. */
const FORMAT = 1;
const MARKER = "apx-env.json";
/** The voice's scripts, and packages only their environments hold, so another project's `engine.py` is never one. */
const SCRIPTS: Record<string, string[]> = {
  engine: ["mlx_audio", "faster_whisper", "fastapi"],
  remote: ["fastapi", "onnxruntime", "transformers", "uvicorn"],
};
const NAMED = /^(engine|remote)-[0-9a-f]{16}$/;

type Run = typeof spawn;

/** What the script declares inline (PEP 723): the environment is made from it and remade when it changes. */
function scriptMetadata(script: string): { hash: string; python: string | undefined } {
  const text = fs.readFileSync(script, "utf8");
  const block = /^# \/\/\/ script\r?\n([\s\S]*?)^# \/\/\/\r?$/m.exec(text)?.[1];
  if (block === undefined) throw new Error(`${path.basename(script)} declares no packages`);
  const hash = crypto
    .createHash("sha256")
    .update(`${FORMAT}\n${block.replace(/\r/g, "")}`)
    .digest("hex")
    .slice(0, 16);
  return { hash, python: /requires-python\s*=\s*"([^"]+)"/.exec(block)?.[1] };
}

const nameOf = (script: string) => path.basename(script, ".py");
const voiceEnvRoot = (home: string) => path.join(home, "voice-env");
/** Where the environment for this script as it is now lives. */
export const voiceEnvDir = (home: string, script: string) =>
  path.join(voiceEnvRoot(home), `${nameOf(script)}-${scriptMetadata(script).hash}`);
const pythonIn = (dir: string, platform = process.platform) =>
  platform === "win32" ? path.join(dir, "Scripts", "python.exe") : path.join(dir, "bin", "python");

/** What a process run with the environment's Python sees, as `uv run` set it. */
export function withVoiceEnv(env: NodeJS.ProcessEnv, dir: string, platform = process.platform): NodeJS.ProcessEnv {
  const bin = path.dirname(pythonIn(dir, platform));
  return { ...env, VIRTUAL_ENV: dir, PATH: env.PATH ? `${bin}${path.delimiter}${env.PATH}` : bin };
}

const ready = (dir: string, hash: string) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MARKER), "utf8")).hash === hash;
  } catch {
    return false;
  }
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** A lock file held by a process still running: another core is making that environment. */
function held(lock: string): boolean {
  try {
    const pid = Number(fs.readFileSync(lock, "utf8"));
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch {
    return false;
  }
}

export type VoiceEnvDeps = {
  home: string;
  log: Log;
  spawn?: Run;
  platform?: NodeJS.Platform;
  /** Called with each uv process, so its output reaches the voice's log. */
  onChild?: (child: ChildProcess) => void;
};

/** One make per environment in this core; other cores wait on its lock file. */
const making = new Map<string, Promise<void>>();

/** The Python of the script's environment, made first (uv venv, then its packages) when missing or out of date. */
export function ensureVoiceEnv(deps: VoiceEnvDeps, script: string, uv: string): Promise<string> {
  const { hash, python } = scriptMetadata(script);
  const dir = path.join(voiceEnvRoot(deps.home), `${nameOf(script)}-${hash}`);
  const py = pythonIn(dir, deps.platform);
  if (ready(dir, hash)) return Promise.resolve(py);
  let pending = making.get(dir);
  if (!pending) {
    pending = make(deps, { dir, hash, python, script, uv }).finally(() => making.delete(dir));
    making.set(dir, pending);
  }
  return pending.then(() => py);
}

async function make(
  deps: VoiceEnvDeps,
  o: { dir: string; hash: string; python: string | undefined; script: string; uv: string },
): Promise<void> {
  const lock = `${o.dir}.lock`;
  const until = Date.now() + INSTALL_MS;
  fs.mkdirSync(path.dirname(o.dir), { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    if (!held(lock)) {
      fs.rmSync(lock, { force: true });
      continue;
    }
    if (Date.now() > until) throw new Error("the voice's packages are still being installed by another APX");
    await new Promise((r) => setTimeout(r, 1000));
    if (ready(o.dir, o.hash)) return;
  }
  try {
    if (ready(o.dir, o.hash)) return;
    deps.log.info({ env: o.dir }, "installing the voice's packages");
    // An environment without its marker was left half made: started again from nothing.
    fs.rmSync(o.dir, { recursive: true, force: true });
    const cwd = path.dirname(o.dir);
    await uvRun(deps, o.uv, ["venv", "--no-project", ...(o.python ? ["--python", o.python] : []), o.dir], cwd, until);
    await uvRun(deps, o.uv, ["pip", "install", "--python", pythonIn(o.dir, deps.platform), "-r", o.script], cwd, until);
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(path.join(o.dir, MARKER), JSON.stringify({ hash: o.hash, at: new Date().toISOString() }));
    deps.log.info({ env: o.dir }, "voice packages installed");
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

function uvRun(deps: VoiceEnvDeps, uv: string, args: string[], cwd: string, until: number): Promise<void> {
  return new Promise((resolve, reject) => {
    // What the voice gets of the core's environment, without a virtual environment that is not this one.
    const { VIRTUAL_ENV: _, ...env } = voiceProcessEnv(process.env);
    const child = (deps.spawn ?? spawn)(uv, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env });
    deps.onChild?.(child);
    let stderr = "";
    child.stderr?.on("data", (d) => {
      stderr = (stderr + String(d)).slice(-2000);
    });
    const timer = setTimeout(() => child.kill(), Math.max(0, until - Date.now()));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`the voice's packages could not be installed: ${err.message}`));
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const why = stderr.trim().split("\n").at(-1) || (signal ? "it took too long" : `exit ${code}`);
      reject(new Error(`the voice's packages could not be installed: ${why}`));
    });
  });
}

export type SweepDeps = {
  home: string;
  log: Log;
  /** The voice's scripts as this core has them: their current environments stay. */
  scripts: string[];
  /** uv's cache folder (`uv cache dir`), where `uv run --script` made an environment per script path. */
  uvCache?: string | undefined;
  /** Every running process's command line; undefined where they cannot be listed, and then nothing is removed. */
  processes?: () => Promise<string[] | undefined>;
  now?: () => number;
};

/** Removes the voice's environments no process uses: older ones of APX's own, and those `uv run --script` left. */
export async function sweepVoiceEnvs(deps: SweepDeps): Promise<string[]> {
  const lines = await (deps.processes ?? listProcesses)();
  if (!lines) return [];
  const inUse = (dir: string) => {
    const forms = new Set([dir]);
    try {
      forms.add(fs.realpathSync(dir));
    } catch {}
    return lines.some((l) => [...forms].some((f) => l.includes(f + path.sep) || l.endsWith(f)));
  };
  const keep = new Set(deps.scripts.map((s) => `${nameOf(s)}-${scriptMetadata(s).hash}`));
  const removed: string[] = [];
  const remove = (dir: string) => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    } catch (err) {
      deps.log.warn({ env: dir, err: errorMessage(err) }, "voice environment not removed");
    }
  };

  const own = voiceEnvRoot(deps.home);
  for (const name of entries(own)) {
    const dir = path.join(own, name);
    if (NAMED.test(name) && !keep.has(name) && !held(`${dir}.lock`) && !inUse(dir)) remove(dir);
  }

  if (deps.uvCache) {
    const cache = path.join(deps.uvCache, "environments-v2");
    const now = (deps.now ?? Date.now)();
    for (const name of entries(cache)) {
      const dir = path.join(cache, name);
      if (!NAMED.test(name) || !ours(dir, name.split("-")[0] as string)) continue;
      if (now - changed(dir) < FRESH_MS || inUse(dir)) continue;
      remove(dir);
    }
  }
  if (removed.length) deps.log.info({ removed }, "unused voice environments removed");
  return removed;
}

const entries = (dir: string) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/** Made by `uv run --script` for this voice script: its prompt names the script and it has the voice's packages. */
function ours(dir: string, script: string): boolean {
  const marks = SCRIPTS[script];
  if (!marks) return false;
  let cfg: string;
  try {
    cfg = fs.readFileSync(path.join(dir, "pyvenv.cfg"), "utf8");
  } catch {
    return false;
  }
  if (/^prompt\s*=\s*(.*)$/m.exec(cfg)?.[1]?.trim() !== `${script}.py`) return false;
  const site = sitePackages(dir);
  return Boolean(site) && marks.every((m) => fs.existsSync(path.join(site as string, m)));
}

function sitePackages(dir: string): string | undefined {
  const win = path.join(dir, "Lib", "site-packages");
  if (fs.existsSync(win)) return win;
  const lib = path.join(dir, "lib");
  const py = entries(lib).find((n) => n.startsWith("python"));
  return py ? path.join(lib, py, "site-packages") : undefined;
}

/** When the environment last changed: its folder or its packages, which an install adds to as it goes. */
function changed(dir: string): number {
  let at = 0;
  for (const p of [dir, sitePackages(dir)]) {
    try {
      if (p) at = Math.max(at, fs.statSync(p).mtimeMs);
    } catch {}
  }
  return at;
}

function listProcesses(): Promise<string[] | undefined> {
  if (process.platform === "win32") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    execFile("ps", ["-axww", "-o", "command="], { maxBuffer: 32 * 1024 * 1024, timeout: 10_000 }, (err, out) =>
      resolve(err ? undefined : out.split("\n")),
    );
  });
}

/** uv's cache folder, as uv itself reports it (it follows UV_CACHE_DIR and XDG_CACHE_HOME). */
export function uvCacheDir(uv: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(uv, ["cache", "dir"], { timeout: 10_000 }, (err, out) =>
      resolve(err ? undefined : out.trim() || undefined),
    );
  });
}
