// A chat working its own plan (no task) does not stop with steps left and nothing to come: after a result turn that
// only reported (DECISIONS.md#d-232), or after the owner's own turn that wrote the plan and ended without finishing
// it or asking them anything (DECISIONS.md#d-315). One turn each; the follow-up itself never chains.
import { ownerAsked, type RunRecord } from "../domain/runs.ts";
import type { Store } from "../domain/store.ts";
import { agentTrip, trip } from "./breaker.ts";
import type { AdmitFn } from "./engine.ts";
import { answerOf } from "./run-outcome.ts";
import { awaiting } from "./task-continue.ts";

const RESULTS = new Set(["delegation_result", "delegation_results", "task_result", "workflow_result"]);

/** The plan this chat's agent last wrote, when a step is still left. */
function openPlan(store: Store, threadId: string): boolean {
  const part = store.messages.latestPart(threadId, "plan");
  return part?.type === "plan" && part.steps.some((s) => s.state !== "done");
}

/**
 * The owner asked for this turn and it wrote the chat's plan on APX's own loop, ending normally. An engine session
 * (Claude Code, Codex, an ACP agent) runs its own loop to its end and keeps its own checklist (DECISIONS.md#d-313).
 */
function ownerPlanTurn(store: Store, run: RunRecord, tools: string[]): boolean {
  if ((run.harness ?? "native") !== "native" || run.end_reason !== "normal") return false;
  const askedIn = (id: string) => store.runs.get(store.inputs.get(id)?.run_id ?? "")?.input?.origin;
  return ownerAsked(run.input?.origin, askedIn) && tools.includes("plan");
}

/** Starts one more turn for `run`'s chat plan when it stopped with steps left and nothing else is to come. */
export function continuePlan(store: Store, admit: AdmitFn, run: RunRecord): RunRecord | undefined {
  if (run.state !== "completed") return undefined;
  const tools = store.runs.steps(run.id).map((s) => s.tool);
  const result = RESULTS.has(run.input?.origin.kind ?? "");
  // A result turn that acted (delegated the next part, worked on it) took its step.
  if (result ? tools.some((t) => t !== "plan") : !ownerPlanTurn(store, run, tools)) return undefined;
  const thread = store.threads.get(run.thread_id);
  // A task's chat goes on through the task (task-continue.ts).
  if (!thread || thread.task_id || !openPlan(store, thread.id)) return undefined;
  const answer = answerOf(store, run)?.trim();
  if (!answer || /[?？]\s*$/.test(answer)) return undefined;
  if (store.runs.nextQueued(thread.id) || awaiting(store, thread.id)) return undefined;
  if (trip(store, thread.id) || agentTrip(store, thread.id, run.agent_id)) return undefined;
  return admit({
    thread_id: thread.id,
    agent_id: run.agent_id,
    trigger: "system",
    origin: { kind: "plan_continue", from_run: run.id, ...(result ? {} : { after: "owner" as const }) },
    text: "",
    reply_to: run.input?.reply_to,
  });
}
