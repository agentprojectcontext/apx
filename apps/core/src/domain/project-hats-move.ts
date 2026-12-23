// A project's switch to one agent with hats, and back (DECISIONS.md#d-322). It is one transaction on the store and
// touches no file, so an interruption leaves it done or not done. What each row said before stays in the journal.
import type { HatsReceipt } from "@apx/protocol";
import { sql as raw } from "kysely";
import { z } from "zod";
import { conflict, notFound } from "../errors.ts";
import { AGENT_HAT } from "./agents.ts";
import { keptWork } from "./kept-work.ts";
import { type HatsPick, type HatsPlan, hatsPlan, isRecord } from "./project-hats-plan.ts";
import { now, qb, type Sql } from "./sql.ts";

const Text = z.string().nullable();
const Task = z.object({ assignee: Text, hat: Text, reviewer: Text, mode: Text });
const Note = z.object({ scope: z.string(), project_id: Text, agent_id: Text, hat: Text });
const Journal = z.object({
  id: z.string(),
  project: z.string(),
  state: z.enum(["on", "restored"]),
  at: z.string(),
  /** The last moment it can be undone; one switched before there was a limit gets its own when it is renewed. */
  until: z.string().optional(),
  hats: z.array(z.string()),
  tasks: z.array(z.object({ id: z.string(), before: Task, after: Task })),
  threads: z.array(z.object({ id: z.string(), before: z.string(), after: z.string() })),
  memories: z.array(z.object({ id: z.string(), before: Note, after: Note })),
  /** Routines that had no mode of their own and got their agent's stricter one. */
  routines: z.array(z.object({ id: z.string(), mode: z.string() })),
  /** What was still to be learned from an agent's last turns, and whose it was. */
  learning: z.array(z.object({ id: z.string(), agent: z.string() })),
  /** The chats kept to read that had gone on in another one before: that link is not the switch's to undo. */
  moved: z.array(z.string()).optional(),
  kept: z.number().optional(),
});
type Journal = z.infer<typeof Journal>;

const UNDO_DAYS = 30;
const undoUntil = (at: string) => new Date(Date.parse(at) + UNDO_DAYS * 24 * 60 * 60_000).toISOString();

const keyOf = (project: string) => `project-hats:${project}`;

const receiptOf = (j: Journal): HatsReceipt => ({
  id: j.id,
  project: j.project,
  state: j.state,
  at: j.at,
  hats: j.hats.length,
  notes: j.memories.length,
  tasks: j.tasks.length,
  chats: j.threads.length,
  ...(j.until ? { until: j.until } : {}),
  ...(j.kept === undefined ? {} : { kept: j.kept }),
});

function readJournal(q: Sql, project: string): Journal | undefined {
  const row = q.one(qb.selectFrom("meta").select("value").where("key", "=", keyOf(project)));
  return row ? Journal.parse(JSON.parse(row.value)) : undefined;
}

function writeJournal(q: Sql, j: Journal): void {
  const value = JSON.stringify(j);
  q.run(
    qb
      .insertInto("meta")
      .values({ key: keyOf(j.project), value })
      .onConflict((c) => c.column("key").doUpdateSet({ value })),
  );
}

