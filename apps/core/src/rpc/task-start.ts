// Whether the owner asked for work on something nobody was on yet (DECISIONS.md#d-326): the one check behind every way an
// agent could give it to someone, so a tool that skips its own gate changes nothing.
import type { Task } from "@apx/protocol";
import { proposalFrom } from "../domain/proposal-source.ts";
import { askedApart } from "../domain/separate-work.ts";
import type { Store } from "../domain/store.ts";
import { ownerOrdered } from "../domain/task-asked.ts";
import { homeDecision } from "../tools/home-work.ts";
import type { CallContext } from "./context.ts";

/**
 * The owner's words in the order this turn carries ask for the work. An agent's own note also starts at
 * their yes or standing choice in Home, or as a piece of the task this very chat works on.
 */
export function asksToStart(store: Store, task: Task, assignee: string | null | undefined, ctx: CallContext): boolean {
  const caller = ctx.agent;
  const agent = caller && store.agents.get(caller.id);
  const run = caller && store.runs.get(caller.run_id);
  const thread = caller && store.threads.get(caller.thread_id);
  if (!agent || !run || !thread) return false;
  if (ownerOrdered(store, run.id, thread.id) && askedApart(store, agent.id, run.id)) return true;
  // What the owner wrote down starts only at their asking: neither below is about it.
  if (task.created_by === "owner") return false;
  if (task.parent_id && task.parent_id === thread.task_id) return true;
  if (thread.kind !== "home" || !task.project_id) return false;
  const turn = { agent, thread, run, untrusted: () => Boolean(proposalFrom(store, run.id)) };
  const draft = { kind: "task" as const, title: task.title, project_id: task.project_id };
  return homeDecision(store, turn, assignee ? { ...draft, agent_id: assignee } : draft).way === "start";
}
