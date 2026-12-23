// Runs the file a tool was made of (own-tools.ts): exactly the bytes the owner saw, alone, with what it is asked on its
// standard input and none of APX's credentials around it. See DECISIONS.md#d-331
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
const CHANGED = "it changed since it was allowed";

/** Lets Node load this one file, as it was, and nothing else but its own modules. */
const nodeGuard = (file: string, sum: string) => `import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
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

/** The same for Python: isolated, so a module left beside the file is never found. */
const PYTHON = `import sys, hashlib
file, digest = sys.argv[1:3]
code = open(file, "rb").read()
if hashlib.sha256(code).hexdigest() != digest: sys.exit(${JSON.stringify(CHANGED)})
sys.argv = [file]
exec(compile(code, file, "exec"), {"__name__": "__main__", "__file__": file, "__builtins__": __builtins__})`;

const RUNS = {
  node: [".js", ".mjs", ".cjs", ".ts", ".mts"],
  python: [".py"],
  shell: [".sh"],
};
/** Whether APX knows how to run it pinned: any other kind of file is no tool. */
export const runnable = (file: string): boolean =>
  Object.values(RUNS).some((l) => l.includes(path.extname(file).toLowerCase()));

function programFor(file: string, content: Buffer): { command: string; args: string[] } {
  const ending = path.extname(file).toLowerCase();
  const sum = createHash("sha256").update(content).digest("hex");
  const win = process.platform === "win32";
  if (RUNS.python.includes(ending))
    return { command: win ? "python" : "python3", args: ["-I", "-c", PYTHON, file, sum] };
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
    const program = programFor(file, content);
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
      err = (err + b.toString("utf8")).slice(-2000);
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
