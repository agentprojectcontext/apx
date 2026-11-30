import type { ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { RunTimers } from "../engine/engine.ts";
import type { Log } from "../log.ts";
import type { Install, VoiceMachine, VoicePart } from "./voice-engine.ts";

type Options = {
  machine(): VoiceMachine;
  installed(part?: VoicePart): boolean;
  marker(tier: VoiceMachine["tier"], part: VoicePart): string;
  scriptFor(part: VoicePart): string;
  pythonFor(script: string): Promise<string>;
  spawn: typeof import("node:child_process").spawn;
  env(python: string, tier: VoiceMachine["tier"]): NodeJS.ProcessEnv;
  logTo(child: ChildProcess): () => string;
  onInstalled(): void;
  revision: number;
  log: Log;
  timers?: Pick<RunTimers, "after">;
};

function writeMarker(file: string, revision: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify({ at: new Date().toISOString(), rev: revision }), { flag: "wx" });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function prefetch(
  o: Options,
  python: string,
  part: VoicePart,
  tier: VoiceMachine["tier"],
  progress: (received: number, total: number) => void,
  childStarted: (child: ChildProcess) => void,
  complete: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = o.spawn(python, [o.scriptFor(part), "--prefetch", "--part", part], {
      stdio: ["ignore", "pipe", "pipe"],
      env: o.env(python, tier),
      cwd: path.dirname(path.dirname(python)),
    });
    childStarted(child);
    let tail = () => "";
    let failure: Error | undefined;
    let buffer = "";
    const timers = o.timers ?? {
      after(ms: number, callback: () => void) {
        const timer = setTimeout(callback, ms);
        timer.unref();
        return () => clearTimeout(timer);
      },
    };
    const cancel = timers.after(15 * 60_000, () => {
      failure = new Error("The local voice download timed out; try installing again");
      child.kill("SIGKILL");
    });
    child.stdout?.on("data", (data) => {
      buffer = (buffer + String(data)).slice(-64 * 1024);
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        try {
          const value = JSON.parse(line) as { received: number; total: number };
          if (
            Number.isFinite(value.received) &&
            Number.isFinite(value.total) &&
            value.received >= 0 &&
            value.total >= 0
          )
            progress(value.received, value.total);
        } catch {}
      }
    });
    child.once("error", (error) => {
      failure = error;
    });
    child.once("close", (code) => {
      cancel();
      try {
        if (failure) throw failure;
        if (code !== 0) throw new Error(tail().trim().split("\n").at(-1) || `exit ${code}`);
        complete();
        resolve();
      } catch (error) {
        reject(error);
      }
    });
    try {
      tail = o.logTo(child);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      child.kill("SIGKILL");
    }
  });
}

/** One active child; distinct capability requests are queued, never silently discarded. */
export function createVoiceInstaller(o: Options) {
  const queue = new Set<VoicePart>();
  const failures = new Map<VoicePart, Install>();
  const changes = new Set<() => void>();
  let active: VoicePart | undefined;
  let state: Install | undefined;
  let child: ChildProcess | undefined;
  let closed = false;
  const notify = () => {
    for (const listener of [...changes]) listener();
  };
  const pump = (): void => {
    if (closed || active) return;
    const part = queue.values().next().value;
    if (!part) return;
    queue.delete(part);
    if (o.installed(part)) {
      pump();
      return;
    }
    active = part;
    const tier = o.machine().tier;
    state = { state: "downloading", received: 0, total: 0, part };
    notify();
    void (async () => {
      try {
        const python = await o.pythonFor(o.scriptFor(part));
        if (closed) return;
        await prefetch(
          o,
          python,
          part,
          tier,
          (received, total) => {
            state = { state: "downloading", received, total, part };
          },
          (started) => {
            child = started;
          },
          () => {
            if (closed) return;
            writeMarker(o.marker(tier, part), o.revision);
            failures.delete(part);
            state = undefined;
            try {
              o.onInstalled();
            } catch (error) {
              o.log.warn({ err: String(error) }, "voice install listener failed");
            }
            o.log.info({ tier, part }, "voice installed");
            if (!o.installed(part) && !o.machine().missing) queue.add(part);
          },
        );
      } catch (error) {
        state = {
          state: "failed",
          received: state?.received ?? 0,
          total: state?.total ?? 0,
          part,
          error: error instanceof Error ? error.message : String(error),
        };
        failures.set(part, state);
        o.log.warn({ err: state.error, part }, "voice install failed");
      } finally {
        child = undefined;
        active = undefined;
        pump();
        notify();
      }
    })();
  };
  const start = (part: VoicePart = "all"): void => {
    if (closed) throw new Error("The local voice installer is closed");
    if (o.machine().missing) throw new Error("APX's voice cannot run on this computer");
    failures.delete(part);
    if (active === part || queue.has(part) || o.installed(part)) return;
    queue.add(part);
    pump();
  };
  const wait = (signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const changed = () => {
        signal.removeEventListener("abort", aborted);
        changes.delete(changed);
        resolve();
      };
      const aborted = () => {
        changes.delete(changed);
        reject(signal.reason);
      };
      changes.add(changed);
      signal.addEventListener("abort", aborted, { once: true });
      if (signal.aborted) aborted();
    });
  return {
    start,
    state: (): Install | undefined => (state ? { ...state } : undefined),
    async whenInstalled(signal: AbortSignal, part: VoicePart = "all"): Promise<void> {
      signal.throwIfAborted();
      while (!o.installed(part)) {
        signal.throwIfAborted();
        if (closed) throw new Error("The local voice installer is closed");
        const failure = failures.get(part);
        if (failure) throw new Error(failure.error ?? "The local voice could not be installed");
        if (active !== part && !queue.has(part)) start(part);
        await wait(signal);
      }
      signal.throwIfAborted();
    },
    close(): void {
      closed = true;
      queue.clear();
      child?.kill("SIGKILL");
      notify();
    },
  };
}