export function projectHatsRepo(q: Sql, changed: () => void) {
  const on = (project: string): boolean =>
    !!q.one(qb.selectFrom("projects").select("hats").where("id", "=", project))?.hats;
  const taskEvent = (task: string, data: Record<string, unknown>, at: string) =>
    q.run(
      qb.insertInto("task_events").values({ task_id: task, at, op: "update", by: "owner", data: JSON.stringify(data) }),
    );

  return {
    on,
    plan: (project: string, pick: HatsPick): HatsPlan => hatsPlan(q, project, pick),
    receipt(project: string): HatsReceipt | undefined {
      const j = readJournal(q, project);
      return j && receiptOf(j);
    },
    /** The agents that worked together in a project before its switch, the one that stayed included. */
    team(project: string): string[] {
      const row = q.one(qb.selectFrom("projects").select("hats").where("id", "=", project));
      const j = row?.hats ? readJournal(q, project) : undefined;
      return row?.hats && j?.state === "on" ? [row.hats, ...j.hats] : [];
    },
    /** Applies what the owner previewed, whole or not at all; the same id again answers what it did. */
    apply(project: string, pick: HatsPick, id: string, revision: string): HatsReceipt {
      const done = q.tx(() => {
        const last = readJournal(q, project);
        if (last?.id === id && last.state === "on") return receiptOf(last);
        if (last?.id === id) throw conflict("this change was undone since: preview it again");
        if (on(project)) throw conflict("the project already works with one agent");
        const plan = hatsPlan(q, project, pick);
        if (plan.blockers.length)
          throw conflict(`not possible yet: ${plan.blockers.map((b) => b.code).join(", ")}; preview it again`);
        const only = plan.agent?.id;
        if (!only || plan.revision !== revision)
          throw conflict("the project changed since the preview: preview it again");
        const at = now();
        const hats = new Set(plan.hats.map((h) => h.id));
        const journal: Journal = {
          id,
          project,
          state: "on",
          at,
          until: undoUntil(at),
          hats: [...hats],
          tasks: [],
          threads: [],
          memories: [],
          routines: [],
          learning: [],
        };

        q.run(qb.updateTable("projects").set({ hats: only }).where("id", "=", project));
        q.run(
          qb
            .updateTable("agents")
            .set({ archived: AGENT_HAT })
            .where("id", "in", [...hats]),
        );
        for (const t of plan.tasks) {
          const before = { assignee: t.assignee, hat: t.hat, reviewer: t.reviewer, mode: t.mode };
          const mode = t.assignee && !t.mode ? plan.keeps[t.assignee] : undefined;
          const worn =
            t.assignee && hats.has(t.assignee)
              ? { assignee: only, hat: t.assignee, ...(mode ? { mode } : {}) }
              : undefined;
          // The one agent checking its own work is no review: what is still open waits for the owner instead.
          const own = (worn?.assignee ?? t.assignee) === only;
          const checked =
            t.reviewer && t.state === "open" && (hats.has(t.reviewer) || t.reviewer === only)
              ? { reviewer: own ? null : only }
              : {};
          const after = { ...before, ...worn, ...checked };
          if (same(after, before)) continue;
          q.run(qb.updateTable("tasks").set(after).where("id", "=", t.id));
          taskEvent(t.id, { hats: id, ...worn, ...checked }, at);
          journal.tasks.push({ id: t.id, before, after });
        }
        for (const t of plan.threads) {
          const members = (JSON.parse(t.agent_ids) as string[]).map((a) => (hats.has(a) ? only : a));
          const after = JSON.stringify([...new Set(members)]);
          q.run(
            qb
              .updateTable("threads")
              .set({
                agent_ids: after,
                context: t.hat
                  ? raw<string>`json_set(context, '$.was_with', ${t.was}, '$.hat', ${t.hat})`
                  : raw<string>`json_set(context, '$.was_with', ${t.was})`,
              })
              .where("id", "=", t.id),
          );
          journal.threads.push({ id: t.id, before: t.agent_ids, after });
        }
        for (const t of plan.records)
          q.run(
            qb
              .updateTable("threads")
              .set({ context: raw<string>`json_set(context, '$.hat_record', ${project})` })
              .where("id", "=", t),
          );
        journal.moved = movedBefore(q, project);
        for (const { id: note, ...before } of plan.memories) {
          const after = {
            scope: "project",
            project_id: before.project_id ?? project,
            agent_id: null,
            hat: before.agent_id,
          };
          q.run(qb.updateTable("memories").set(after).where("id", "=", note));
          q.run(
            qb
              .updateTable("memory_exclusions")
              .set({ scope: after.scope, project_id: after.project_id, agent_id: null })
              .where("memory_id", "=", note),
          );
          journal.memories.push({ id: note, before, after });
        }
        // Its routines ran in the agent's own mode: a stricter one goes on with them, so nothing they do gets looser.
        for (const r of plan.routines) {
          const mode = r.autonomy ? undefined : plan.keeps[r.hat];
          if (!mode) continue;
          q.run(qb.updateTable("routines").set({ autonomy: mode }).where("id", "=", r.id));
          journal.routines.push({ id: r.id, mode });
        }
        // What was still to be learned from their last turns is the one agent's to write.
        const learning = q.all(
          qb
            .selectFrom("memory_work")
            .select(["id", "agent_id"])
            .where("agent_id", "in", [...hats])
            .where("state", "=", "pending"),
        );
        for (const w of learning) {
          q.run(qb.updateTable("memory_work").set({ agent_id: only, updated_at: at }).where("id", "=", w.id));
          journal.learning.push({ id: w.id, agent: w.agent_id });
        }
        writeJournal(q, journal);
        return receiptOf(journal);
      });
      changed();
      return done;
    },
    /** A project with a single agent works with one from now on: an agent added to it is a hat. */
    single(project: string, agent: string): void {
      const done = q.tx(() => {
        // Undone by the owner, or done already: theirs to change.
        if (on(project) || readJournal(q, project)) return false;
        q.run(qb.updateTable("projects").set({ hats: agent }).where("id", "=", project));
        return true;
      });
      if (done) changed();
    },
    /**
     * A project switched when its hats' chats went on with the one agent: they are kept to read like everyone's, in the
     * voice of who was there, and its 30 days to undo start now. A chat at work is left as it is.
     */
    renew(project: string): void {
      const done = q.tx(() => {
        const journal = readJournal(q, project);
        if (journal?.state !== "on" || journal.until) return false;
        const own = new Set(q.all(qb.selectFrom("tasks").select("thread_id")).map((t) => t.thread_id));
        const working = new Set(
          [
            ...q.all(qb.selectFrom("runs").select("thread_id").where("ended_at", "is", null)),
            ...q.all(qb.selectFrom("jobs").select("thread_id").where("ended_at", "is", null)),
          ].map((w) => w.thread_id),
        );
        const stays = q.one(qb.selectFrom("projects").select("hats").where("id", "=", project))?.hats ?? undefined;
        const threads = journal.threads.filter((t) => {
          const row = q.one(
            qb
              .selectFrom("threads")
              .select(["id", "agent_ids", "kind", "engine", "context", "person_id", "channel", "task_id"])
              .where("id", "=", t.id),
          );
          if (!row || row.agent_ids !== t.after || working.has(t.id)) return true;
          if (!isRecord({ ...row, members: JSON.parse(t.before) }, own, stays)) return true;
          q.run(
            qb
              .updateTable("threads")
              .set({
                agent_ids: t.before,
                context: raw<string>`json_set(json_remove(context, '$.hat', '$.hat_off', '$.hat_said', '$.was_with'), '$.hat_record', ${project})`,
              })
              .where("id", "=", t.id),
          );
          return false;
        });
        writeJournal(q, { ...journal, threads, moved: movedBefore(q, project), until: undoUntil(now()) });
        return true;
      });
      if (done) changed();
    },
    /** The project's agents again, each with what was theirs; a row that changed since is left as it is now. */
    restore(project: string): HatsReceipt {
      const done = q.tx(() => {
        const journal = readJournal(q, project);
        if (!journal) throw notFound("nothing to undo in this project");
        if (journal.state === "restored") return receiptOf(journal);
        if (journal.until && now() > journal.until)
          throw conflict("the 30 days to undo it are over", { reason: "too_late" });
        const busy = hatsBusy(q, project, journal);
        if (busy.active) throw conflict("work is still going on in this project: stop it or wait, then undo");
        if (busy.kept.length)
          throw conflict(
            `these tasks are stopped or waiting for the owner with work kept: let them go on or delete them, then undo: ${busy.kept.join(", ")}`,
            { reason: "kept_work", names: busy.kept },
          );
        const at = now();
        let kept = 0;
        for (const t of journal.tasks) {
          const cur = q.one(
            qb.selectFrom("tasks").select(["assignee", "hat", "reviewer", "mode"]).where("id", "=", t.id),
          );
          if (!cur) continue;
          // Who does it and who checks it may be of two projects, each undone on its own.
          const { reviewer, ...work } = t.before;
          const { reviewer: checks, ...works } = t.after;
          const back = {
            ...(!same(works, work) && same(cur, works) ? work : {}),
            ...(checks !== reviewer && cur.reviewer === checks ? { reviewer } : {}),
          };
          if (!same({ ...cur, ...back }, t.before)) kept++;
          if (!Object.keys(back).length) continue;
          q.run(qb.updateTable("tasks").set(back).where("id", "=", t.id));
          taskEvent(t.id, { hats: journal.id, restored: true, ...back }, at);
        }
        for (const t of journal.threads) {
          // The agent it had answers there again, whatever hats the chat had on since.
          const cur = q.one(qb.selectFrom("threads").select("agent_ids").where("id", "=", t.id));
          const members = cur && membersBefore(cur.agent_ids, t, journal.hats);
          if (!members) {
            if (cur) kept++;
            continue;
          }
          q.run(
            qb
              .updateTable("threads")
              .set({
                agent_ids: members,
                context: raw<string>`json_remove(context, '$.hat', '$.hat_off', '$.hat_said', '$.was_with')`,
              })
              .where("id", "=", t.id),
          );
        }
        openRecords(q, project, journal.moved ?? []);
        for (const m of journal.memories) {
          const cur = q.one(
            qb.selectFrom("memories").select(["scope", "project_id", "agent_id", "hat"]).where("id", "=", m.id),
          );
          if (!cur || !same(cur, m.after)) {
            if (cur) kept++;
            continue;
          }
          q.run(qb.updateTable("memories").set(m.before).where("id", "=", m.id));
          const { hat: _h, ...place } = m.before;
          q.run(qb.updateTable("memory_exclusions").set(place).where("memory_id", "=", m.id));
        }
        for (const r of journal.routines) {
          const cur = q.one(qb.selectFrom("routines").select("autonomy").where("id", "=", r.id));
          if (cur && cur.autonomy !== r.mode) kept++;
          else q.run(qb.updateTable("routines").set({ autonomy: null }).where("id", "=", r.id));
        }
        for (const w of journal.learning)
          q.run(
            qb
              .updateTable("memory_work")
              .set({ agent_id: w.agent, updated_at: at })
              .where("id", "=", w.id)
              .where("state", "=", "pending"),
          );
        takeOff(q, project);
        q.run(qb.updateTable("projects").set({ hats: null }).where("id", "=", project));
        // Every hat, the ones added while it was on included: with no switch on, each file is an agent.
        q.run(
          qb
            .updateTable("agents")
            .set({ archived: 0 })
            .where("project_id", "=", project)
            .where("archived", "=", AGENT_HAT),
        );
        const next: Journal = { ...journal, state: "restored", at, kept };
        writeJournal(q, next);
        return receiptOf(next);
      });
      changed();
      return done;
    },
  };
}

