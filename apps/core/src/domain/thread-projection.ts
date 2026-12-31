import type { Thread } from "@apx/protocol";
import type { Selectable } from "kysely";
import type { ThreadsTable } from "../db/schema.ts";
import { opt } from "./sql.ts";
import type { ThreadContext } from "./threads.ts";

/** What a chat's context shows outside: the model picked in its composer, the release it tells about, a helper's name. */
function fromContext(
  context: string,
): Pick<
  Thread,
  | "model_choice"
  | "release"
  | "flow"
  | "worker"
  | "mail_mark"
  | "call"
  | "moved_to"
  | "promoted_from"
  | "from_task"
  | "about_task"
  | "stage"
  | "former"
  | "follows"
  | "hat"
  | "no_hats"
> & { record?: true; post?: NonNullable<Thread["channel"]>["post"] } {
  try {
    const c = JSON.parse(context) as ThreadContext;
    const flow = c.flow_step?.flow;
    return {
      ...(c.audience_consult_record || c.hat_record || c.post ? { record: true as const } : {}),
      ...(c.post ? { post: c.post } : {}),
      ...(c.hat_record ? { former: true } : {}),
      ...(c.follows ? { follows: c.follows } : {}),
      ...(c.hat ? { hat: c.hat } : {}),
      ...(c.client || c.flow_step?.bot ? { no_hats: true } : {}),
      ...(c.model_choice ? { model_choice: c.model_choice } : {}),
      ...(c.release ? { release: c.release.version } : {}),
      ...(flow ? { flow: { id: flow, ...(c.flow_step?.node ? { step: c.flow_step.node } : {}) } } : {}),
      ...(c.worker ? { worker: c.worker.name } : {}),
      ...(c.mail_mark ? { mail_mark: c.mail_mark } : {}),
      ...(c.call ? { call: c.call } : {}),
      ...(c.moved_to ? { moved_to: c.moved_to } : {}),
      ...(c.promoted_from ? { promoted_from: c.promoted_from } : {}),
      ...(c.from_task ? { from_task: c.from_task } : {}),
      ...(c.about_task ? { about_task: c.about_task } : {}),
      ...(c.stage ? { stage: true } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Whether the owner writes in this chat: not in an agent's sub-thread (it answers the chat that opened it), where a
 * task is worked, in a consult record, among a post's public comments (each has its own reply), nor where who answered is a hat now. The core refuses their words elsewhere and
 * the apps show the chat read-only (DECISIONS.md#d-311). Which of a task's chats does take them depends on the task:
 * `ownerTalksTo`, and `talkOf` in the apps (DECISIONS.md#d-355).
 */
const ownerWrites = (t: Pick<Thread, "kind" | "parent_id" | "task_id">, record = false): boolean =>
  !record && t.kind !== "a2a" && t.kind !== "task" && !t.parent_id && !t.task_id;

export const toThread = (r: Selectable<ThreadsTable> & { routine_id?: string | null }): Thread => {
  const { record, post, ...shown } = fromContext(r.context);
  return {
    id: r.id,
    kind: r.kind as Thread["kind"],
    title: r.custom_title ?? r.title,
    ...(r.custom_title ? { auto_title: r.title } : {}),
    ...(r.pinned ? { pinned: true } : {}),
    ...(r.archived ? { archived: true } : {}),
    agent_ids: JSON.parse(r.agent_ids) as string[],
    ...opt("project_id", r.project_id),
    ...opt("parent_id", r.parent_id),
    ...opt("task_id", r.task_id),
    ...opt("routine_id", r.routine_id),
    ...opt("session", r.session),
    ...opt("cwd", r.cwd),
    ...opt("engine", r.engine),
    ...(r.write_policy ? { write: r.write_policy as NonNullable<Thread["write"]> } : {}),
    ...(r.channel
      ? {
          channel: {
            id: r.channel,
            conversation: String(r.conversation),
            ...opt("person_id", r.person_id),
            ...(post ? { post } : {}),
          },
        }
      : {}),
    ...shown,
    owner_writes: ownerWrites(
      { kind: r.kind as Thread["kind"], parent_id: r.parent_id ?? undefined, task_id: r.task_id ?? undefined },
      record,
    ),
    state: r.state as Thread["state"],
    preview: r.preview,
    ...(r.preview_by_owner ? { preview_by_owner: true } : {}),
    unread: Number(r.unread),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
};
