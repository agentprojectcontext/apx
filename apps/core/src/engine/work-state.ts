// Where earlier work stands, for a turn that cannot read it above: turns of this chat that were summarized or left
// the history, and other sessions of the same task. Kept by the core from the tool calls those turns made (files
// written, commands run, how they ended), so the agent goes on without searching for its own work.
// See DECISIONS.md#d-314
import type { Thread } from "@apx/protocol";
import type { LogEntry } from "../domain/model-log.ts";
import type { RunRecord, Step } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import type { Epoch } from "../domain/threads.ts";
import { fromTeam, untrusted } from "../tools/result.ts";

/** How far back the note reads, and how much of each kind it lists. */
const RUNS = 30;
const SESSIONS = 3;
const SESSION_RUNS = 5;
const FILES = 12;
const COMMANDS = 6;
const TOOLS = 6;
const ANSWER_CHARS = 300;

const WRITES = new Set(["file_write", "file_edit"]);

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

const latest = <T>(list: T[], n: number) => (list.length > n ? list.slice(-n) : list);

/** Files as one line: those of one folder are named once under it, so twelve long paths stay readable. */
function filesLine(paths: string[]): string {
  const dir = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
  const shared = dir(paths[0] ?? "");
  if (paths.length < 2 || !shared || paths.some((p) => dir(p) !== shared)) return paths.join(", ");
  return `in ${shared} ${paths.map((p) => p.slice(shared.length)).join(", ")}`;
}

/** What a stretch of runs did, oldest first: one line per kind of trace, none when they called nothing. */
export function digest(store: Store, runs: RunRecord[], answerChars = ANSWER_CHARS): string[] {
  const steps = runs.flatMap((r) => store.runs.steps(r.id)).filter((s) => s.state === "ok" || s.state === "error");
  const arg = (s: Step, key: string) => (typeof s.args[key] === "string" ? (s.args[key] as string) : "");
  const files = [
    ...new Set(
      steps.filter((s) => WRITES.has(s.tool) && s.state === "ok" && arg(s, "path")).map((s) => arg(s, "path")),
    ),
  ];
  const commands = steps
    .filter((s) => s.tool === "shell" && arg(s, "command"))
    .map((s) => `\`${oneLine(arg(s, "command"), 80)}\`${s.state === "error" ? " (failed)" : ""}`);
  const counts = new Map<string, number>();
  for (const s of steps)
    if (!WRITES.has(s.tool) && s.tool !== "shell") counts.set(s.tool, (counts.get(s.tool) ?? 0) + 1);
  const tools = [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOOLS);
  const last = runs.at(-1);
  const answer = last?.message_id
    ? (store.messages
        .get(last.message_id)
        ?.parts.map((p) => (p.type === "text" ? p.text : ""))
        .join(" ") ?? "")
    : "";
  const more = (n: number, shown: number) => (n > shown ? ` (the latest ${shown} of ${n})` : "");
  return [
    files.length ? `- wrote${more(files.length, FILES)}: ${filesLine(latest(files, FILES))}` : "",
    commands.length ? `- ran${more(commands.length, COMMANDS)}: ${latest(commands, COMMANDS).join("; ")}` : "",
    tools.length ? `- also called: ${tools.map(([name, n]) => `${name} ×${n}`).join(", ")}` : "",
    answer.trim() ? `- its last answer: "${oneLine(answer, answerChars)}"` : "",
  ].filter(Boolean);
}

const ended = (r: RunRecord | undefined) =>
  r ? `the last ended ${r.state}${r.ended_at ? `, ${r.ended_at.slice(0, 16)}Z` : ""}` : "";

/**
 * The note for a turn in `thread` whose view starts at model log seq `from`; none while every earlier turn is still
 * in view and no other session worked the task. `entries` is the chat's model log as memory lets it be read
 * (memoryHistory): a turn the owner asked to forget is not told here either.
 */
export function workStateBlock(
  store: Store,
  thread: Pick<Thread, "id" | "task_id" | "project_id">,
  entries: LogEntry[],
  from: number,
  epoch?: Epoch,
): string | undefined {
  const out: string[] = [];
  const gone = [...new Set(entries.flatMap((e) => (e.seq < from && e.run_id ? [e.run_id] : [])))];
  const here = latest(gone, RUNS).flatMap((id) => store.runs.get(id) ?? []);
  if (here.length) {
    const lines = digest(store, here);
    if (lines.length)
      out.push(`This chat, ${gone.length} earlier turn(s) no longer above (${ended(here.at(-1))}):`, ...lines);
  }
  const sessions = thread.task_id
    ? store.threads
        .byTask(thread.task_id)
        .filter((t) => t.id !== thread.id && t.project_id === thread.project_id)
        .slice(-SESSIONS)
    : [];
  for (const session of sessions) {
    const runs = store.runs
      .list(session.id, SESSION_RUNS)
      .filter((r) => r.ended_at)
      .reverse();
    const lines = digest(store, runs);
    if (!lines.length) continue;
    const who = store.agents.get(session.agent_ids[0] ?? "")?.name ?? "an agent";
    out.push(`Another session of this task, chat ${session.id} by ${who} (${ended(runs.at(-1))}):`, ...lines);
  }
  if (!out.length) return undefined;
  const body = out.join("\n");
  // What was summarized from outside content stays marked so, as its summary does.
  return epoch?.untrusted ? untrusted("work_state", {}, body) : fromTeam("work_state", {}, body);
}
