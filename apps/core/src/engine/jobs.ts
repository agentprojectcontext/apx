// Terminal jobs: shell commands agents run, in the foreground of their turn or in the background. Output goes to a
// capped file; a background job that ends wakes the agent that started it; a restart closes what it cut.
import fs from "node:fs";
import path from "node:path";
import type { JobRecord } from "../domain/jobs.ts";
import type { Store } from "../domain/store.ts";
import { commandEnv } from "../harness/env.ts";
import type { Log } from "../log.ts";
import { processStart, spawnCommand, stopTree } from "../processes.ts";
import { keepWhilePaused } from "./breaker.ts";
import { frameInput } from "./context.ts";
import type { Admit, AdmitFn } from "./engine.ts";
import { laterReplyTo } from "./home-channel.ts";
import { jobMayContinue, keepJobResult } from "./job-authority.ts";
import { recordVerification, verificationCommand } from "./progress.ts";

/** Set on an agent's commands, so the apx CLI knows an agent runs it, not the owner. */
const AGENT_ENV = "APX_AGENT";

/** A job's output file stops growing here; the rest is dropped with a note. */
const OUTPUT_CAP = 5 * 1024 * 1024;
/** The end of the output a woken agent gets. */
const WAKE_TAIL = 3000;
/** A background command runs at most this long (servers and watchers included); then it is stopped. */
const MAX_BACKGROUND_MS = 6 * 3600_000;

