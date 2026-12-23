// Tasks: the row is the task as it is now; every change is also an event, so its history can be told. The board's
// columns are a setting; "done" and "dropped" are states, never columns.
import {
  Autonomy,
  type CommitmentOutcome,
  ErrandPlace,
  ModelChoice,
  ProposalFrom,
  type Task,
  type TaskAsked,
  type TaskColumn,
  type TaskEvent,
  TaskIcon,
  type TaskKind,
  type TaskPriority,
  type TaskState,
} from "@apx/protocol";
import type { Selectable } from "kysely";
import { sql as raw } from "kysely";
import type { Bus } from "../bus.ts";
import type { TasksTable } from "../db/schema.ts";
import { badRequest, notFound, unauthorized } from "../errors.ts";
import { AGENT_HAT } from "./agents.ts";
import { ownerAgentOf, placeName } from "./owner-work.ts";
import { worksIn } from "./projects.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";
import type { Store } from "./store.ts";
import { type StageChange, syncPlan } from "./task-stages.ts";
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
const choiceFields = (model: string | null, mode: string | null) => {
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
const placeJson = (place: ErrandPlace | null | undefined) => {
  const r = place ? ErrandPlace.safeParse(place) : undefined;
  return r?.success ? JSON.stringify(r.data) : null;
};

const keptAsked = (words: TaskAsked[]) => [...words].sort((a, b) => a.at.localeCompare(b.at));

export const DEFAULT_COLUMNS: TaskColumn[] = [
  { id: "backlog", label: "Backlog" },
  { id: "todo", label: "To do" },
  { id: "doing", label: "Doing" },
  { id: "review", label: "Review" },
];

/** The board's columns: the owner's, or the default ones when none are saved (or they do not read). */
/** Agents' messages on one open task past which cleaning it is offered (DECISIONS.md#d-202). */
export const NOISY_COMMENTS = 15;

export function columnsOf(store: Store): TaskColumn[] {
  return store.settings.read("task_columns");
}

/**
 * A due date as a moment: a bare day ("2026-10-05") means 09:00 that day, local time; otherwise an ISO date-time.
 * Nothing ambiguous ("05/10/2026") or impossible ("2026-02-31") is accepted.
 */
export function dueOf(text: string | null | undefined): string | null {
  if (!text) return null;
  const v = text.trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  let d: Date;
  if (day) {
    const [y, m, dd] = [Number(day[1]), Number(day[2]), Number(day[3])];
    d = new Date(y, m - 1, dd, 9);
    if (d.getMonth() !== m - 1 || d.getDate() !== dd) throw badRequest(`"${text}" is not a date`);
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) d = new Date(v);
  else throw badRequest(`"${text}" is not a date (use 2026-10-05 or an ISO date-time)`);
  const year = d.getFullYear();
  if (Number.isNaN(d.getTime()) || year < 2000 || year > 2200) throw badRequest(`"${text}" is not a date`);
  return d.toISOString();
}

/** Tags as typed, without repeats (any case). */
export const tagsOf = (tags: string[] | undefined) =>
  tags && [...new Map(tags.map((t) => [t.trim().toLowerCase(), t.trim()])).values()].filter(Boolean);

// The checks a task call must pass, in one place: the methods run them, and the task tools run them before the owner
// is asked, so nobody approves a call that could only fail.

/**
 * Where a caller works on the board: undefined is all of it (the owner, or the super-agent outside any project);
 * any other agent works on its chat's project and the global tasks. `owner`: one of the owner's agents working for
 * the owner, which may also reach other projects' tasks (DECISIONS.md#d-271).
 */
export type BoardScope = { project: string | undefined; owner?: true };

export function boardScope(
  store: Store,
  agent: { id: string; thread_id: string } | undefined,
  ctx: { client?: unknown; channel?: unknown } = {},
): BoardScope | undefined {
  if (!agent) return undefined;
  const project = store.threads.get(agent.thread_id)?.project_id;
  if (!project && store.agents.get(agent.id)?.kind === "secretary") return undefined;
  return ownerAgentOf(store, { agent, ...ctx }) ? { project, owner: true } : { project };
}

/** Whether a scoped caller may work on tasks of `project`; a project being moved stays fenced both ways. */
export function reaches(store: Store, scope: BoardScope | undefined, project: string | undefined): boolean {
  if (!scope || !project || project === scope.project) return true;
  if (!scope.owner) return false;
  const moving = new Set(store.projectProtection.list().map((p) => p.project));
  return !moving.has(project) && !(scope.project && moving.has(scope.project));
}

const outOfReach = (scope: BoardScope, outsider: string) =>
  unauthorized(scope.owner ? "that project is being moved: its tasks are out of reach until the move ends" : outsider);

/** New tasks go to the caller's project unless it names another it reaches; the global super-agent may use the assignee's. */
export function taskProject(
  store: Store,
  agent: { id: string; thread_id: string } | undefined,
  request: { project?: string | undefined; assignee?: string | undefined },
  ctx: { client?: unknown; channel?: unknown } = {},
): string | undefined {
  const scope = boardScope(store, agent, ctx);
  if (scope) {
    if (request.project === undefined || request.project === scope.project) return scope.project;
    if (!reaches(store, scope, request.project))
      throw outOfReach(scope, "an agent creates tasks only in its own project");
    return request.project;
  }
  return request.project ?? (agent && request.assignee ? store.agents.get(request.assignee)?.project_id : undefined);
}

/** A task the caller may see and change. */
export function visibleTask(
  store: Store,
  id: string,
  scope: BoardScope | undefined,
  get: (id: string) => Task | undefined = store.tasks.get,
): Task {
  const t = get(id);
  if (!t) throw notFound(`task ${id}`);
  if (scope && !reaches(store, scope, t.project_id))
    throw outOfReach(scope, "an agent works only on its own project's tasks");
  return t;
}

/** A column the board has. */
export function checkColumn(store: Store, status: string | undefined): void {
  const columns = columnsOf(store);
  if (status && !columns.some((c) => c.id === status))
    throw badRequest(`no column "${status}" (columns: ${columns.map((c) => c.id).join(", ")})`);
}

/** An assignee must exist and belong to the task's project (or to none); an agent is told how to reach it instead. */
export function checkAssignee(
  store: Store,
  id: string | null | undefined,
  project: string | undefined,
  byAgent = false,
): void {
  if (!id) return;
  const a = store.agents.get(id);
  if (!a) throw notFound(`agent ${id}`);
  if (worksIn(store.projects, a.project_id, project)) return;
  // The id is for an agent's next call; a person reads the project's name only.
  const there = a.project_id ? ` (${placeName(store, a.project_id)}${byAgent ? `, id ${a.project_id}` : ""})` : "";
  throw badRequest(
    `${a.name} works in another project${there}${byAgent ? ": put the task in their project (project) or ask them with delegate" : ""}`,
  );
}

/** A person by id or exact name (any case); never the owner or a blocked person, never a guess between two. */
export function personOf(store: Store, ref: string): string {
  const key = ref.trim().toLowerCase();
  const byId = store.persons.get(ref);
  const named = byId ? [byId] : store.persons.list().filter((x) => x.name.toLowerCase() === key);
  if (named.length > 1) throw badRequest(`${named.length} contacts are called ${ref}; use the id`);
  const p = named[0];
  if (!p) throw notFound(`person ${ref} (add them to your contacts first)`);
  if (p.role === "owner") throw badRequest("a commitment is with someone else, not with the owner");
  if (p.role === "blocked") throw badRequest(`${p.name} is blocked`);
  return p.id;
}

/** Whether a commitment can be settled that way. */
export function checkSettle(t: Task, outcome: CommitmentOutcome | "renegotiated", due_at: string | undefined): void {
  if (t.kind !== "commitment") throw badRequest("only a commitment is kept, missed or renegotiated");
  if (outcome !== "renegotiated") return;
  if (!due_at) throw badRequest("a renegotiated commitment needs its new date (due_at)");
  if (t.state !== "open") throw badRequest("reopen it first: a closed commitment has no date to move");
  dueOf(due_at);
}

/** Its agent first, then the others that took part, each once. */
const tookPart = (assignee: string | null, agents: string | null): string[] => [
  ...new Set([
    ...(assignee ? [assignee] : []),
    ...(JSON.parse(agents ?? "[]") as (string | null)[]).flatMap((a) => a ?? []),
  ]),
];

/** Tasks with the name of their commitment's person; a deleted one is none until it is brought back. */
const tasksQuery = (deleted = false) =>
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
  ...(r.outcome === "kept" || r.outcome === "missed" || r.outcome === "dropped" ? { outcome: r.outcome } : {}),
  renegotiated: r.renegotiated,
  chats: Number(r.chats ?? 0),
  agents: tookPart(r.hat ?? r.assignee, r.agents),
  created_by: r.created_by,
  created_at: r.created_at,
  updated_at: r.updated_at,
  activity_at: r.activity_at,
});

