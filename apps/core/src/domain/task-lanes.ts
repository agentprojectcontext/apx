// What the office clock may start or look at next. Eligibility is filtered here, in SQL, before any limit: a board
// with thousands of open tasks never hides an eligible one behind the most recently active (DECISIONS.md#d-206).
import { sql as raw } from "kysely";
import { qb, type Sql } from "./sql.ts";

/** Every character JavaScript's `trim()` strips (SQLite's strips only spaces): a start refuses what is blank by it. */
const BLANK =
  "\u0009\u000a\u000b\u000c\u000d \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
const PRIORITY = raw<number>`case tasks.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`;
/** When the task was last given to its agent: its creation with one, or the last assignment. */
const ASSIGNED_AT = raw<string>`(select e.at from task_events e where e.task_id = tasks.id and e.op in ('assign', 'create')
  and json_type(e.data, '$.assignee') = 'text' order by e.n desc limit 1)`;

/** Open work an agent could begin now: described, not proposed or in review, its agent known, no chat yet, not held. */
function startable(held: readonly string[]) {
  return qb
    .selectFrom("tasks")
    .select("tasks.id")
    .where("tasks.state", "=", "open")
    .where("tasks.deleted_at", "is", null)
    .where("tasks.paused_at", "is", null)
    .where("tasks.proposed", "=", 0)
    .where("tasks.status", "!=", "review")
    .where(raw<string>`trim(tasks.description, ${BLANK})`, "!=", "")
    .where((eb) => eb.exists(eb.selectFrom("agents").select("agents.id").whereRef("agents.id", "=", "tasks.assignee")))
    .where((eb) =>
      eb.not(eb.exists(eb.selectFrom("threads").select("threads.id").whereRef("threads.task_id", "=", "tasks.id"))),
    )
    .where(raw<boolean>`tasks.id not in (select value from json_each(${JSON.stringify(held)}))`);
}

/** Open tasks an agent has, accepted, whatever they stand at; not the owner's commitments and errands. */
const withAgent = () =>
  qb
    .selectFrom("tasks")
    .select("tasks.id")
    .where("tasks.state", "=", "open")
    .where("tasks.deleted_at", "is", null)
    .where("tasks.proposed", "=", 0)
    .where("tasks.kind", "=", "task")
    .where((eb) => eb.exists(eb.selectFrom("agents").select("agents.id").whereRef("agents.id", "=", "tasks.assignee")));

