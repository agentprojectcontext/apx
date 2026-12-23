// shell: an agent runs a command on the owner's machine, in its project's folder. Commands that only read run like
// any tool; anything else waits for the owner (unless the agent's autonomy is total); destructive ones always do.
// Commands get an environment without secret-looking variables (harness/env.ts) and cannot name APX's home.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { deleteApproval, nativeApproval, strictApproval } from "../domain/approvals.ts";
import { placeName } from "../domain/owner-work.ts";
import type { Store } from "../domain/store.ts";
import { namesAgentFiles } from "../engine/paths.ts";
import { AGENT_WORKSPACE } from "../environments/worker.ts";
import { insideReal } from "../paths.ts";
import { commandShell } from "../processes.ts";
import { apxReads } from "./apx-reads.ts";
import { deletes, deletionTargets, losesWork } from "./command-deletions.ts";
import { shellCode } from "./command-heredocs.ts";
import { namedPaths } from "./command-paths.ts";
import { mayChange, readsOnly } from "./command-reads.ts";
import { normalize } from "./command-text.ts";
import {
  type Access,
  folderAccess,
  type JudgeOptions,
  judge,
  missingCwd,
  namesApxHome,
  outsideFolders,
  type Root,
  refusal,
  rootsOf,
  scratchDir,
  scratchRoot,
} from "./folders.ts";
import { untrusted } from "./result.ts";
import { type Confirm, defineTool, type Tool, ToolFailed } from "./types.ts";