/**
 * Who a chat was with, or undefined when that changed since. In one with agents of two projects each undo gives back
 * its own, in either order.
 */
function membersBefore(
  current: string,
  t: { before: string; after: string },
  hats: readonly string[],
): string | undefined {
  if (current === t.after) return t.before;
  const [is, was, became] = [current, t.before, t.after].map((x) => JSON.parse(x) as string[]);
  if (!is || !was || !became || is.length !== was.length || became.length !== was.length) return undefined;
  const mine = was.map((a) => hats.includes(a));
  if (mine.some((m, i) => m && is[i] !== became[i])) return undefined;
  return JSON.stringify(is.map((a, i) => (mine[i] ? was[i] : a)));
}

const kept = raw<string | null>`json_extract(context, '$.hat_record')`;
const moved = raw<string | null>`json_extract(context, '$.moved_to')`;

/** Read as the project switches: of its chats kept to read, the ones that went on in another before. */
const movedBefore = (q: Sql, project: string): string[] =>
  q.all(qb.selectFrom("threads").select("id").where(kept, "=", project).where(moved, "is not", null)).map((t) => t.id);

/** The chats kept to read are their agents' again; one gone on with elsewhere leaves the archive it went to for that. */
function openRecords(q: Sql, project: string, before: readonly string[]): void {
  for (const id of before)
    q.run(
      qb
        .updateTable("threads")
        .set({ context: raw<string>`json_remove(context, '$.hat_record')` })
        .where("id", "=", id)
        .where(kept, "=", project),
    );
  q.run(qb.updateTable("threads").set({ archived: 0 }).where(kept, "=", project).where(moved, "is not", null));
  q.run(
    qb
      .updateTable("threads")
      .set({ context: raw<string>`json_remove(context, '$.hat_record', '$.moved_to')` })
      .where(kept, "=", project),
  );
}