export function taskLanesRepo({ all }: Sql) {
  return {
    /** Tasks whose start time came and whose work never began, the longest waiting first. */
    scheduled(at: string, held: readonly string[], limit: number): string[] {
      return all(
        startable(held)
          .where("tasks.start_at", "is not", null)
          .where("tasks.start_at", "<=", at)
          .orderBy("tasks.start_at")
          .orderBy("tasks.id")
          .limit(limit),
      ).map((r) => r.id);
    },
    /** Tasks given to an agent since `since` that never began, the most pressing first (priority, nearest due date). */
    unstarted(since: string, at: string, held: readonly string[], limit: number): string[] {
      return all(
        startable(held)
          .where((eb) => eb.or([eb("tasks.start_at", "is", null), eb("tasks.start_at", "<=", at)]))
          .where(ASSIGNED_AT, ">=", since)
          .orderBy(PRIORITY)
          .orderBy(raw`tasks.due_at is null`)
          .orderBy("tasks.due_at")
          .orderBy("tasks.id")
          .limit(limit),
      ).map((r) => r.id);
    },
    /** Agents' tasks that wait for the owner, a delivery to check among them, the longest quiet first. */
    waiting(): string[] {
      return all(
        withAgent()
          .where((eb) =>
            eb.or([
              eb("tasks.awaits_owner", "=", 1),
              eb.and([eb("tasks.status", "=", "review"), eb("tasks.reviewer", "is", null)]),
            ]),
          )
          .where("tasks.paused_at", "is", null)
          .orderBy("tasks.activity_at")
          .orderBy("tasks.id"),
      ).map((r) => r.id);
    },
    /**
     * Agents' tasks nothing happened to since `before`, stopped ones too, whose owner was not asked about this quiet
     * spell: not those waiting for them, starting later or with open work under them.
     */
    quiet(before: string, at: string): string[] {
      return all(
        withAgent()
          .innerJoin("threads", "threads.id", "tasks.thread_id")
          .where("tasks.activity_at", "<", before)
          // Waiting for the owner has a clock of its own, except while they have it stopped.
          .where((eb) =>
            eb.or([
              eb("tasks.paused_at", "is not", null),
              eb.and([
                eb("tasks.awaits_owner", "=", 0),
                eb.or([eb("tasks.status", "!=", "review"), eb("tasks.reviewer", "is not", null)]),
              ]),
            ]),
          )
          .where((eb) => eb.or([eb("tasks.start_at", "is", null), eb("tasks.start_at", "<=", at)]))
          .where(raw<boolean>`json_extract(threads.context, '$.quiet_told') is not tasks.activity_at`)
          .where(raw<boolean>`not exists (select 1 from tasks c where c.parent_id = tasks.id and c.state = 'open'
            and c.deleted_at is null)`)
          .orderBy("tasks.activity_at")
          .orderBy("tasks.id"),
      ).map((r) => r.id);
    },
    /**
     * Agents' tasks that follow something until a date and are not stopped by the owner nor in their hands to check:
     * that wait has a clock of its own.
     */
    active(): string[] {
      return all(
        withAgent()
          .where("tasks.active_until", "is not", null)
          .where("tasks.paused_at", "is", null)
          .where((eb) => eb.or([eb("tasks.status", "!=", "review"), eb("tasks.reviewer", "is not", null)]))
          .orderBy("tasks.active_until")
          .orderBy("tasks.id"),
      ).map((r) => r.id);
    },
    /** Tasks whose agent found something Home has not told, ended ones too. */
    withNews(): string[] {
      return all(
        qb
          .selectFrom("tasks")
          .innerJoin("threads", "threads.id", "tasks.thread_id")
          .select("tasks.id")
          .where("tasks.deleted_at", "is", null)
          .where("tasks.proposed", "=", 0)
          .where(raw<boolean>`json_array_length(threads.context, '$.look_news') > 0`)
          .orderBy("tasks.id"),
      ).map((r) => r.id);
    },
    /** Tasks past their last day with no agent on them, so nothing else would end them. */
    endedUnheld(at: string): string[] {
      return all(
        qb
          .selectFrom("tasks")
          .select("tasks.id")
          .where("tasks.state", "=", "open")
          .where("tasks.deleted_at", "is", null)
          .where("tasks.paused_at", "is", null)
          .where("tasks.proposed", "=", 0)
          .where("tasks.active_until", "<=", at)
          .where((eb) =>
            eb.not(eb.exists(eb.selectFrom("agents").select("agents.id").whereRef("agents.id", "=", "tasks.assignee"))),
          )
          .orderBy("tasks.id"),
      ).map((r) => r.id);
    },
    /**
     * Tasks in progress with an agent and no open subtask, after `after` in id order: the stall check walks them a page
     * at a time, so each is looked at whatever its activity.
     */
    inProgress(after: string, limit: number): string[] {
      return all(
        qb
          .selectFrom("tasks")
          .select("tasks.id")
          .where("tasks.state", "=", "open")
          .where("tasks.status", "=", "doing")
          // One that follows something for days has a clock of its own (engine/task-active.ts).
          .where("tasks.active_until", "is", null)
          .where("tasks.deleted_at", "is", null)
          .where("tasks.paused_at", "is", null)
          .where("tasks.awaits_owner", "=", 0)
          .where("tasks.proposed", "=", 0)
          .where("tasks.id", ">", after)
          .where((eb) =>
            eb.exists(eb.selectFrom("agents").select("agents.id").whereRef("agents.id", "=", "tasks.assignee")),
          )
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom("tasks as child")
                  .select("child.id")
                  .whereRef("child.parent_id", "=", "tasks.id")
                  .where("child.state", "=", "open")
                  .where("child.deleted_at", "is", null),
              ),
            ),
          )
          .orderBy("tasks.id")
          .limit(limit),
      ).map((r) => r.id);
    },
  };
}
