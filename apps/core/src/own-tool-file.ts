// Runs the file a tool was made of (own-tools.ts): exactly the bytes the owner saw, alone, with what it is asked on its
// standard input and none of APX's credentials around it. See DECISIONS.md#d-336
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { flowCommandEnv } from "./flow-work-steps.ts";
import { nodeChildEnv } from "./node-runtime.ts";
import { commandShell, stopTree } from "./processes.ts";

export const RUN_MS = 60_000;
/** Small enough to travel whole to a shell. */
export const FILE_BYTES = 100 * 1024;
const OUT_BYTES = 64 * 1024;
const ERR_CHARS = 64 * 1024;
const CHANGED = "it changed since it was allowed";

/** Lets Node load this one file, as it was, and nothing else but its own modules. */
const nodeGuard = (file: string, sum: string) => `import { createHash } from "node:crypto";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import threads from "node:worker_threads";
const flags = [...process.execArgv];
threads.Worker = class extends threads.Worker {
  constructor(file, o) {
    if (o?.eval) throw new Error("it starts code that is not in its file: all it needs has to be in this one");
    super(file, { ...o, execArgv: flags });
  }
};
syncBuiltinESMExports();
registerHooks({
  resolve(name, context, next) {
    const found = next(name, context);
    if (!found.url.startsWith("node:") && found.url !== ${JSON.stringify(pathToFileURL(file).href)})
      throw new Error("it uses another file (" + name + "): all it needs has to be in this one");
    return found;
  },
  load(url, context, next) {
    const got = next(url, context);
    if (url.startsWith("node:")) return got;
    if (got.source == null || createHash("sha256").update(got.source).digest("hex") !== ${JSON.stringify(sum)})
      throw new Error(${JSON.stringify(CHANGED)});
    return got;
  },
});`;

/**
 * The same for Python: isolated, and only code of Python itself or installed beside it joins the file. Whatever else is
 * found, inside a zip, already compiled or behind a link too, never runs.
 */
const PYTHON = `import sys, os, hashlib
from importlib.machinery import PathFinder
file, digest, folder = sys.argv[1:4]
def guard(folder, me, sep=os.sep, real=os.path.realpath, full=os.path.abspath, finder=PathFinder):
    inside = lambda p, d: p == d or p.startswith(d.rstrip(sep) + sep)
    home = [real(sys.base_prefix), real(sys.prefix)]
    paths = [p for p in sys.path if p and not inside(folder, real(p)) and (not inside(real(p), folder) or any(inside(real(p), h) for h in home))]
    own = [real(p) for p in paths]
    listed = [full(p) for p in paths]
    # What is installed may be a link to where its installer keeps it, never one back into the project.
    known = lambda p: any(inside(real(p), d) for d in own) or (any(inside(full(p), d) for d in listed) and not inside(real(p), folder))
    def refuse(name):
        raise ImportError("it uses another file (" + name + "): all it needs has to be in this one")
    class Finder:
        find_distributions = finder.find_distributions
        invalidate_caches = finder.invalidate_caches
        @staticmethod
        def find_spec(name, path=None, target=None):
            spec = finder.find_spec(name, path, target)
            if spec is None: return None
            places = [spec.origin] if spec.has_location and spec.origin else list(spec.submodule_search_locations or [])
            if not places or not all(known(p) for p in places): refuse(os.path.basename(places[0]) if places else name)
            return spec
    def check(event, args):
        at = args[0] if event == "open" else args[1] if event == "import" else None
        if not isinstance(at, (str, bytes, os.PathLike)): return
        at = os.fsdecode(at)
        if at.lower().endswith((".py", ".pyw", ".pyc", ".pyo", ".so", ".pyd", ".dylib")) and full(at) != me and real(at) != me and not known(at):
            refuse(os.path.basename(at))
    sys.meta_path[:] = [Finder if f is finder else f for f in sys.meta_path]
    sys.addaudithook(check)
code = open(file, "rb").read()
if hashlib.sha256(code).hexdigest() != digest: sys.exit(${JSON.stringify(CHANGED)})
sys.argv = [file]
guard(os.path.realpath(folder), os.path.realpath(file))
exec(compile(code, file, "exec"), {"__name__": "__main__", "__file__": file, "__builtins__": __builtins__})`;

const RUNS = {
  node: [".js", ".mjs", ".cjs", ".ts", ".mts"],
  python: [".py"],
  shell: [".sh"],
};
/** Whether APX knows how to run it pinned: any other kind of file is no tool. */
export const runnable = (file: string): boolean =>
  Object.values(RUNS).some((l) => l.includes(path.extname(file).toLowerCase()));

function programFor(file: string, content: Buffer, folder: string): { command: string; args: string[] } {
  const ending = path.extname(file).toLowerCase();
  const sum = createHash("sha256").update(content).digest("hex");
  const win = process.platform === "win32";
  if (RUNS.python.includes(ending))
    return { command: win ? "python" : "python3", args: ["-I", "-c", PYTHON, file, sum, folder] };
  if (RUNS.shell.includes(ending))
    return { command: win ? commandShell().file : "sh", args: ["-c", content.toString("utf8"), file] };
  const guard = `data:text/javascript,${encodeURIComponent(nodeGuard(file, sum))}`;
  return { command: process.execPath, args: ["--no-warnings", "--import", guard, file] };
}

/** What it is asked goes in as JSON; what it writes is the answer, as data when it is JSON. */
export function runFile(
  file: string,
  content: Buffer,
  folder: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const program = programFor(file, content, folder);
    const child = spawn(program.command, program.args, {
      cwd: folder,
      // Its commands are an agent's: `apx` refuses from there what only the owner does.
      env: { ...flowCommandEnv(), ...nodeChildEnv(), APX_AGENT: "own-tool" },
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let err = "";
    let why: string | undefined;
    const stop = (reason: string) => {
      why ??= reason;
      if (child.pid) void stopTree(child.pid, { graceMs: 0 }).finally(() => end(null));
      else end(null);
    };
    const aborted = () => stop("stopped");
    const timer = setTimeout(() => stop("it took too long"), RUN_MS);
    let done = false;
    function end(exit: number | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", aborted);
      const out = Buffer.concat(chunks).toString("utf8").trim();
      if (why || exit !== 0) {
        // The error itself, not the trace around it.
        const said = /^\w*(?:Error|Exception): .+$/m.exec(err)?.[0] ?? err.trim().slice(-400);
        return reject(new Error(why ?? (said || `it ended with ${exit}`)));
      }
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve(out || "(no output)");
      }
    }
    child.stdout.on("data", (b: Buffer) => {
      size += b.length;
      if (size > OUT_BYTES) stop("it answered too much");
      else chunks.push(b);
    });
    child.stderr.on("data", (b: Buffer) => {
      // The start is kept: what went wrong comes before a trace as long as the program is.
      if (err.length < ERR_CHARS) err += b.toString("utf8").slice(0, ERR_CHARS);
    });
    child.on("error", (e) => {
      why ??= e.message;
      end(null);
    });
    // What it left running goes with it: nobody would ever stop it.
    child.on("exit", () => {
      if (child.pid) void stopTree(child.pid, { graceMs: 0 });
    });
    child.on("close", (code) => end(code));
    // One that never reads what it is asked closes the pipe: that is not its failure.
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(args));
    if (signal?.aborted) aborted();
    else signal?.addEventListener("abort", aborted, { once: true });
  });
}
