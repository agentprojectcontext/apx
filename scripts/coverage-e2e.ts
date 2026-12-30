import { spawn } from "node:child_process";
import path from "node:path";
import type { RunTimers } from "../apps/core/src/engine/engine.ts";
import { stopTree } from "../apps/core/src/processes.ts";

const TIMEOUT_MS = 15 * 60_000;
const after: RunTimers["after"] = (ms, callback) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

type CommandOptions = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  after?: RunTimers["after"];
};

/** Await the owned process group, not just the package manager, before reusing sandbox listeners. */
export async function coverageCommand(command: string, args: string[], options: CommandOptions): Promise<boolean> {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    stdio: "inherit",
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(command),
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  let timedOut = false;
  let interrupted = false;
  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= child.pid ? stopTree(child.pid) : Promise.resolve());
  const interrupt = () => {
    interrupted = true;
    void stop();
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const cancel = (options.after ?? after)(TIMEOUT_MS, () => {
    timedOut = true;
    console.error(`${command} timed out after ${TIMEOUT_MS} ms`);
    void stop();
  });
  try {
    const passed = await new Promise<boolean>((resolve) => {
      child.once("error", (error) => {
        console.error(error.message);
        resolve(false);
      });
      child.once("exit", (code) => resolve(code === 0));
    });
    await stop();
    if (interrupted) throw new Error(`${command} interrupted`);
    return passed && !timedOut;
  } finally {
    cancel();
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    await stop();
  }
}

type Suites = { web: boolean | string; desktop: boolean };
type SuiteOptions = {
  root: string;
  raw: string;
  snapshot: (directory: string) => void;
  ports: () => Promise<Record<string, string>>;
  run?: typeof coverageCommand;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** The panel and desktop app are already built (parts running side by side must not rebuild them under each other). */
  prebuilt?: boolean;
  /** Where Playwright keeps this run's results; parts running side by side each need their own. */
  results?: string;
};

// Playwright groups by test count, not duration. Leave room for clusters of slow specs on a shared runner.
const WEB_SHARD_COUNT = 12;
export const WEB_SHARDS = Array.from({ length: WEB_SHARD_COUNT }, (_, i) => `${i + 1}/${WEB_SHARD_COUNT}`);

/** Run all local shards unless the caller supplies a specific Playwright shard. */
export async function runE2ESuites(which: Suites, options: SuiteOptions): Promise<boolean> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const pnpm = platform === "win32" ? "pnpm.cmd" : "pnpm";
  const run = async (command: string, args: string[]) =>
    (options.run ?? coverageCommand)(command, args, {
      cwd: options.root,
      env: {
        ...env,
        ...(await options.ports()),
        APX_TEST_COVERAGE: "1",
        APX_TEST_COVERAGE_DIR: options.raw,
        NODE_V8_COVERAGE: options.raw,
      },
    });
  const output = options.results ? ["--output", options.results] : [];
  if (!options.prebuilt && !(await run(pnpm, ["build:web"]))) return true;
  options.snapshot(path.join(options.root, "apps/web/dist"));
  options.snapshot(path.join(options.root, "packages/ui/dist"));
  let failed = false;
  if (which.web) {
    const shards = typeof which.web === "string" ? [which.web] : WEB_SHARDS;
    for (const shard of shards) {
      if (!(await run(pnpm, ["exec", "playwright", "test", "--project", "chromium", `--shard=${shard}`, ...output])))
        failed = true;
    }
  }
  if (!which.desktop) return failed;
  if (!options.prebuilt && !(await run(pnpm, ["--filter", "@apx/desktop", "build"]))) return true;
  options.snapshot(path.join(options.root, "apps/desktop/dist"));
  const desktop = ["exec", "playwright", "test", "--project", "desktop", ...output];
  let passed: boolean;
  if (platform === "linux" && !env.DISPLAY) {
    const launch =
      'command -v openbox >/dev/null || { echo "Install openbox for desktop window tests" >&2; exit 1; }; openbox >/dev/null 2>&1 & APX_TEST_VIRTUAL_DISPLAY=1 python3 scripts/virtual-pointer.py && exec "$@"';
    passed = await run("xvfb-run", [
      "-a",
      "--server-args=-screen 0 1600x1000x24 -nolisten tcp -noreset",
      "sh",
      "-c",
      launch,
      "apx-desktop",
      pnpm,
      ...desktop,
    ]);
  } else if (platform === "darwin") {
    passed = await run("caffeinate", ["-d", "-i", pnpm, ...desktop]);
  } else passed = await run(pnpm, desktop);
  return failed || !passed;
}