/**
 * With no hats in the project, what was made meanwhile has none on: another switch would bring it back. One of an agent
 * deleted for good stays on chats and tasks, since it is what keeps that work reading only (engine/permissions.ts).
 */
function takeOff(q: Sql, project: string): void {
  const former = q.all(qb.selectFrom("agents").select(["id", "archived"]).where("project_id", "=", project));
  const known = former.filter((a) => a.archived !== 2).map((a) => a.id);
  q.run(
    qb
      .updateTable("threads")
      .set({ context: raw<string>`json_set(json_remove(context, '$.hat', '$.hat_said'), '$.hat_off', json('true'))` })
      .where(raw<string>`json_extract(context, '$.hat')`, "in", known),
  );
  q.run(qb.updateTable("tasks").set({ hat: null }).where("hat", "in", known));
  q.run(
    qb
      .updateTable("memories")
      .set({ hat: null })
      .where(
        "hat",
        "in",
        former.map((a) => a.id),
      ),
  );
}

const same = <T extends Record<string, unknown>>(a: T, b: T): boolean =>
  Object.keys(b).every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * Work in a chat the undo changes: the project's, its subprojects', or one elsewhere that went with it. `kept`: the
 * tasks that hold a turn of theirs until the owner lets them go on.
 */
function hatsBusy(q: Sql, project: string, journal: Journal): { active: boolean; kept: string[] } {
  const held = keptWork(q);
  const runs = q.all(qb.selectFrom("runs").select(["id", "thread_id"]).where("ended_at", "is", null));
  const working = [
    ...runs.filter((r) => !held.has(r.id)),
    ...q.all(qb.selectFrom("jobs").select("thread_id").where("ended_at", "is", null)),
    ...q.all(qb.selectFrom("memory_work").select("thread_id").where("state", "=", "working")),
  ].map((w) => w.thread_id);
  const at = [...working, ...runs.map((r) => r.thread_id)];
  if (!at.length) return { active: false, kept: [] };
  const family = new Set([
    project,
    ...q.all(qb.selectFrom("projects").select("id").where("parent_id", "=", project)).map((p) => p.id),
  ]);
  const hats = new Set(journal.hats);
  const moved = new Set([...journal.threads, ...journal.tasks].map((x) => x.id));
  const reached = q
    .all(
      qb
        .selectFrom("threads")
        .select(["id", "project_id", "task_id", raw<string | null>`json_extract(context, '$.hat')`.as("hat")])
        .where("id", "in", [...new Set(at)]),
    )
    .filter(
      (t) =>
        moved.has(t.id) ||
        (t.task_id && moved.has(t.task_id)) ||
        (t.project_id && family.has(t.project_id)) ||
        (t.hat && hats.has(t.hat)),
    )
    .map((t) => t.id);
  const here = new Set(reached);
  return {
    active: working.some((id) => here.has(id)),
    kept: [...new Set(runs.flatMap((r) => (here.has(r.thread_id) && held.get(r.id)) || []))],
  };
}