const toTask = (r: Parameters<typeof toEntry>[0]): Task => {
  const t = toEntry(r);
  return { ...t, list: taskListOf(t), view: taskViewOf(t) };
};

export type TaskReviewHandoff = { author: string; reviewer: string; round: number };

export function taskReviewHandoff(value: unknown): TaskReviewHandoff | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (
    !("author" in value) ||
    typeof value.author !== "string" ||
    !("reviewer" in value) ||
    typeof value.reviewer !== "string" ||
    !("round" in value) ||
    typeof value.round !== "number" ||
    !Number.isSafeInteger(value.round) ||
    value.round < 1
  )
    return undefined;
  return { author: value.author, reviewer: value.reviewer, round: value.round };
}

export type TaskChange = Partial<{
  title: string;
  description: string;
  status: string;
  state: TaskState;
  assignee: string | null;
  hat: string | null;
  project_id: string | null;
  parent_id: string | null;
  kind: TaskKind;
  place: ErrandPlace | null;
  priority: TaskPriority;
  tags: string[];
  due_at: string | null;
  remind_at: string | null;
  start_at: string | null;
  reviewer: string | null;
  goal: string | null;
  plan: string | null;
  summary: string | null;
  icon: TaskIcon | null;
  /** What tasks.stages changed, for the history. */
  stages: StageChange[];
  /** The free-text plan the first stages replaced: the history keeps it whole. */
  plan_before: string;
  proposed: boolean;
  proposal_intent: NonNullable<Task["proposal_intent"]>;
  model_choice: ModelChoice | null;
  mode: Autonomy | null;
  proposal_from: ProposalFrom | null;
  awaits_owner: boolean;
  /** Stopped: nothing starts on it until the owner lets it go on. */
  paused: boolean;
  person_id: string | null;
  owed_by: "owner" | "person";
  outcome: CommitmentOutcome | null;
}>;

