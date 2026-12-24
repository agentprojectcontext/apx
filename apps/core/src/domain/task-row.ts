// A stored task read as the contract's: its query, with what other tables say of it, and its fields from the row.
import {
  Autonomy,
  ErrandPlace,
  ModelChoice,
  ProposalFrom,
  type Task,
  type TaskAsked,
  TaskIcon,
  type TaskKind,
  type TaskPriority,
  type TaskState,
} from "@apx/protocol";
import type { Selectable } from "kysely";
import { sql as raw } from "kysely";
import type { TasksTable } from "../db/schema.ts";
import { opt, qb } from "./sql.ts";
import { taskListOf, taskViewOf } from "./task-view.ts";

const askedOf = (json: string | null): TaskAsked[] => {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) ? (list as TaskAsked[]) : [];
  } catch {
    return [];
  }
};
const askedField = (json: string | null) => {
  const asked = askedOf(json);
  return asked.length ? { asked } : {};
};
/** The owner's model and mode for a task's turns; a stored value that no longer fits the contract is not shown. */
export const choiceFields = (model: string | null, mode: string | null) => {
  let choice: ModelChoice | undefined;
  try {
    choice = model ? ModelChoice.safeParse(JSON.parse(model)).data : undefined;
  } catch {}
  const kept = mode ? Autonomy.safeParse(mode).data : undefined;
  return { ...(choice ? { model_choice: choice } : {}), ...(kept ? { mode: kept } : {}) };
};
const fromField = (from: string | null) => {
  const kept = from ? ProposalFrom.safeParse(from).data : undefined;
  return kept ? { proposal_from: kept } : {};
};
/** What its agent keeps on it beside its stages; an icon that is no longer one is not shown. */
const keptFields = (r: {
  summary: string | null;
  icon: string | null;
  paused_at: string | null;
  stage_counts: string | null;
}) => {
  const icon = r.icon ? TaskIcon.safeParse(r.icon).data : undefined;
  return {
    ...opt("summary", r.summary),
    ...opt("paused_at", r.paused_at),
    ...(icon ? { icon } : {}),
    ...(r.stage_counts ? { stage_counts: JSON.parse(r.stage_counts) as NonNullable<Task["stage_counts"]> } : {}),
  };
};
/** A stored place that no longer fits the contract is dropped, never shown half-read. */
const placeOf = (json: string | null): ErrandPlace | undefined => {
  if (!json) return undefined;
  try {
    const r = ErrandPlace.safeParse(JSON.parse(json));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
};
const placeField = (json: string | null) => {
  const place = placeOf(json);
  return place ? { place } : {};
};
export const placeJson = (place: ErrandPlace | null | undefined) => {
  const r = place ? ErrandPlace.safeParse(place) : undefined;
  return r?.success ? JSON.stringify(r.data) : null;
};

export const keptAsked = (words: TaskAsked[]) => [...words].sort((a, b) => a.at.localeCompare(b.at));

const tookPart = (assignee: string | null, agents: string | null): string[] => [
  ...new Set([
    ...(assignee ? [assignee] : []),
    ...(JSON.parse(agents ?? "[]") as (string | null)[]).flatMap((a) => a ?? []),
  ]),
];

/** Tasks with the name of their commitment's person; a deleted one is none until it is brought back. */
export const tasksQuery = (deleted = false) =>
  qb
    .selectFrom("tasks")
    .leftJoin("persons", "persons.id", "tasks.person_id")
    .where("tasks.deleted_at", deleted ? "is not" : "is", null)
    .selectAll("tasks")
    .select("persons.name as person_name")
    // The chats its agents worked it in (task-work.ts).
    .select((eb) =>
      eb
        .selectFrom("threads")
        .whereRef("threads.task_id", "=", "tasks.id")
        .select((c) => c.fn.countAll<number>().as("n"))
        .as("chats"),
    )
    .select(
      raw<
        string | null
      >`(select json_object('pending', sum(s.state = 'pending'), 'doing', sum(s.state = 'doing'), 'done', sum(s.state = 'done')) from task_stages s where s.task_id = tasks.id and s.removed_at is null having count(*) > 0)`.as(
        "stage_counts",
      ),
    )
    // Who took part: each chat's agent for it, and each teammate asked from its home or any of its chats.
    .select(
      raw<
        string | null
      >`(select json_group_array(a) from (select distinct json_extract(t.agent_ids, '$[0]') as a from threads t where t.task_id = tasks.id or t.parent_id = tasks.thread_id or t.parent_id in (select c.id from threads c where c.task_id = tasks.id)))`.as(
        "agents",
      ),
    );

const toEntry = (
  r: Selectable<TasksTable> & {
    person_name: string | null;
    chats: number | null;
    agents: string | null;
    stage_counts: string | null;
  },
): Omit<Task, "list" | "view"> => ({
  id: r.id,
  ...opt("project_id", r.project_id),
  title: r.title,
  description: r.description,
  status: r.status,
  state: r.state as TaskState,
  kind: r.kind as TaskKind,
  ...placeField(r.place),
  priority: r.priority as TaskPriority,
  tags: JSON.parse(r.tags) as string[],
  ...opt("assignee", r.assignee),
  ...opt("hat", r.hat),
  ...opt("parent_id", r.parent_id),
  thread_id: r.thread_id,
  awaits_owner: Boolean(r.awaits_owner),
  ...opt("due_at", r.due_at),
  ...opt("remind_at", r.remind_at),
  ...opt("start_at", r.start_at),
  ...opt("active_until", r.active_until),
  ...opt("look_at", r.look_at),
  ...opt("reviewer", r.reviewer),
  ...opt("goal", r.goal),
  ...askedField(r.asked),
  ...opt("plan", r.plan),
  ...keptFields(r),
  ...(r.proposed ? { proposed: true } : {}),
  ...opt("proposed_by", r.proposed_by),
  ...(r.proposal_intent === "capture" || r.proposal_intent === "work" ? { proposal_intent: r.proposal_intent } : {}),
  ...fromField(r.proposal_from),
  ...choiceFields(r.model_choice, r.mode),
  // A person removed before this fix left an id behind: shown as no person, never as the id.
  ...(r.person_id && r.person_name
    ? {
        person_id: r.person_id,
        person_name: r.person_name,
        owed_by: (r.owed_by ?? "owner") as "owner" | "person",
      }
    : {}),
  ...(r.outcome === "kept" || r.outcome === "missed" || r.outcome === "dropped" || r.outcome === "expired"
    ? { outcome: r.outcome }
    : {}),
  renegotiated: r.renegotiated,
  chats: Number(r.chats ?? 0),
  agents: tookPart(r.hat ?? r.assignee, r.agents),
  created_by: r.created_by,
  created_at: r.created_at,
  updated_at: r.updated_at,
  activity_at: r.activity_at,
});

export const toTask = (r: Parameters<typeof toEntry>[0]): Task => {
  const t = toEntry(r);
  return { ...t, list: taskListOf(t), view: taskViewOf(t) };
};
