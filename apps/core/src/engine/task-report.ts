// Execution and creation provenance can differ after reassignment: a delivery reaches the current handoff's source
// as well as a different historical creator. See HISTORY.md#task-execution-handoff.
import type { Task, Thread } from "@apx/protocol";
import type { AgentRecord } from "../domain/agents.ts";
import type { Origin, RunRecord } from "../domain/runs.ts";
import { HOME_THREAD_ID } from "../domain/seed.ts";
import type { Store } from "../domain/store.ts";
import { taskResult } from "../domain/task-session.ts";
import { keepWhilePaused } from "./breaker.ts";
import { frameInput } from "./context.ts";
import type { NotifyOwner } from "./discovery-deliver.ts";
import type { AdmitFn } from "./engine.ts";
import { madeInHome, reportTask } from "./session-report.ts";
import { filesNote } from "./task-files.ts";

/** How much of the closer's report its creator reads. */
const REPORT_CHARS = 4000;
const STATE_OPS = new Set(["done", "drop", "reopen"]);

/** The task's last close and its place in the task's history, while the task stays closed. */
function lastClose(store: Store, task: Task) {
  if (task.state === "open") return undefined;
  const events = store.tasks.events(task.id);
  const index = events.findLastIndex((e) => STATE_OPS.has(e.op));
  const event = events[index];
  return event && event.op !== "reopen" ? { event, index, created: events.find((e) => e.op === "create") } : undefined;
}

/** Whether `run`'s agent closed the task during that run (or during the run a restart cut off, which it picks up). */
export function closedIn(store: Store, task: Task, run: RunRecord): boolean {
  const close = lastClose(store, task);
  if (close?.event.by !== run.agent_id) return false;
  const first = run.input?.resume_of ? store.runs.get(run.input.resume_of) : undefined;
  return close.event.at >= (first?.started_at ?? run.started_at);
}

/** The closer's note and latest comment; immediate reports label comments from before the current work. */
function reportOf(
  store: Store,
  task: Task,
  closer: string,
  note: unknown,
  freshSince?: string,
  sourceRun?: string,
): string {
  const delivery = taskResult(store, task);
  const source = delivery?.message_id ? store.messages.get(delivery.message_id) : undefined;
  const run = sourceRun ? store.runs.get(sourceRun) : undefined;
  const current =
    freshSince && run?.agent_id === closer && run.message_id ? store.messages.get(run.message_id) : undefined;
  const posted = current?.parts.some((p) => p.type === "text" && p.text.trim()) ? current : undefined;
  const comment =
    source ??
    posted ??
    store.messages.list(task.thread_id, 50).findLast((m) => m.author.kind === "agent" && m.author.id === closer);
  const said = comment?.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("\n")
    .trim();
  const stale = freshSince && comment && comment.created_at < freshSince;
  const closing = typeof note === "string" && note.trim() ? `Closing note: ${note.trim()}` : "";
  const text = stale && said ? `Earlier comment (written before this close, not the closing verdict):\n${said}` : said;
  const pending = freshSince && (!said || stale) ? "Closing turn's final answer pending." : "";
  const report =
    (freshSince ? [closing, text, pending] : [text, closing]).filter(Boolean).join("\n\n").slice(0, REPORT_CHARS) ||
    "(no comment)";
  // The files go by id after the words, never cut with them: whoever reads the report shows them with send_file.
  const parts =
    run && source && run.message_id === source.id
      ? store.messages.ofRun(run.thread_id, run.id).flatMap((m) => m.parts)
      : (comment?.parts ?? []);
  const files = comment && !stale ? filesNote(parts) : "";
  return files ? `${report}\n\n${files}` : report;
}

/** What the owner reads of a close in Home: the closer's note, else their last words on the task, without the labels
 * the model's report carries. */
function ownerReport(store: Store, task: Task, closer: string, note: unknown): string {
  if (typeof note === "string" && note.trim()) return note.trim();
  const delivery = taskResult(store, task);
  const comment =
    (delivery?.message_id ? store.messages.get(delivery.message_id) : undefined) ??
    store.messages.list(task.thread_id, 50).findLast((m) => m.author.kind === "agent" && m.author.id === closer);
  return (
    comment?.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("\n")
      .trim() ?? ""
  );
}

/** `watch`: the super-agent, told of a task it did not create so it tells the owner; `by` is who created it. */
type Recipient = { agent: AgentRecord; thread: Thread; run?: RunRecord | undefined; by?: string };

/** The verified coordinator and the exact task execution it started, if that coordination is still recorded. */
export function coordinatedTaskSource(store: Store, task: Task): { thread: string; run: RunRecord } | undefined {
  const from = store.threads.context(task.thread_id).coordination_from;
  const source = from && store.runs.get(from.run);
  const work = from && store.runs.get(from.work_run);
  const origin = work?.input?.origin;
  if (
    !from ||
    !source ||
    source.thread_id !== from.thread ||
    store.threads.get(from.thread)?.project_id !== task.project_id ||
    !work ||
    store.threads.get(work.thread_id)?.task_id !== task.id ||
    origin?.kind !== "agent" ||
    origin.id !== source.agent_id ||
    origin.run_id !== source.id ||
    origin.thread_id !== source.thread_id ||
    source.started_at > work.started_at
  )
    return undefined;
  return { thread: from.thread, run: source };
}

