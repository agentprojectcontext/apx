// Runs the tools the owner made out of a Flow or a file of a project (domain/own-tools.ts). What they are asked goes in
// as data, never as part of a command, and what they answer comes out as outside content. See DECISIONS.md#d-331
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { OwnTool, OwnToolEffect } from "@apx/protocol";
import type { AttentionGrant, ServiceTool } from "./domain/attention-grants.ts";
import { asServiceTool, digest, flowEffect, OWN_PREFIX, OWN_SERVICE, ownToolsRepo } from "./domain/own-tools.ts";
import { worksIn } from "./domain/projects.ts";
import type { Store } from "./domain/store.ts";
import type { GrantedTool } from "./engine/attention-tools.ts";
import { flowCommandEnv, flowFolder } from "./flow-work-steps.ts";
import type { Flows } from "./flows.ts";
import { nodeChildEnv } from "./node-runtime.ts";
import { isInside, real } from "./paths.ts";
import { commandShell, stopTree } from "./processes.ts";
import { cap, untrusted } from "./tools/result.ts";

const RUN_MS = 60_000;
const FILE_BYTES = 1024 * 1024;
const OUT_BYTES = 64 * 1024;
const RANK: Record<OwnToolEffect, number> = { reads: 0, undoable: 1, for_good: 2 };

/** One as it is now: the tool, what it is pinned by, and how it runs; undefined when its Flow or file is not there. */
type Now = {
  tool: ServiceTool;
  key: string;
  project: string;
  run(args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
};

export function createOwnTools(deps: { store: Store; flows: Pick<Flows, "ask">; home: string }) {
  const { store } = deps;
  const repo = ownToolsRepo(store);

  function now(t: OwnTool): Now | undefined {
    if (t.from.kind === "flow") {
      const id = t.from.flow;
      const flow = store.flows.get(id);
      if (!flow?.enabled || store.flowGraphs.trigger(id) !== "webhook") return undefined;
      const graph = store.flowGraphs.get(id).published;
      if (!graph) return undefined;
      const does = flowEffect(graph);
      const effect = does.open || RANK[t.effect] > RANK[does.effect] ? t.effect : does.effect;
      return {
        tool: asServiceTool(t, effect),
        key: digest([t, graph, effect]),
        project: flow.projectId,
        run: (args, signal) => deps.flows.ask(id, args, RUN_MS, signal),
      };
    }
    const { project, file: name } = t.from;
    const folder = store.projects.get(project) && flowFolder(store, deps.home, project);
    const file = folder && fileIn(folder, name);
    if (!folder || !file) return undefined;
    return {
      tool: asServiceTool(t, t.effect),
      key: digest([t, folder, digest(fs.readFileSync(file))]),
      project,
      run: (args, signal) => runFile(file, folder, args, signal),
    };
  }
  /** The ones an agent may be given: made of what belongs to where it works. */
  const forAgent = (home: string | undefined) =>
    repo.all().flatMap((t) => {
      const n = now(t);
      return n && worksIn(store.projects, home, n.project) ? [{ own: t, ...n }] : [];
    });

  return {
    ...repo,
    now,
    forAgent,
    /** The tool a grant names, while it still is the one the owner allowed. */
    granted(g: Pick<AttentionGrant, "service_id" | "key" | "tool">): GrantedTool | undefined {
      const own = g.service_id === OWN_SERVICE ? repo.get(g.tool.name) : undefined;
      const n = own && now(own);
      if (!own || !n || n.key !== g.key) return undefined;
      const data = async (args: Record<string, unknown>, o: { signal?: AbortSignal | undefined }) => {
        // What it is made of may have changed since the turn began.
        if (now(own)?.key !== g.key) throw new Error("it changed since it was allowed");
        return n.run(args, o.signal);
      };
      return {
        name: `${OWN_PREFIX}${own.slug}`,
        description: own.about || own.name,
        parameters: n.tool.inputSchema,
        effect: n.tool.annotations?.readOnlyHint === true ? "none" : "external",
        confirm: () => "never",
        deadlineMs: RUN_MS + 5000,
        parse: (args) => ({ ok: true, args }),
        title: () => own.name,
        data,
        async run(args, ctx) {
          const v = await data(args, { signal: ctx.signal });
          return untrusted("own_result", { tool: own.name }, cap(typeof v === "string" ? v : JSON.stringify(v)));
        },
      };
    },
  };
}
export type OwnTools = ReturnType<typeof createOwnTools>;

/** The file a tool names, inside its project's folder also once links are followed. */
function fileIn(folder: string, name: string): string | undefined {
  if (path.isAbsolute(name) || name.includes("\0")) return undefined;
  const file = path.resolve(folder, name);
  try {
    const stat = fs.statSync(file);
    const at = real(file);
    return stat.isFile() && stat.size <= FILE_BYTES && isInside(folder, at) && at !== folder ? at : undefined;
  } catch {
    return undefined;
  }
}

/** The program a file runs with, by its ending; one with none known runs by itself. */
function programFor(file: string): { command: string; args: string[] } {
  const ending = path.extname(file).toLowerCase();
  if ([".js", ".mjs", ".cjs", ".ts", ".mts"].includes(ending))
    return { command: process.execPath, args: ["--no-warnings", file] };
  if (ending === ".py") return { command: process.platform === "win32" ? "python" : "python3", args: [file] };
  if (ending === ".sh") return { command: process.platform === "win32" ? commandShell().file : "sh", args: [file] };
  return { command: file, args: [] };
}

/** What it is asked goes to its standard input as JSON; what it writes is the answer, as data when it is JSON. */
function runFile(file: string, folder: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const program = programFor(file);
    const child = spawn(program.command, program.args, {
      cwd: folder,
      env: { ...flowCommandEnv(), ...nodeChildEnv() },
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
      if (why || exit !== 0) return reject(new Error(why ?? (err.trim().slice(-400) || `it ended with ${exit}`)));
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
    child.on("close", (code) => end(code));
    // One that never reads what it is asked closes the pipe: that is not its failure.
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(args));
    if (signal?.aborted) aborted();
    else signal?.addEventListener("abort", aborted, { once: true });
  });
}
