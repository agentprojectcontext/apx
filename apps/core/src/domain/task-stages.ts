// A task's stages: each has an id, so its agent changes one without rewriting the rest. `tasks.plan` is the same list as
// a checklist, kept written for one version for what still reads or writes it (DECISIONS.md#d-326).
import type { Task, TaskStage, TaskStageLink } from "@apx/protocol";
import { type PlanStepState, planSteps, planText } from "@apx/protocol/task-plan";
import type { Selectable } from "kysely";
import type { TaskStagesTable } from "../db/schema.ts";
import { badRequest, notFound } from "../errors.ts";
import { newId, now, opt, qb, type Sql } from "./sql.ts";
import type { TaskChange } from "./tasks.ts";

/** Stages a task may list at once. */
const MAX_STAGES = 40;

export type StageChange = {
  id?: string | undefined;
  title?: string | undefined;
  state?: PlanStepState | undefined;
  note?: string | null | undefined;
  evidence?: TaskStageLink[] | undefined;
  after?: string | undefined;
  remove?: true | undefined;
};
type Writer = { by: string; at: string; run_id?: string | undefined };
type Row = Selectable<TaskStagesTable>;

const rowsOf = (q: Sql, task: string): Row[] =>
  q.all(
    qb.selectFrom("task_stages").selectAll().where("task_id", "=", task).where("removed_at", "is", null).orderBy("pos"),
  );

const toStage = (r: Row): TaskStage => ({
  id: r.id,
  title: r.title,
  ...opt("note", r.note),
  state: r.state as PlanStepState,
  evidence: JSON.parse(r.evidence) as TaskStageLink[],
  ...opt("updated_at", r.updated_at),
  ...opt("done_at", r.done_at),
});

