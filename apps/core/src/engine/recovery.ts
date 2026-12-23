// Ending a turn honestly, also when the process died in the middle of it. The model log of an interrupted turn is
// closed so the next turn sees what may have happened; the owner's view loses its spinners.
import type { Part } from "@apx/protocol";
import { INTERRUPTED } from "../domain/run-failure.ts";
import type { RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { systemNote } from "../harness/native.ts";
import type { AssistantItem, ChatItem } from "../providers/types.ts";

const UNKNOWN = (tool: string) =>
  `effect UNKNOWN: ${tool} started but the turn stopped before it reported back. Check the result before trying it again.`;
const NOT_RUN = "not run: the turn was interrupted";

/**
 * Gives every tool call of the run's last model step a result (from its step record when it finished, "effect
 * unknown" when it started and may have acted, "not run" otherwise) and adds a note saying why the turn ended.
 */
export function closeTurnLog(store: Store, run: RunRecord, why: string): void {
  const items = store.modelLog.forRun(run.id) as ChatItem[];
  const steps = new Map(store.runs.steps(run.id).map((s) => [s.call_id, s]));
  const answered = new Set(items.flatMap((m) => (m.role === "tool" ? [m.tool_call_id] : [])));
  const last = [...items].reverse().find((m): m is AssistantItem => m.role === "assistant");
  const fill: ChatItem[] = [];
  const handled = new Set<string>();
  for (const c of last?.tool_calls ?? []) {
    handled.add(c.id);
    if (answered.has(c.id)) continue;
    const s = steps.get(c.id);
    let content = NOT_RUN;
    if (s?.state === "ok" || s?.state === "error") content = s.result ?? "(no output)";
    else if (s?.state === "running") {
      const unknown = s.effect !== "none";
      content = unknown ? UNKNOWN(s.tool) : NOT_RUN;
      store.runs.endStep(run.id, c.id, unknown ? "unknown" : "skipped", content);
    }
    fill.push({ role: "tool", tool_call_id: c.id, content });
  }
  // External harnesses keep their own transcript: their started steps have no call in our log, so they are named
  // in the note instead.
  const loose: string[] = [];
  for (const st of steps.values()) {
    if (st.state !== "running" || handled.has(st.call_id)) continue;
    const unknown = st.effect !== "none";
    store.runs.endStep(run.id, st.call_id, unknown ? "unknown" : "skipped", unknown ? UNKNOWN(st.tool) : NOT_RUN);
    if (unknown) loose.push(st.tool);
  }
  const note = loose.length
    ? `${why} These tools had started and may have acted (effect UNKNOWN): ${loose.join(", ")}.`
    : why;
  store.modelLog.append(run.thread_id, run.id, [...fill, systemNote(note)]);
}

/** The run's reply loses its spinners (running tools end with `why`) and gets `notice` at its end. */
export function settleMessage(store: Store, run: RunRecord, why: string, notice: Part): void {
  const msg = run.message_id ? store.messages.get(run.message_id) : undefined;
  if (!msg) return;
  const parts: Part[] = msg.parts.map((p) =>
    p.type === "tool" && p.status === "running" ? { ...p, status: "error", detail: why } : p,
  );
  store.messages.update({ ...msg, parts: [...parts, notice] });
}

/**
 * A chat marked at work with no run or job at work in it (a crash between ending the run and freeing the chat) is
 * put back at rest, so its composer, Stop and delete work again. True when it was stuck.
 */
export function freeStuckThread(store: Store, threadId: string): boolean {
  const t = store.threads.get(threadId);
  if (!t || !["queued", "submitted", "working", "input-required"].includes(t.state)) return false;
  if (store.threads.busy([threadId])) return false;
  store.threads.patch(threadId, { state: "idle" }, false);
  return true;
}

/** What the model reads when its cut-off turn is picked back up. */
export const RESUME_NOTE =
  "APX restarted while you were working on this, and your turn was cut off. Carry on from where it stopped and finish the task. Tools marked effect UNKNOWN may have acted: check before running them again.";

/**
 * A turn cut off mid-work is picked up once more: a restart is not the agent failing. A turn waiting on the owner
 * gets their answer as a new input instead, and a turn that was itself a resume ends here, so a crash loop stops.
 * See DECISIONS.md#d-052
 */
const resumable = (store: Store, run: RunRecord) =>
  run.state === "working" &&
  Boolean(run.input) &&
  run.input?.origin.kind !== "continuation" &&
  !run.input?.resume_of &&
  Boolean(store.threads.get(run.thread_id)) &&
  Boolean(store.agents.get(run.agent_id));

/** Delegations of this run still going: their results come back as new turns, so they must not be asked again. */
function stillDelegated(store: Store, run: RunRecord): string {
  const names = store.runs
    .children(run.id)
    .filter((c) => c.state === "queued" || c.state === "submitted" || c.state === "working")
    .map((c) => store.threads.context(c.thread_id).worker?.name ?? store.agents.get(c.agent_id)?.name ?? c.agent_id);
  return names.length
    ? ` Tasks you delegated to ${names.join(", ")} are still going: their results come back in a new turn, do not delegate them again.`
    : "";
}

/**
 * Runs a crash or restart left mid-turn: closed as failed, with their cards settled. Each comes back with whether
 * the engine should run it once more (see `resumable`).
 */
export function recoverInterrupted(
  store: Store,
  log?: { error(o: object, msg: string): void },
): { run: RunRecord; resume: boolean }[] {
  const out: { run: RunRecord; resume: boolean }[] = [];
  const interrupted = store.runs.interrupted();
  const failed = (run: RunRecord, err: unknown, what: string) =>
    log?.error({ run: run.id, err: String(err) }, `recovering an interrupted run: ${what}`);
  // Snapshot dependencies before closing any child: SQL row order must not erase resumable delegations.
  const delegated = new Map<string, string>();
  for (const run of interrupted) {
    try {
      delegated.set(run.id, stillDelegated(store, run));
    } catch (err) {
      failed(run, err, "reading its delegations");
    }
  }
  // One bad record must never stop the core from starting: it is closed as failed, or skipped, and logged.
  for (const run of interrupted) {
    try {
      out.push(recoverOne(store, run, delegated.get(run.id) ?? ""));
    } catch (err) {
      failed(run, err, "closing it");
      try {
        out.push({ run: store.runs.setState(run, "failed", INTERRUPTED.error), resume: false });
        freeStuckThread(store, run.thread_id);
      } catch (again) {
        failed(run, again, "marking it failed");
      }
    }
  }
  return out;
}

function recoverOne(store: Store, run: RunRecord, delegated: string): { run: RunRecord; resume: boolean } {
  const resume = resumable(store, run);
  const text = resume ? "Interrupted by a restart of APX; picking it back up." : INTERRUPTED.preview;
  closeTurnLog(store, run, `This turn was interrupted by a restart of APX.${delegated}`);
  settleMessage(store, run, INTERRUPTED.error, {
    type: "notice",
    level: "warn",
    code: resume ? "run.resumed" : "run.interrupted",
    text,
  });
  const done = store.runs.setState(run, "failed", INTERRUPTED.error);
  if (!resume && store.threads.get(run.thread_id)?.state !== "idle")
    store.threads.patch(run.thread_id, { state: "failed", preview: text });
  return { run: done, resume };
}