export function createJobs(deps: {
  store: Store;
  home: string;
  log: Log;
  admit: AdmitFn;
  spawn?: typeof spawnCommand;
  /** Hands the end to the agent's running turn; false when none can take it, and it gets a turn of its own. */
  steer?: (a: Admit) => boolean;
}) {
  const { store, log } = deps;
  const dir = path.join(deps.home, "jobs");
  const procs = new Map<string, { kill(): Promise<void>; done: Promise<JobRecord> }>();
  const fileOf = (id: string) => path.join(dir, `${id}.log`);

  function read(id: string, offset?: number, max = 8000): { output: string; size: number; offset: number } {
    let size = 0;
    try {
      size = fs.statSync(fileOf(id)).size;
    } catch {
      return { output: "", size: 0, offset: 0 };
    }
    const from = offset === undefined ? Math.max(0, size - max) : Math.min(offset, size);
    const len = Math.min(max, size - from);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(fileOf(id), "r");
    try {
      fs.readSync(fd, buf, 0, len, from);
    } finally {
      fs.closeSync(fd);
    }
    return { output: buf.toString("utf8"), size, offset: from };
  }

  /** A background job ended: the agent that started it gets the end of the output in a new turn. */
  function wake(job: JobRecord): void {
    if (!job.background || !job.agent_id || job.state === "canceled") return;
    if (job.state === "completed" && job.exit_code === 0 && job.ended_at && verificationCommand(job.title))
      recordVerification(store, job.thread_id, job.agent_id, job.ended_at);
    const wake: Admit = {
      thread_id: job.thread_id,
      agent_id: job.agent_id,
      trigger: "system",
      origin: {
        kind: "job",
        job_id: job.id,
        command: job.title,
        state: job.state,
        exit_code: job.exit_code ?? null,
      },
      text: read(job.id, undefined, WAKE_TAIL).output || "(no output)",
      reply_to: job.run_id
        ? laterReplyTo(store, job.thread_id, store.runs.get(job.run_id)?.input?.reply_to)
        : undefined,
    };
    if (!jobMayContinue(store, job)) {
      keepJobResult(store, job, wake.text);
      return;
    }
    const kept = keepWhilePaused(store, {
      thread_id: job.thread_id,
      agent_id: job.agent_id,
      who: `"${job.title.slice(0, 80)}"`,
      note: `A background command you started ended while agents were paused:\n${frameInput(wake.origin, wake.text)}`,
    });
    if (kept) {
      log.warn({ job: job.id, thread: job.thread_id }, "background job ended while agents are paused");
      return;
    }
    // While the agent is at work, the end joins that turn: many commands ending are one turn, not one each.
    if (!deps.steer?.(wake)) deps.admit(wake);
  }

  return {
    /** Starts the command; resolves with the job as soon as it runs (`done` resolves when it ends). */
    start(o: {
      command: string;
      cwd: string;
      thread_id: string;
      run_id?: string | undefined;
      agent_id?: string | undefined;
      background: boolean;
    }): { job: JobRecord; done: Promise<JobRecord> } {
      fs.mkdirSync(dir, { recursive: true });
      const job = store.jobs.create({
        thread_id: o.thread_id,
        run_id: o.run_id,
        agent_id: o.agent_id,
        title: o.command,
        cwd: o.cwd,
        background: o.background,
      });
      let child: ReturnType<typeof spawnCommand>;
      try {
        // Child commands retain their agent identity; the CLI must not treat them as the owner.
        const env = { ...commandEnv(), ...(o.agent_id ? { [AGENT_ENV]: o.agent_id } : {}) };
        child = (deps.spawn ?? spawnCommand)(o.command, { cwd: o.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        store.jobs.finish(job.id, "failed", undefined, reason);
        fs.appendFileSync(fileOf(job.id), `\n[could not start: ${reason}]\n`);
        throw new Error(`Command could not start: ${reason}`, { cause: err });
      }
      const out = fs.createWriteStream(fileOf(job.id), { flags: "a" });
      let written = 0;
      const write = (chunk: Buffer) => {
        if (written >= OUTPUT_CAP) return;
        written += chunk.length;
        out.write(written > OUTPUT_CAP ? Buffer.concat([chunk, Buffer.from("\n[output cut by APX]\n")]) : chunk);
      };
      if (child.pid) {
        store.jobs.setPid(job.id, child.pid);
        void processStart(child.pid).then(
          (started) => {
            try {
              if (started) store.jobs.setProcStart(job.id, started);
            } catch {}
          },
          (err) => log.warn({ job: job.id, err: String(err) }, "job start time unknown: a restart will not stop it"),
        );
      }
      child.stdout?.on("data", write);
      child.stderr?.on("data", write);
      let killed = false;
      let lifetime: ReturnType<typeof setTimeout> | undefined;
      const done = new Promise<JobRecord>((resolve) => {
        let ending = false;
        // `error` and `close` can both fire for one process: it ends (and wakes the agent) once.
        const end = (state: "completed" | "failed" | "canceled", code?: number, startError?: string) => {
          if (ending) return;
          ending = true;
          clearTimeout(lifetime);
          out.end(() => {
            const final = store.jobs.finish(job.id, state, code, startError) ?? (store.jobs.get(job.id) as JobRecord);
            procs.delete(job.id);
            wake(final);
            resolve(final);
          });
        };
        child.on("error", (err) => {
          write(Buffer.from(`\n[could not start: ${err.message}]\n`));
          end("failed", undefined, err.message);
        });
        child.on("close", (code) => end(killed ? "canceled" : code === 0 ? "completed" : "failed", code ?? undefined));
      });
      const kill = async () => {
        killed = true;
        if (child.pid) await stopTree(child.pid, { alive: () => child.exitCode === null });
      };
      procs.set(job.id, { kill, done });
      if (o.background) {
        lifetime = setTimeout(() => {
          write(Buffer.from(`\n[stopped by APX after ${MAX_BACKGROUND_MS / 3600_000} h]\n`));
          void kill();
        }, MAX_BACKGROUND_MS);
        lifetime.unref();
      }
      return { job: store.jobs.get(job.id) as JobRecord, done };
    },

    cancel(id: string): boolean {
      const p = procs.get(id);
      if (!p) return false;
      void p.kill();
      return true;
    },

    read,

    /**
     * Boot: jobs a restart cut are closed. Their processes usually died with the pipe to the old core; one still
     * alive (same pid, same start time) is stopped so nothing keeps running unseen.
     */
    reconcile(): void {
      for (const j of store.jobs.running()) {
        const { pid, proc_start: start } = j;
        if (pid && start) {
          // Only a process proven to be the same is stopped; once proven, a probe that cannot tell still counts as it.
          const same = async () => (await processStart(pid)) === start;
          void same().then(
            async (yes) => {
              if (yes) await stopTree(pid, { alive: () => same().catch(() => true) });
            },
            (err) => log.warn({ job: j.id, pid, err: String(err) }, "could not tell whether a cut job still runs"),
          );
        }
        fs.appendFileSync(fileOf(j.id), "\n[stopped by a restart of APX]\n");
        store.jobs.finish(j.id, "failed");
      }
    },

    /** Shutdown: every command still running is stopped. */
    stopAll(): Promise<unknown> {
      const waits = [...procs.values()].map((p) => Promise.all([p.kill(), p.done]));
      return Promise.allSettled(waits);
    },
  };
}

export type Jobs = ReturnType<typeof createJobs>;