/** A stage's title fits one line of a checklist. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** A plan as stages: a checklist's steps, or free text as one stage under way that keeps all of it in its note. */
function stagesOf(plan: string | null): Array<{ title: string; state: PlanStepState; note: string | null }> {
  const text = plan?.trim();
  if (!text) return [];
  const steps = planSteps(text);
  if (steps) return steps.map((s) => ({ title: oneLine(s.step), state: s.state, note: null }));
  const first = oneLine(text.split("\n", 1)[0] ?? "").replace(/^(#+|[-*]|\d+[.)])\s+/, "");
  return [{ title: first.slice(0, 120) || text.slice(0, 120), state: "doing", note: text }];
}

function insert(q: Sql, task: string, s: Partial<Row> & Pick<Row, "pos" | "title" | "state">, by: Writer): string {
  const id = newId("stg");
  q.run(
    qb.insertInto("task_stages").values({
      note: null,
      evidence: "[]",
      updated_at: by.at,
      done_at: s.state === "done" ? by.at : null,
      ...s,
      id,
      task_id: task,
      by: by.by,
      run_id: by.run_id ?? null,
    }),
  );
  return id;
}

/** Changes a stage only where it differs, so writing the same again leaves its dates. */
function edit(q: Sql, cur: Row, next: Partial<Pick<Row, "title" | "note" | "state" | "evidence">>, by: Writer): void {
  const differs = (Object.keys(next) as Array<keyof typeof next>).some((k) => next[k] !== cur[k]);
  if (!differs) return;
  const state = next.state ?? cur.state;
  q.run(
    qb
      .updateTable("task_stages")
      .set({
        ...next,
        by: by.by,
        run_id: by.run_id ?? null,
        updated_at: by.at,
        ...(state !== cur.state ? { done_at: state === "done" ? by.at : null } : {}),
      })
      .where("id", "=", cur.id),
  );
}

const place = (q: Sql, id: string, pos: number) =>
  q.run(qb.updateTable("task_stages").set({ pos }).where("id", "=", id).where("pos", "!=", pos));
const drop = (q: Sql, id: string, at: string) =>
  q.run(qb.updateTable("task_stages").set({ removed_at: at }).where("id", "=", id));

/** Makes the stages say what a plan written whole says: a step with a stage's title is that stage, with its evidence. */
export function syncPlan(q: Sql, task: string, plan: string | null, by: Writer): void {
  const left = rowsOf(q, task);
  for (const [pos, s] of stagesOf(plan).entries()) {
    const at = left.findIndex((r) => r.title === s.title);
    const cur = at < 0 ? undefined : left.splice(at, 1)[0];
    if (!cur) {
      insert(q, task, { ...s, pos }, by);
      continue;
    }
    edit(q, cur, { state: s.state, ...(s.note ? { note: s.note } : {}) }, by);
    place(q, cur.id, pos);
  }
  for (const r of left) drop(q, r.id, by.at);
}

type Tasks = {
  get(id: string): Task | undefined;
  events(id: string): Array<{ at: string; data: Record<string, unknown> }>;
  change(
    id: string,
    c: TaskChange,
    by: string,
    note?: string,
    from?: { thread: string; run: string },
  ): Task | undefined;
};

export function taskStagesRepo(q: Sql, tasks: Tasks) {
  const repo = {
    /** A task's stages, in order. */
    list: (task: string): TaskStage[] => rowsOf(q, task).map(toStage),
    /** Applies the changes in order, all or none, and records them as one change of the task. */
    change(
      task: string,
      changes: StageChange[],
      kept: Pick<TaskChange, "summary" | "icon" | "look_at" | "status" | "proposal_from">,
      by: { by: string; from?: { thread: string; run: string } },
    ): Task {
      return q.tx(() => {
        const who: Writer = { by: by.by, at: now(), run_id: by.from?.run };
        for (const c of changes) apply(task, c, who);
        const stages = rowsOf(q, task);
        if (stages.length > MAX_STAGES) throw badRequest(`stages: a task keeps at most ${MAX_STAGES}; join some`);
        const plan = stages.length
          ? planText(stages.map((s) => ({ step: s.title, state: s.state as PlanStepState })))
          : null;
        // Free text is one stage with all of it in its note, which may be rewritten: the history keeps what it said.
        const before = tasks.get(task)?.plan?.trim();
        const plan_before = before && !planSteps(before) ? before : null;
        const changed = tasks.change(
          task,
          { ...kept, ...(changes.length ? { plan, stages: changes, ...opt("plan_before", plan_before) } : {}) },
          by.by,
          undefined,
          by.from,
        );
        if (!changed) throw notFound(`task ${task}`);
        return changed;
      });
    },
    /**
     * Gives the tasks of before stages their plan as stages, once: a task that has any, or no plan, is left as it is.
     * The tasks themselves are not touched, so a proposal the owner is reading stays the same version.
     */
    fromPlans(): number {
      return q.tx(() => {
        const old = q.all(
          qb
            .selectFrom("tasks")
            .select(["id", "plan", "assignee", "created_by"])
            .where("plan", "is not", null)
            .where((eb) =>
              eb.not(eb.exists(eb.selectFrom("task_stages").select("id").whereRef("task_id", "=", "tasks.id"))),
            ),
        );
        for (const t of old) {
          const dates = datesOf(tasks.events(t.id));
          for (const [pos, s] of stagesOf(t.plan).entries()) {
            const seen = dates.get(s.title);
            const known = seen?.state === s.state ? seen.at : null;
            insert(
              q,
              t.id,
              { ...s, pos, updated_at: known, done_at: s.state === "done" ? known : null },
              { by: t.assignee ?? t.created_by, at: now() },
            );
          }
        }
        return old.length;
      });
    },
  };

  function apply(task: string, c: StageChange, by: Writer): void {
    const rows = rowsOf(q, task);
    const named = (ref: string) => rows.find((r) => r.id === ref) ?? rows.find((r) => r.title === oneLine(ref));
    const cur = c.id ? named(c.id) : undefined;
    if (c.id && !cur) throw notFound(`stage ${c.id} on this task`);
    if (c.remove) {
      if (!cur) throw badRequest("stages: say which one to remove (id)");
      drop(q, cur.id, by.at);
      return;
    }
    const title = c.title === undefined ? undefined : oneLine(c.title);
    const next = {
      ...(title ? { title } : {}),
      ...(c.state ? { state: c.state } : {}),
      ...(c.note !== undefined ? { note: c.note || null } : {}),
      ...(c.evidence ? { evidence: JSON.stringify(c.evidence) } : {}),
    };
    let id = cur?.id;
    if (cur) edit(q, cur, next, by);
    else {
      if (!title) throw badRequest("stages: a new stage needs a title; to change one, give its id");
      id = insert(q, task, { state: "pending", ...next, title, pos: rows.length }, by);
    }
    if (!id || (cur && c.after === undefined)) return;
    const order = rows.map((r) => r.id).filter((r) => r !== id);
    const before = c.after === undefined ? order.length - 1 : order.indexOf(named(c.after)?.id ?? "");
    if (c.after !== undefined && c.after !== "start" && before < 0) throw notFound(`stage ${c.after} on this task`);
    order.splice(before + 1, 0, id);
    for (const [pos, r] of order.entries()) place(q, r, pos);
  }
  return repo;
}

/** When each step last took its state, from the plans the task's history kept. */
function datesOf(events: Array<{ at: string; data: Record<string, unknown> }>) {
  const seen = new Map<string, { state: PlanStepState; at: string }>();
  for (const e of events)
    if (typeof e.data.plan === "string")
      for (const s of stagesOf(e.data.plan))
        if (seen.get(s.title)?.state !== s.state) seen.set(s.title, { state: s.state, at: e.at });
  return seen;
}