export function tasksRepo(q: Sql, bus: Bus) {
  const { one, all, run } = q;
  /** Whether this is with someone the owner blocked. */
  const quiet = (t: Task): boolean =>
    Boolean(
      t.person_id && one(qb.selectFrom("persons").select("role").where("id", "=", t.person_id))?.role === "blocked",
    );
  /** The task as apps and agents see it: one with a blocked person does not wait for the owner until they are let in. */
  const shown = (t: Task): Task => {
    if (!t.awaits_owner || !quiet(t)) return t;
    const calm = { ...t, awaits_owner: false };
    return { ...calm, view: taskViewOf(calm) };
  };
  const emit = (t: Task) => bus.emit({ type: "task.updated", task: shown(t) });
  const event = (taskId: string, op: TaskEvent["op"], by: string, data: Record<string, unknown> = {}) =>
    run(qb.insertInto("task_events").values({ task_id: taskId, at: now(), op, by, data: JSON.stringify(data) }));

  /**
   * Who works a task: one given to a hat is its project's agent's, with that hat on. `cur`: the same assignee again,
   * with no hat said, keeps the task's.
   */
  const workerOf = (
    assignee: string | null,
    hat: string | null | undefined,
    cur?: Task,
  ): { assignee: string | null; hat?: string | null } => {
    const wearer =
      assignee &&
      one(
        qb
          .selectFrom("agents")
          .innerJoin("projects", "projects.id", "agents.project_id")
          .select("projects.hats")
          .where("agents.id", "=", assignee)
          .where("agents.archived", "=", AGENT_HAT),
      )?.hats;
    if (wearer) return { assignee: wearer, hat: assignee };
    if (hat === undefined && (!cur?.hat || cur.assignee === assignee)) return { assignee };
    return { assignee, hat: hat ?? null };
  };
  const repo = {
    quiet,
    shown,
    /** Every app reads the task again, though nothing of it changed. */
    announce(id: string): void {
      const t = repo.get(id);
      if (t) emit(t);
    },
    /** What came due with this person is reminded again: they were blocked, and its notice went with that. */
    remindAgain(personId: string): void {
      run(
        qb
          .updateTable("tasks")
          .set({ reminded_at: null })
          .where("person_id", "=", personId)
          .where("state", "=", "open"),
      );
    },
    get(id: string, deleted?: true): Task | undefined {
      const r = one(tasksQuery(deleted).where("tasks.id", "=", id));
      return r ? toTask(r) : undefined;
    },
    /** The owner's model and mode for a task's turns, with its project and state: what each permission check reads. */
    choice(
      id: string,
    ): { model_choice?: ModelChoice; mode?: Autonomy; project_id?: string; open: boolean } | undefined {
      const r = one(
        qb.selectFrom("tasks").select(["model_choice", "mode", "project_id", "state"]).where("id", "=", id),
      );
      return r
        ? { ...choiceFields(r.model_choice, r.mode), ...opt("project_id", r.project_id), open: r.state === "open" }
        : undefined;
    },
    byThread(threadId: string): Task | undefined {
      const r = one(tasksQuery().where("tasks.thread_id", "=", threadId));
      return r ? toTask(r) : undefined;
    },
    /** Whether a task of this kind and title is in the project (or in none), in any state. */
    has(o: { kind: TaskKind; project_id: string | undefined; title: string }): boolean {
      const q = qb
        .selectFrom("tasks")
        .select("id")
        .where("kind", "=", o.kind)
        .where("title", "=", o.title)
        .where("deleted_at", "is", null);
      const scoped =
        o.project_id === undefined ? q.where("project_id", "is", null) : q.where("project_id", "=", o.project_id);
      return Boolean(one(scoped.limit(1)));
    },
    hasOpenTitle(title: string, project?: string | null): boolean {
      return Boolean(
        one(
          qb
            .selectFrom("tasks")
            .select("id")
            .where("state", "=", "open")
            .where("deleted_at", "is", null)
            .where(raw<boolean>`lower(trim(title)) = lower(trim(${title}))`)
            .$if(!!project, (q) => q.where("project_id", "=", project as string))
            .$if(!project, (q) => q.where("project_id", "is", null))
            .limit(1),
        ),
      );
    },
    countProposedBy(proposer: string): number {
      return (
        one(
          qb
            .selectFrom("tasks")
            .select((c) => c.fn.countAll<number>().as("n"))
            .where("state", "=", "open")
            .where("deleted_at", "is", null)
            .where("proposed", "=", 1)
            .where("proposed_by", "=", proposer),
        )?.n ?? 0
      );
    },
    /** Newest activity first. `projects` limits to those projects (undefined in the list = tasks without one). */
    list(o: {
      projects?: Array<string | undefined>;
      state?: TaskState;
      assignee?: string;
      commitments?: boolean;
      person?: string;
      parent?: string;
      from_thread?: string;
      limit: number;
      exhaustive?: boolean;
      after?: string;
    }): Task[] {
      let q = tasksQuery();
      if (o.projects) {
        const ids = o.projects.filter((p): p is string => p !== undefined);
        const global = o.projects.includes(undefined);
        if (!ids.length && !global) return [];
        q = q.where((eb) =>
          eb.or([
            ...(ids.length ? [eb("tasks.project_id", "in", ids)] : []),
            ...(global ? [eb("tasks.project_id", "is", null)] : []),
          ]),
        );
      }
      if (o.state) q = q.where("tasks.state", "=", o.state);
      if (o.assignee) q = q.where("tasks.assignee", "=", o.assignee);
      if (o.commitments) q = q.where("tasks.person_id", "is not", null);
      if (o.person) q = q.where("tasks.person_id", "=", o.person);
      if (o.parent) q = q.where("tasks.parent_id", "=", o.parent);
      if (o.from_thread)
        q = q.where((eb) =>
          eb.exists(
            eb
              .selectFrom("task_events")
              .select("task_id")
              .whereRef("task_events.task_id", "=", "tasks.id")
              .where("op", "=", "create")
              .where(raw<string>`json_extract(task_events.data, '$.from_thread')`, "=", o.from_thread as string),
          ),
        );
      if (o.exhaustive) {
        if (o.after) q = q.where("tasks.id", ">", o.after);
        return all(q.orderBy("tasks.id", "asc").limit(o.limit)).map(toTask);
      }
      return all(q.orderBy("tasks.activity_at", "desc").limit(o.limit)).map(toTask);
    },
    create(t: {
      title: string;
      description?: string | undefined;
      project_id?: string | undefined;
      assignee?: string | undefined;
      /** The hat it is worked with; an assignee that is a hat says it too. */
      hat?: string | undefined;
      status: string;
      parent_id?: string | undefined;
      due_at?: string | undefined;
      remind_at?: string | undefined;
      start_at?: string | undefined;
      goal?: string | undefined;
      plan?: string | undefined;
      /** The owner's words of the turn that created it (see task-asked.ts). */
      asked?: TaskAsked[] | undefined;
      /** An agent's proposal: nothing starts until the owner accepts it. */
      proposed?: boolean | undefined;
      proposal_intent?: Task["proposal_intent"];
      /** What outside content the proposing turn read. */
      proposal_from?: ProposalFrom | undefined;
      awaits_owner?: boolean | undefined;
      /** Already reminded (an import: what was due before it arrived is not news). */
      reminded_at?: string | undefined;
      kind?: TaskKind | undefined;
      place?: ErrandPlace | undefined;
      priority?: TaskPriority | undefined;
      tags?: string[] | undefined;
      person_id?: string | undefined;
      owed_by?: "owner" | "person" | undefined;
      thread_id: string;
      by: string;
      /** An agent's chat and turn it was created in: its close reports back there. */
      from?: { thread: string; run: string } | undefined;
    }): Task {
      const id = newId("task");
      const at = now();
      const worker = workerOf(t.assignee ?? null, t.hat);
      run(
        qb.insertInto("tasks").values({
          id,
          project_id: t.project_id ?? null,
          title: t.title,
          description: t.description ?? "",
          status: t.status,
          ...worker,
          parent_id: t.parent_id ?? null,
          thread_id: t.thread_id,
          due_at: t.due_at ?? null,
          remind_at: t.remind_at ?? null,
          start_at: t.start_at ?? null,
          goal: t.goal?.trim() || null,
          plan: t.plan ?? null,
          asked: t.asked?.length ? JSON.stringify(keptAsked(t.asked)) : null,
          proposed: t.proposed ? 1 : 0,
          proposed_by: t.proposed ? t.by : null,
          proposal_intent: t.proposal_intent ?? (t.proposed ? "work" : null),
          proposal_from: (t.proposed && t.proposal_from) || null,
          awaits_owner: t.awaits_owner ? 1 : 0,
          reminded_at: t.reminded_at ?? null,
          kind: t.kind ?? (t.person_id ? "commitment" : "task"),
          place: placeJson(t.place),
          priority: t.priority ?? "normal",
          tags: JSON.stringify(t.tags ?? []),
          person_id: t.person_id ?? null,
          owed_by: t.person_id ? (t.owed_by ?? "owner") : null,
          created_by: t.by,
          created_at: at,
          updated_at: at,
          activity_at: at,
        }),
      );
      if (t.plan) syncPlan(q, id, t.plan, { by: t.by, at, run_id: t.from?.run });
      event(id, "create", t.by, {
        title: t.title,
        status: t.status,
        ...(t.goal?.trim() ? { goal: t.goal.trim() } : {}),
        ...(t.proposed ? { proposed: true } : {}),
        ...(worker.assignee ? { assignee: worker.assignee, assignment_id: newId("assignment") } : {}),
        ...(worker.hat ? { hat: worker.hat } : {}),
        ...(t.from ? { from_thread: t.from.thread, from_run: t.from.run } : {}),
      });
      const task = repo.get(id) as Task;
      emit(task);
      return task;
    },
    /** Applies a change and records it as one event (move, assign, done… or a plain update). */
    change(
      id: string,
      asked: TaskChange,
      by: string,
      note?: string,
      from?: {
        thread: string;
        run: string;
        review?: TaskReviewHandoff;
        call?: string;
        contact_update?: { summary: string; when?: string; details?: string };
      },
    ): Task | undefined {
      const cur = repo.get(id);
      if (!cur) return undefined;
      const at = now();
      // Another assignee takes the hat off unless it says which one; an assignee that is a hat is that hat.
      const c: TaskChange =
        asked.assignee === undefined ? asked : { ...asked, ...workerOf(asked.assignee, asked.hat, cur) };
      run(
        qb
          .updateTable("tasks")
          .set({
            ...(c.title !== undefined ? { title: c.title } : {}),
            ...(c.description !== undefined ? { description: c.description } : {}),
            ...(c.status !== undefined ? { status: c.status } : {}),
            ...(c.state !== undefined ? { state: c.state } : {}),
            // Open again, a commitment has no outcome yet.
            ...(c.outcome !== undefined ? { outcome: c.outcome } : c.state === "open" ? { outcome: null } : {}),
            ...(c.assignee !== undefined ? { assignee: c.assignee } : {}),
            ...(c.hat !== undefined ? { hat: c.hat } : {}),
            ...(c.project_id !== undefined ? { project_id: c.project_id } : {}),
            ...(c.parent_id !== undefined ? { parent_id: c.parent_id } : {}),
            ...(c.kind !== undefined ? { kind: c.kind } : {}),
            ...(c.place !== undefined ? { place: placeJson(c.place) } : {}),
            ...(c.priority !== undefined ? { priority: c.priority } : {}),
            ...(c.tags !== undefined ? { tags: JSON.stringify(c.tags) } : {}),
            // A new date or reminder time is reminded again.
            ...(c.due_at !== undefined && c.due_at !== (cur.due_at ?? null)
              ? { due_at: c.due_at, reminded_at: null }
              : {}),
            ...(c.remind_at !== undefined && c.remind_at !== (cur.remind_at ?? null)
              ? { remind_at: c.remind_at, reminded_at: null }
              : {}),
            ...(c.person_id !== undefined
              ? { person_id: c.person_id, owed_by: c.person_id ? (c.owed_by ?? cur.owed_by ?? "owner") : null }
              : {}),
            ...(c.person_id === undefined && c.owed_by !== undefined && cur.person_id ? { owed_by: c.owed_by } : {}),
            ...(c.awaits_owner !== undefined ? { awaits_owner: c.awaits_owner ? 1 : 0 } : {}),
            // Closed, nothing of it is on hold.
            ...(c.paused !== undefined || (c.state !== undefined && c.state !== "open")
              ? { paused_at: c.paused ? at : null }
              : {}),
            ...(c.start_at !== undefined ? { start_at: c.start_at } : {}),
            ...(c.reviewer !== undefined ? { reviewer: c.reviewer } : {}),
            ...(c.goal !== undefined ? { goal: c.goal?.trim() || null } : {}),
            ...(c.plan !== undefined ? { plan: c.plan } : {}),
            ...(c.summary !== undefined ? { summary: c.summary || null } : {}),
            ...(c.icon !== undefined ? { icon: c.icon } : {}),
            ...(c.proposed !== undefined ? { proposed: c.proposed ? 1 : 0, proposed_by: c.proposed ? by : null } : {}),
            ...(c.proposal_intent !== undefined ? { proposal_intent: c.proposal_intent } : {}),
            ...(c.proposal_from !== undefined ? { proposal_from: c.proposal_from } : {}),
            ...(c.model_choice !== undefined
              ? { model_choice: c.model_choice ? JSON.stringify(c.model_choice) : null }
              : {}),
            ...(c.mode !== undefined ? { mode: c.mode } : {}),
            updated_at: at,
            activity_at: at,
          })
          .where("id", "=", id),
      );
      // The plan and the stages are one: whoever still writes the plan writes them (DECISIONS.md#d-326).
      if (c.plan !== undefined) syncPlan(q, id, c.plan, { by, at, run_id: from?.run });
      event(id, opOf(cur, c), by, {
        ...c,
        ...(c.proposed === false ||
        (c.assignee !== undefined && (by === "owner" || c.assignee !== (cur.assignee ?? null)))
          ? { assignment_id: newId("assignment") }
          : {}),
        ...(note ? { note } : {}),
        ...(from ? { from_thread: from.thread, from_run: from.run } : {}),
        ...(from?.review ? { review_handoff: from.review } : {}),
        ...(from?.contact_update ? { contact_update: from.contact_update, from_call: from.call } : {}),
      });
      const task = repo.get(id) as Task;
      emit(task);
      return task;
    },
    /**
     * The owner's words an agent passed on to the task: added once each (by message), oldest first, the newest kept.
     * Not an edit of the task: no event, only its activity.
     */
    heard(id: string, words: TaskAsked[]): Task | undefined {
      const cur = repo.get(id);
      if (!cur || !words.length) return cur;
      const had = cur.asked ?? [];
      const seen = (w: TaskAsked) =>
        had.some((h) => (w.message_id ? h.message_id === w.message_id : h.text === w.text));
      const fresh = words.filter((w) => !seen(w));
      if (!fresh.length) return cur;
      const asked = keptAsked([...had, ...fresh]);
      run(
        qb
          .updateTable("tasks")
          .set({ asked: JSON.stringify(asked), activity_at: now() })
          .where("id", "=", id),
      );
      const task = repo.get(id) as Task;
      emit(task);
      return task;
    },
    /** A commitment's date moved by agreement: a new date, reminded again, counted and recorded as its own event. */
    renegotiate(id: string, dueAt: string, by: string, note?: string): Task | undefined {
      const cur = repo.get(id);
      if (!cur) return undefined;
      const at = now();
      run(
        qb
          .updateTable("tasks")
          .set((eb) => ({
            due_at: dueAt,
            remind_at: null,
            reminded_at: null,
            renegotiated: eb("renegotiated", "+", 1),
            updated_at: at,
            activity_at: at,
          }))
          .where("id", "=", id),
      );
      event(id, "renegotiate", by, { from: cur.due_at ?? null, to: dueAt, ...(note ? { note } : {}) });
      const task = repo.get(id) as Task;
      emit(task);
      return task;
    },
    /** Links a correction request to the durable turn that will work on it. */
    reworkStarted(id: string, by: string, runId: string, threadId: string): void {
      event(id, "update", by, { rework_run_id: runId, rework_thread_id: threadId });
    },
    /** A comment or a turn in its conversation: the task moved, without changing it. */
    touched(id: string, by: string, op: "comment" | "update" = "comment"): void {
      run(qb.updateTable("tasks").set({ activity_at: now() }).where("id", "=", id));
      if (op === "comment") event(id, "comment", by);
      const task = repo.get(id);
      if (task) emit(task);
    },
    /**
     * Open tasks whose reminder (or, without one, whose date) has come and were not reminded yet; marks them. One with
     * a blocked person waits, unmarked, for them to be let in.
     */
    remindDue(at: string): Task[] {
      const rows = all(
        tasksQuery()
          .where("tasks.state", "=", "open")
          .where("tasks.reminded_at", "is", null)
          .where((eb) => eb.or([eb("persons.role", "is", null), eb("persons.role", "!=", "blocked")]))
          .where((eb) =>
            eb.or([
              eb("tasks.remind_at", "<=", at),
              eb.and([eb("tasks.remind_at", "is", null), eb("tasks.due_at", "<=", at)]),
            ]),
          ),
      );
      if (rows.length)
        run(
          qb
            .updateTable("tasks")
            .set({ reminded_at: at })
            .where(
              "id",
              "in",
              rows.map((r) => r.id),
            ),
        );
      return rows.map(toTask);
    },
    /**
     * Deletes the task and its history (its conversation goes with `threads.remove`). Subtasks stay as tasks of their
     * own, and the agents' chats that worked it stay, no longer naming it.
     */
    remove(id: string): void {
      run(qb.updateTable("tasks").set({ parent_id: null }).where("parent_id", "=", id));
      run(qb.updateTable("threads").set({ task_id: null }).where("task_id", "=", id));
      run(qb.deleteFrom("task_stages").where("task_id", "=", id));
      run(qb.deleteFrom("task_events").where("task_id", "=", id));
      run(qb.deleteFrom("tasks").where("id", "=", id));
      bus.emit({ type: "task.deleted", task_id: id });
    },
    /** Open tasks whose conversation holds at least `min` agents' messages: the ones worth cleaning (DECISIONS.md#d-202). */
    noisy(min: number, limit = 50): string[] {
      return all(
        qb
          .selectFrom("tasks")
          .innerJoin("messages", "messages.thread_id", "tasks.thread_id")
          .select("tasks.id")
          .where("tasks.state", "=", "open")
          .where("tasks.deleted_at", "is", null)
          .where(raw<string>`json_extract(messages.author, '$.kind')`, "=", "agent")
          .groupBy("tasks.id")
          .having(raw<number>`count(*)`, ">=", min)
          .limit(limit),
      ).map((r) => r.id);
    },
    events(id: string): TaskEvent[] {
      return all(qb.selectFrom("task_events").selectAll().where("task_id", "=", id).orderBy("n")).map((r) => ({
        at: r.at,
        op: r.op as TaskEvent["op"],
        by: r.by,
        data: JSON.parse(r.data) as Record<string, unknown>,
      }));
    },
  };
  return repo;
}

/** The event a change is: closing and reopening, moving between columns, assigning, or an edit. */
function opOf(cur: Task, c: TaskChange): TaskEvent["op"] {
  if (c.state && c.state !== cur.state) return c.state === "done" ? "done" : c.state === "dropped" ? "drop" : "reopen";
  if (c.status !== undefined && c.status !== cur.status) return "move";
  if (c.assignee !== undefined && c.assignee !== (cur.assignee ?? null)) return "assign";
  return "update";
}