/** Destructive or system-level commands, but for deletions (command-deletions.ts: forced `rm`, git discarding work). */
const DESTRUCTIVE =
  /\b(sudo|su|doas|mkfs|dd|shutdown|reboot|halt|diskutil|launchctl|crontab|shred|srm)\b|\bgit\b[^|;&]*\s(filter-branch|update-ref\s+-d)|\b(curl|wget|fetch)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b|\bchmod\b[^|;&]*\s-\w*R|\bchown\b[^|;&]*\s-\w*R|:\(\)\s*\{|\/dev\/(sd|disk|nvme)/;

/**
 * A push that rewrites or deletes what others have, or that cuts a release (a tag, a package, a GitHub release). A
 * plain push of a branch is part of the work a task asks for and runs like any command (DECISIONS.md#d-208).
 */
const RELEASES =
  /\bgit\b[^|;&]*\spush\b[^|;&]*(\s(-\w*[fd]\w*|--force\S*|--delete|--tags|--follow-tags|--mirror|--prune)\b|\s\+|\s:\S|\srefs\/tags\/|\sv?\d+\.\d+(\.\d+)?\S*(\s|$))|\bgh\s+release\s+(create|upload|delete|edit)\b|\b(npm|pnpm|yarn|bun)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/;

/** A push of a branch: publishing the work, which the owner may want to be asked about (`publish: ask`). */
const PUSH = /\bgit\b[^|;&]*\spush\b/;

/**
 * Whether a command keeps the owner's card in every mode, Total included, until they grant it for the agent: a
 * release always, a plain push when the owner asked to be asked before publishing (DECISIONS.md#d-208).
 */
function publishCard(command: string, publish: "auto" | "ask"): "grant" | undefined {
  const c = command.trim();
  if (RELEASES.test(c) || RELEASES.test(normalize(c))) return "grant";
  return publish === "ask" && (PUSH.test(c) || PUSH.test(normalize(c))) ? "grant" : undefined;
}

/** Programs that walk a whole folder tree; grep and ls only with a recursive flag. */
const WALKERS = new Set(["find", "fd", "rg", "du", "tree"]);
const RECURSIVE = { grep: /^-(\w*[rR]\w*|-recursive)$/, ls: /^-\w*R\w*$/ } as const;
/** Folders whose children are whole disks, home folders or top-level system folders (/usr, /Library). */
const MOUNTS = new Set(["/", "/Volumes", "/Users", "/home", "/mnt", "/media", "/run/media"]);

/**
 * The folder a command would walk when it is a whole disk, a top-level folder or a home folder, else undefined. Such a walk takes minutes
 * and reads everything the owner keeps, whatever the agent was looking for.
 */
export function broadScan(command: string, home = os.homedir()): string | undefined {
  for (const segment of command.split(/[;&|\n]|\$\(/)) {
    const [word = "", ...args] = segment.replace(/["']/g, "").trim().split(/\s+/);
    const program = path.basename(word);
    const walks =
      WALKERS.has(program) ||
      ((program === "grep" || program === "ls") && args.some((a) => RECURSIVE[program].test(a)));
    if (!walks) continue;
    for (const arg of args) {
      const expanded = arg.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
      if (!path.isAbsolute(expanded)) continue;
      // A /… path keeps its Unix meaning on Windows too (Git Bash); a drive's root is a whole disk.
      const at = expanded.startsWith("/") ? path.posix.resolve(expanded) : path.resolve(expanded);
      const drive = /^[a-z]:[\\/]?$/i.test(at) || (process.platform === "win32" && /^\/[a-z]\/?$/i.test(at));
      if (drive || at === home || at === path.dirname(home) || MOUNTS.has(at) || MOUNTS.has(path.dirname(at)))
        return at;
    }
  }
  return undefined;
}

/**
 * Whether the command throws work away: read from its words, or, given where it runs (`at`), with git saying what a
 * restore would overwrite (bringing back deleted files loses nothing).
 */
function deletesWork(command: string, at?: () => string | undefined): boolean {
  if (!deletes(command)) return false;
  const cwd = at?.();
  return cwd === undefined || losesWork(command, cwd);
}

/**
 * How much the owner must be asked for this command. Commands that only read on this machine run without asking
 * (DECISIONS.md#d-098); anything the classifier cannot be sure of asks. `at`: where it runs, when known.
 */
export function commandRisk(command: string, apxPort?: number, at?: () => string | undefined): Confirm {
  return deletesWork(command, at) ? "always" : riskBesides(command, apxPort);
}

/**
 * A forced deletion is all that makes this command always ask: its card is a deletion's, and the owner's OK for this
 * chat (`apx:delete`) covers it (DECISIONS.md#d-266).
 */
export const onlyDeletes = (command: string, apxPort?: number, at?: () => string | undefined) =>
  deletesWork(command, at) && riskBesides(command, apxPort) !== "always";

/** A command that talks to APX's own API could act as the owner (answer its own confirmation): always asked. */
const callsApx = (c: string, apxPort?: number): boolean =>
  apxPort !== undefined && new RegExp(`(127\\.0\\.0\\.1|localhost|\\[::1\\]|0\\.0\\.0\\.0):${apxPort}\\b`).test(c);

/** Whether a command could change what an agent is held to: agent files, or APX itself, by its API or its own CLI. */
export function commandChangesAgents(command: string, apxPort?: number): boolean {
  const c = command.trim();
  return callsApx(c, apxPort) || (!readsOnly(c) && (runsApxCli(shellCode(c)) || mayChange(c, namesAgentFiles)));
}

function riskBesides(command: string, apxPort?: number): Confirm {
  const c = command.trim();
  // A heredoc fed to Python or written to a file is that program's data, not shell words (DECISIONS.md#d-266).
  const code = shellCode(c);
  if (DESTRUCTIVE.test(code) || DESTRUCTIVE.test(normalize(code))) return "always";
  if (RELEASES.test(code) || RELEASES.test(normalize(code))) return "always";
  if (callsApx(c, apxPort)) return "always";
  // Only reading, here: where it reads is the folder rule's to judge (commandFolder), not the owner's to approve.
  // That includes APX's CLI's list and show commands (DECISIONS.md#d-197).
  if (readsOnly(c)) return "never";
  // Anything else APX's own CLI does, which finds the port by itself, could act as the owner too.
  if (runsApxCli(code)) return "always";
  // Agent files (.apx/) and AGENTS.md set agents' modes: changed by a command as by file_write, the owner says yes first.
  return mayChange(c, namesAgentFiles) ? "always" : "ask";
}

/**
 * The folder a deletion card shows paths from, given the one the agent works in (`at`): its project's when `at` is
 * inside it, so a worktree's files read as `.worktrees/…`, never as if in the main checkout.
 */
export function deletionRoot(store: Store, thread: { project_id?: string | undefined }, at: string): string {
  const project = thread.project_id ? store.projects.get(thread.project_id)?.path : undefined;
  return project && insideReal(project, at) ? project : at;
}

/** Programs that run the command after them: `env apx …`, `xargs apx`, `bash -c "apx …"`, `pnpm exec apx`. */
const LAUNCHERS = new Set([
  "env",
  "command",
  "exec",
  "nohup",
  "time",
  "nice",
  "timeout",
  "xargs",
  "caffeinate",
  "sh",
  "bash",
  "zsh",
  "npx",
  "pnpx",
  "bunx",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "run",
  "dlx",
  "x",
]);

/**
 * Whether a command runs APX's CLI: `apx` (or a path to it) as the program of one of its parts, not as a word
 * after it, so `cd ~/code/apx` or `ls /…/apx` only read a folder of that name.
 */
function runsApxCli(command: string): boolean {
  // A part that only reads with the CLI (`apx status`, `apx --help`) acts as nobody, whatever else the line does.
  const acts = (args: string[]) =>
    !apxReads(
      args.map((text) => ({ text, prose: false, unknown: /[$`]/.test(text), brace: text.includes("{"), tilde: false })),
    );
  for (const part of command.replace(/["'\\]/g, "").split(/[;&|\n(`]|\$\(/)) {
    const words = part.trim().split(/\s+/);
    // A variable set for the CLI could point it at another server with the owner's credentials: it acts, reading or not.
    const set = words.findIndex((w) => /^\w+=/.test(w));
    for (const [i, word] of words.entries()) {
      // The CLI run from a checkout, by node or by path.
      if (/(^|\/)apps\/terminal\/src\/main\.ts$/.test(word)) {
        if ((set >= 0 && set < i) || acts(words.slice(i + 1))) return true;
        break;
      }
      // Variables set for the program, a launcher's flags and its numbers (`timeout 30`) come before it.
      if (/^\w+=/.test(word) || word.startsWith("-") || /^\d+[smhd]?$/.test(word)) continue;
      const program = path.basename(word);
      if (program === "apx" || program === "apx.exe" || program === "apx.cmd") {
        if ((set >= 0 && set < i) || acts(words.slice(i + 1))) return true;
        break;
      }
      // `command -v apx` only looks it up; `node` may be running the CLI's entry, next.
      if (
        (!LAUNCHERS.has(program) && program !== "node") ||
        (program === "command" && /^-[vV]$/.test(words[i + 1] ?? ""))
      )
        break;
    }
  }
  return false;
}

/**
 * Whether a command may bring in text from outside this computer: a URL, a network program, an install or a git
 * fetch. Without one, its output (a build, a test run) is the project's own, as file_read's is (DECISIONS.md#d-109).
 */
export function reachesOut(command: string): boolean {
  return NETWORK.test(command);
}

const NETWORK =
  /(\w+:\/\/|(^|[\s;&|(`])(curl|wget|ssh|scp|rsync|nc|ncat|telnet|ftp|sftp|gh|aws|gcloud|az|kubectl|docker|podman|ollama|apx)(\s|$)|\b(npm|pnpm|yarn|bun|pip3?|uv|poetry|cargo|go|gem|bundle|composer|brew|apt(-get)?)\s+(i|install|add|update|upgrade|get|fetch|sync|publish|dlx|x|create|init)\b|\b(npx|pnpx|bunx|uvx)\b|\bgit\s+(fetch|pull|clone|push|ls-remote|submodule)\b)/i;

/** Programs, libraries, devices and system settings a command may read or run (`/usr/bin/env`, `/etc/hosts`). */
const PLUMBING =
  /^\/(dev|usr|bin|sbin|opt|System|nix|etc|private\/etc|Applications|Library|proc|sys|lib|lib32|lib64|libx32|snap)(\/|$)/;
/** Where output may always go: it lands nowhere on disk. */
const SINK = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/;

/**
 * Why the folder rule refuses a command line run from `cwd`, or undefined: each path it reads must be readable and
 * each it writes writable, from where it runs after its `cd`s. Words whose place only the shell knows cannot write
 * while a read-only folder is there to protect; without one, commandRisk already asks the owner about them.
 */
export function judgeCommand(
  roots: Root[],
  command: string,
  cwd: string,
  o: Omit<JudgeOptions, "write" | "name"> & { userHome?: string; strict?: boolean } = {},
): Extract<Access, { refused: string }> | undefined {
  // Reading anywhere, or the owner's other chats' temp files, is not a folder to protect: only a read-only folder the
  // owner named (or one lent) is; `strict` refuses those words anyway.
  const locked = o.strict === true || roots.some((r) => !r.write && !r.off && !r.anywhere && !r.scratch);
  const unknown = (what: string) => (locked ? { refused: refusal.unknown(what) } : undefined);
  let from: string | undefined = cwd;
  let old: string | undefined;
  for (const n of namedPaths(command, o.userHome)) {
    if (n.kind === "unknown") {
      if (n.write) return unknown(n.text);
      continue;
    }
    if (n.kind === "here") {
      if (from === undefined) {
        if (n.known && locked) return unknown("this command");
        continue;
      }
      // Any program may write where it runs: a read-only folder refuses it, a folder outside its own is the owner's
      // to lend (the refusal carries the offer, as a file_write there does).
      const r = judge(roots, ".", from, { ...o, write: true, name: from });
      if ("refused" in r) return r;
      continue;
    }
    const to = n.to;
    const base = to?.old ? old : from;
    if (n.kind === "cd") old = from;
    if (!to || (base === undefined && (to.old || !path.isAbsolute(to.path)))) {
      if (n.kind === "cd") from = undefined;
      else if (n.write) return unknown(to?.path ?? "a path");
      continue;
    }
    const at = path.resolve(base ?? "/", to.path);
    const write = n.kind === "path" && n.write;
    // On Windows Git Bash's /dev and /usr keep their Unix names; resolving them would invent a C:\dev.
    const named = to.path.startsWith("/") ? path.posix.normalize(to.path) : at;
    if (write ? SINK.test(named) : PLUMBING.test(named)) {
      if (n.kind === "cd") from = at;
      continue;
    }
    const r = judge(roots, to.path, base ?? "/", { ...o, write, name: to.path });
    if ("refused" in r) return r;
    if (n.kind === "cd") from = r.at;
  }
  return undefined;
}

/**
 * Where a command runs, or why the folder rule file_read follows refuses it: its cwd, or a path it reads or writes,
 * taken from where it runs (after its `cd`s).
 */
export function commandFolder(
  store: Store,
  home: string,
  thread: Parameters<typeof folderAccess>[2],
  a: { command: string; cwd?: string | undefined },
): Access {
  const where = folderAccess(store, home, thread, a.cwd ?? ".");
  if ("refused" in where) return where;
  const roots = rootsOf(store, home, thread);
  return judgeCommand(roots, a.command, where.at, { home, project: Boolean(thread.project_id) }) ?? where;
}

/** Commands whose exit 1 means "nothing found" or "they differ", an answer rather than a failure. */
const ANSWERS_WITH_ONE = /^(?:\w+=\S*\s+)*(?:rg|grep|egrep|fgrep|ag|diff|cmp|test|\[|git\s+(?:diff|grep))\b/;

/** Whether a foreground command that ended with `code` failed: what its step records, while the model reads its output. */
export function commandFailed(command: string, code: number | undefined): boolean {
  if (code === 0) return false;
  const last =
    command
      .split(/\|\|?|&&|;|\n/)
      .at(-1)
      ?.trim() ?? "";
  return !(code === 1 && ANSWERS_WITH_ONE.test(last));
}

/** How long a background job may run when the agent does not say: servers and watchers pass a longer timeout_s. */
const BACKGROUND_S = 3600;

export function shellTools(
  store: Store,
  home: string,
  apxPort: () => number,
  vm?: { hasThread(id: string): boolean },
): Tool[] {
  /** The folder a command runs in on this machine, or undefined in a computer of its own or where it is refused. */
  const runsAt = (a: { command: string; cwd?: string | undefined }, thread: Parameters<typeof commandFolder>[2]) => {
    if (vm?.hasThread(thread.id)) return undefined;
    const where = commandFolder(store, home, thread, a);
    return "refused" in where ? undefined : where.at;
  };
  return [
    defineTool({
      name: "shell",
      description: `Run a ${commandShell().name} command in the project's folder. In the foreground it waits up to timeout_s and returns the output; background=true returns a job id at once, and the end of its output reaches you in a new turn (servers, long builds, watchers). Commands that change things may wait for the owner's OK.`,
      args: z.object({
        command: z
          .string()
          .min(1)
          .max(4000)
          .superRefine((c, ctx) => {
            const at = broadScan(c);
            if (at)
              ctx.addIssue({
                code: "custom",
                message: `refused: this walks all of ${at}. Search a specific folder; to find what you or another agent did, use search_chats`,
              });
          }),
        background: z.boolean().optional(),
        timeout_s: z
          .number()
          .int()
          .min(1)
          .max(86_400)
          .optional()
          .describe("default 120 in the foreground (at most 600); a background job stops after it, default 3600"),
        cwd: z
          .string()
          .max(500)
          .optional()
          .describe("relative to the project, or an absolute temp or read-only folder"),
      }),
      effect: "external",
      confirm: (a, ctx) => commandRisk(a.command, apxPort(), ctx && (() => runsAt(a, ctx.thread))),
      // A deletion has its own grant, never one for sudo or a release (DECISIONS.md#d-266).
      approvalForCall: async (a, ctx) => {
        const at = () => runsAt(a, ctx.thread);
        if (onlyDeletes(a.command, apxPort(), at)) return deleteApproval;
        return commandRisk(a.command, apxPort(), at) === "always"
          ? strictApproval(nativeApproval("shell"))
          : nativeApproval("shell");
      },
      deletes(a, ctx) {
        if (!deletes(a.command)) return undefined;
        const at = runsAt(a, ctx.thread);
        if (at !== undefined && !losesWork(a.command, at)) return undefined;
        const roots = vm?.hasThread(ctx.thread.id) ? [] : rootsOf(store, home, ctx.thread);
        const own = roots[0]?.dir;
        const root = own && deletionRoot(store, ctx.thread, own);
        // Where it may change files, never the whole disk a reach of "everywhere" lends.
        const mine = roots.filter((r) => r.write && !r.scratch && !r.off && !r.anywhere).map((r) => r.dir);
        return {
          ...deletionTargets(a.command, at ?? a.cwd ?? "."),
          ...(root ? { root } : {}),
          ...(own ? { place: { roots: mine, scratch: scratchDir(store, home, ctx.thread) } } : {}),
        };
      },
      changesAgents: (a) => commandChangesAgents(a.command, apxPort()),
      keepsCard: (a) => publishCard(a.command, store.settings.read("owner_profile").publish ?? "auto"),
      // A command that could only be refused is not put to the owner.
      check(a, ctx) {
        if (vm?.hasThread(ctx.thread.id)) {
          if (a.background || (a.cwd && a.cwd !== "." && a.cwd !== AGENT_WORKSPACE))
            throw new Error(`on the computer, commands run in the foreground in ${AGENT_WORKSPACE}`);
          return;
        }
        const missing = missingCwd(store, home, ctx.thread, a.cwd);
        if (missing) throw new Error(missing);
        const r = commandFolder(store, home, ctx.thread, a);
        if ("refused" in r) throw new Error(`refused: ${r.refused}`);
      },
      outside: (a, ctx) =>
        vm?.hasThread(ctx.thread.id) || missingCwd(store, home, ctx.thread, a.cwd)
          ? []
          : outsideFolders((lent) => commandFolder(store, home, { ...ctx.thread, lent }, a)),
      workspace: true,
      // Run in a temp folder, writing only there and reaching nothing outside: its own scratch work.
      scratch: (a) => {
        const temp = scratchRoot(home);
        // Its cwd, or the folder the command starts by going into (`cd /…/apx-scratch-…/x && …`).
        const at = a.cwd ?? /^\s*cd\s+(["']?)([^"'\s;&|]+)\1\s*(&&|;)/.exec(a.command)?.[2];
        if (!at || !path.isAbsolute(at) || !insideReal(temp, at) || reachesOut(a.command)) return false;
        if (commandRisk(a.command, apxPort()) === "always") return false;
        const roots: Root[] = [
          { dir: temp, write: true, scratch: true },
          { dir: path.parse(home).root, write: false, scratch: false, anywhere: { home } },
        ];
        return !judgeCommand(roots, a.command, at, { home, strict: true });
      },
      local: (a) => !a.background && (commandRisk(a.command, apxPort()) === "never" || !reachesOut(a.command)),
      reads: (a) => commandRisk(a.command, apxPort()) === "never",
      // Covers the longest foreground wait plus the time to stop the process.
      deadlineMs: 615_000,
      title: (a) => `Ran ${String(a.command ?? "").slice(0, 60)}`,
      async run(a, ctx) {
        if (vm?.hasThread(ctx.thread.id)) {
          const result = await ctx.call("environments.command", { thread: ctx.thread.id, command: a.command });
          const text = `Computer ${AGENT_WORKSPACE} · exit ${result.code}\n${untrusted("command_output", {}, result.output)}`;
          if (commandFailed(a.command, result.code)) throw new ToolFailed(text);
          return text;
        }
        // Links resolved: a symlink inside the project must not run the command somewhere else.
        const where = commandFolder(store, home, ctx.thread, a);
        if ("refused" in where) return `refused: ${where.refused}`;
        const { base, at: cwd } = where;
        const limit = a.background ? (a.timeout_s ?? BACKGROUND_S) : Math.min(a.timeout_s ?? 120, 600);
        // APX's own home (database, secrets index, job logs) is never an agent's to read or change.
        if (namesApxHome(a.command, home, ctx.thread.project_id)) return "refused: APX's own folder is off limits";
        if (cwd === base) fs.mkdirSync(base, { recursive: true });
        else if (!fs.existsSync(cwd)) return `${a.cwd} does not exist`;
        const r = await ctx.runCommand({
          command: a.command,
          cwd,
          background: a.background ?? false,
          timeoutMs: limit * 1000,
        });
        if (a.background)
          return `started job ${r.job.id} in the background (${cwd}); it stops after ${limit}s. You will get the end of its output when it ends; shell_output reads it now.`;
        const exit = r.job.state === "canceled" ? `stopped after ${limit}s` : `exit ${r.job.exit_code ?? "?"}`;
        const text = `${exit} · ${cwd}\n${untrusted("command_output", { job: r.job.id }, r.output || "(no output)")}`;
        if (r.job.state === "canceled" || commandFailed(a.command, r.job.exit_code)) throw new ToolFailed(text);
        return text;
      },
    }),
    defineTool({
      name: "shell_output",
      description: "Read the output of a terminal job (the end of it, or from offset).",
      args: z.object({ job: z.string().min(1), offset: z.number().int().min(0).optional() }),
      effect: "none",
      deadlineMs: 5_000,
      title: () => "Read a job's output",
      async run(a, ctx) {
        const r = await ctx.call("jobs.get", { job: a.job, ...(a.offset === undefined ? {} : { offset: a.offset }) });
        const from =
          r.job.thread_id === ctx.thread.id
            ? ""
            : `job from chat ${r.job.thread_title ?? r.job.thread_id} (${placeName(store, r.job.thread_project_id)}) · `;
        const head = `${from}${r.job.state}${r.job.exit_code === undefined ? "" : ` (exit ${r.job.exit_code})`} · ${r.size} bytes · showing from ${r.offset}`;
        return `${head}\n${untrusted("command_output", { job: a.job }, r.output)}`;
      },
    }),
    defineTool({
      name: "shell_kill",
      description: "Stop a terminal job.",
      args: z.object({ job: z.string().min(1) }),
      effect: "local",
      deadlineMs: 10_000,
      title: () => "Stopped a job",
      async run(a, ctx) {
        const r = await ctx.call("jobs.cancel", { job: a.job });
        const at = store.threads.get(store.jobs.get(a.job)?.thread_id ?? ctx.thread.id);
        // Stopping work in another chat says where, so the owner can see it (DECISIONS.md#d-271).
        const where = !at || at.id === ctx.thread.id ? "" : ` in chat ${at.title} (${placeName(store, at.project_id)})`;
        return r.canceled ? `job ${a.job} stopped${where}` : `job ${a.job} was not running${where}`;
      },
    }),
  ];
}
