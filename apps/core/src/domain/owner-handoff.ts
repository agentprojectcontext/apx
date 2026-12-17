import { badRequest, conflict } from "../errors.ts";
import type { Store } from "./store.ts";

/** Resolve the retained original owner request and one completed direct delegation. See D-320. */
export function ownerTaskHandoff(store: Store, proof: { source_run: string; delegation_run: string }) {
  const source = store.runs.get(proof.source_run);
  const delegation = store.runs.get(proof.delegation_run);
  const origin = source?.input?.origin;
  const from = delegation?.input?.origin;
  const message = origin?.kind === "user" && origin.message_id ? store.messages.get(origin.message_id) : undefined;
  const target = delegation && store.threads.get(delegation.thread_id);
  const original = source && store.threads.get(source.thread_id);
  if (
    !source ||
    !delegation ||
    message?.author.kind !== "user" ||
    message.thread_id !== source.thread_id ||
    origin?.kind !== "user" ||
    origin.task_assignment ||
    source.parent_run_id ||
    source.input?.resume_of ||
    source.trigger !== "user" ||
    !original ||
    original.archived ||
    original.parent_id ||
    original.engine ||
    original.channel ||
    original.task_id ||
    !["home", "agent", "loose", "code"].includes(original.kind) ||
    store.tasks.byThread(original.id) ||
    store.threads.context(original.id).imported ||
    !store.agents.active(delegation.agent_id) ||
    target?.engine ||
    target?.channel ||
    !delegation.input?.text?.trim() ||
    from?.kind !== "agent" ||
    from.on_task ||
    from.task_assignment ||
    from.id !== source.agent_id ||
    from.run_id !== source.id ||
    from.thread_id !== source.thread_id ||
    delegation.parent_run_id !== source.id ||
    delegation.agent_id === source.agent_id ||
    store.threads.context(source.thread_id).client ||
    store.threads.context(delegation.thread_id).client ||
    target?.kind !== "a2a" ||
    target.parent_id !== source.thread_id ||
    target.archived ||
    target.agent_ids[0] !== delegation.agent_id
  )
    throw badRequest("the original owner request and direct delegation could not be verified");
  if (
    delegation.state !== "completed" ||
    (delegation.end_reason !== undefined && delegation.end_reason !== "normal") ||
    delegation.input.continues ||
    delegation.input.resume_of ||
    store.runs.latestId(delegation.thread_id) !== delegation.id ||
    store.runs.latestId(source.thread_id) !== source.id
  )
    throw conflict("the delegation changed or has not completed; refresh it before creating its task");
  const receipt = `task_handoff:${source.id}`;
  if (store.settings.get(receipt)) throw conflict("this owner request has already been used to create a task");
  return { source, delegation, message, receipt };
}