function recipients(store: Store, task: Task, closer: string, created: Record<string, unknown>): Recipient[] {
  const out: Recipient[] = [];
  const add = (threadId: unknown, runId: unknown, agentId?: string) => {
    const thread = typeof threadId === "string" ? store.threads.get(threadId) : undefined;
    const run = typeof runId === "string" ? store.runs.get(runId) : undefined;
    const agent = store.agents.get(agentId ?? run?.agent_id ?? "");
    if (!agent || !thread || thread.kind === "a2a" || thread.task_id === task.id) return;
    if (!out.some((r) => r.thread.id === thread.id && r.agent.id === agent.id)) out.push({ thread, agent, run });
  };
  const from = store.threads.context(task.thread_id).handoff_from;
  if (from) {
    const run = store.runs.get(from.run);
    if (run?.thread_id === from.thread && store.threads.get(from.thread)?.project_id === task.project_id)
      add(from.thread, from.run);
  }
  const coordination = coordinatedTaskSource(store, task);
  if (coordination && coordination.run.agent_id !== closer) add(coordination.thread, coordination.run.id);
  if (task.created_by !== closer) add(created.from_thread, created.from_run, task.created_by);
  // The super-agent hears of every task its team closes, so the owner does: unless it gave or closed it itself.
  const boss = store.agents.list().find((a) => a.kind === "secretary");
  const home = store.threads.get(HOME_THREAD_ID);
  if (boss && home && closer !== boss.id && task.created_by !== boss.id && !out.some((r) => r.agent.id === boss.id)) {
    const by = task.created_by === "owner" ? "the owner" : (store.agents.get(task.created_by)?.name ?? task.created_by);
    out.push({ agent: boss, thread: home, by });
  }
  return out;
}

/** Reports once to the current transfer's source and, separately, a different historical creator. */
export function reportClose(
  store: Store,
  admit: AdmitFn,
  taskId: string,
  options: { immediate?: boolean; runStartedAt?: string | undefined; notify?: NotifyOwner | undefined } = {},
): RunRecord | undefined {
  const task = store.tasks.get(taskId);
  const close = task && lastClose(store, task);
  if (!task || !close) return undefined;
  const closer = store.agents.get(close.event.by);
  if (!closer || store.threads.context(task.thread_id).close_reported === close.index) return undefined;
  const createdIn = close.created?.data.from_thread;
  const targets = recipients(store, task, closer.id, close.created?.data ?? {});
  // Home's agent closing a task it gave from Home is told there too, unless it closed it in Home (DECISIONS.md#d-322).
  const home = store.threads.get(HOME_THREAD_ID);
  if (
    home &&
    closer.id === task.created_by &&
    madeInHome(store, task, createdIn) &&
    close.event.data.from_thread !== HOME_THREAD_ID &&
    !targets.some((t) => t.thread.id === HOME_THREAD_ID && t.agent.id === closer.id)
  )
    targets.push({ thread: home, agent: closer });
  if (!targets.length) return undefined;
  store.threads.mergeContext(task.thread_id, { close_reported: close.index });
  const state = task.state === "dropped" ? "dropped" : "done";
  const origin: Origin = {
    kind: "task_result",
    task_id: task.id,
    title: task.title.slice(0, 120),
    state,
    agent_id: closer.id,
    name: closer.name,
  };
  const since = close.event.at;
  const freshSince = options.immediate
    ? options.runStartedAt && options.runStartedAt < since
      ? options.runStartedAt
      : since
    : undefined;
  const text = reportOf(
    store,
    task,
    closer.id,
    close.event.data.note,
    freshSince,
    typeof close.event.data.from_run === "string" ? close.event.data.from_run : undefined,
  );
  let first: RunRecord | undefined;
  for (const { thread, agent, run, by } of targets) {
    // A task Home's agent gave from Home is told there, with no turn and so no delivery check (DECISIONS.md#d-322).
    if (!by && thread.id === HOME_THREAD_ID && agent.id === task.created_by && madeInHome(store, task, createdIn)) {
      const shown = ownerReport(store, task, closer.id, close.event.data.note);
      reportTask(store, task, closer.name, state, { report: text, shown }, options.notify);
      continue;
    }
    const note = `A task you handed off was closed while agents were paused:\n${frameInput(origin, text)}`;
    if (keepWhilePaused(store, { thread_id: thread.id, agent_id: agent.id, who: closer.name, note })) continue;
    const reported = admit({
      thread_id: thread.id,
      agent_id: agent.id,
      trigger: "a2a_result",
      origin: by ? { ...origin, by } : origin,
      text,
      depth: run?.depth ?? 0,
    });
    first ??= reported;
  }
  return first;
}
