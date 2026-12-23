// What a project's switch to one agent with hats would change (DECISIONS.md#d-322): references and counts, never the
// text of a message, a note or a prompt.
import { createHash } from "node:crypto";
import { type Autonomy, type HatsBlocker, SUPER_AGENT_ID } from "@apx/protocol";
import { strictestMode } from "@apx/protocol/autonomy";
import type { Selectable } from "kysely";
import type { MemoriesTable, TasksTable, ThreadsTable } from "../db/schema.ts";
import { notFound } from "../errors.ts";
import { pendingMigrationsRepo } from "./agent-migration-pending.ts";
import { flowBindings } from "./agent-migration-resources.ts";
import { keptWork } from "./kept-work.ts";
import { OWNER_ID } from "./persons.ts";
import { qb, type Sql } from "./sql.ts";

type Blocker = { code: HatsBlocker; names: string[] };

export type HatsPlan = {
  project: { id: string; name: string };
  /** Who stays: the project's one agent. The rest become its hats. */
  agent: { id: string; name: string } | undefined;
  hats: Array<{ id: string; name: string }>;
  /** The stricter mode a hat's tasks and routines go on with: the agent that wears it works in a looser one. */
  keeps: Record<string, "manual" | "auto" | "plan">;
  tasks: Array<Pick<Selectable<TasksTable>, "id" | "assignee" | "hat" | "reviewer" | "state" | "mode">>;
  /** The chats the one agent goes on in: who they were with, and that one's hat where its instructions counted. */
  threads: Array<Pick<Selectable<ThreadsTable>, "id" | "agent_ids"> & { was: string; hat?: string }>;
  /** Chats between agents and groups: a record from then on. */
  records: string[];
  memories: Array<Pick<Selectable<MemoriesTable>, "id" | "scope" | "project_id" | "agent_id" | "hat">>;
  /** Notes about the project that stay apart until the owner looks at them: another agent's own. */
  apart: number;
  routines: Array<{ id: string; name: string; hat: string; autonomy: string | null }>;
  blockers: Blocker[];
  revision: string;
};

/**
 * A chat the one agent does not go on in: an agent asked by another, a group, or one with somebody outside (a contact,
 * a room, an app), where it must never stand in for the agent they talked to. An outside engine's session goes on.
 */
const isRecord = (t: Pick<Selectable<ThreadsTable>, "kind" | "engine" | "context" | "person_id">): boolean => {
  const context = JSON.parse(t.context) as Partial<Record<"group" | "member_of" | "client" | "room", unknown>>;
  return (
    (t.kind === "a2a" && !t.engine) ||
    Boolean(context.group || context.member_of || context.client || context.room) ||
    (t.person_id !== null && t.person_id !== OWNER_ID)
  );
};

/** Who the owner picked to stay, and the mode each agent works in now, its project's included. */
export type HatsPick = { agent: string | undefined; mode(id: string): Autonomy };

/** What a stricter agent's work keeps: a mode a routine and a task can both hold. */
function kept(hat: Autonomy, agent: Autonomy): "manual" | "auto" | "plan" | undefined {
  if (hat === "total" || strictestMode(agent, hat) === agent) return undefined;
  // One that accepts edits is "auto" in APX, the name a routine and a task know it by.
  return hat === "accept_edits" ? "auto" : hat;
}

/** The project's agents that work no more: archived, deleted for good, or with their file gone. */
export const formerAgents = ({ all }: Sql, projectId: string): string[] =>
  all(
    qb
      .selectFrom("agents")
      .select("id")
      .where("project_id", "=", projectId)
      .where("archived", "!=", 0)
      .where("kind", "=", "agent"),
  ).map((a) => a.id);

export function hatsPlan(q: Sql, projectId: string, pick: HatsPick): HatsPlan {
  const project = q.one(qb.selectFrom("projects").selectAll().where("id", "=", projectId));
  if (!project?.registered) throw notFound(`project ${projectId}`);
  // A project's agents work in its subprojects too: what they left there goes with them.
  const family = [
    projectId,
    ...q.all(qb.selectFrom("projects").select("id").where("parent_id", "=", projectId)).map((p) => p.id),
  ];
  const team = q.all(
    qb
      .selectFrom("agents")
      .selectAll()
      .where("project_id", "=", projectId)
      .where("archived", "=", 0)
      .where("kind", "=", "agent")
      .orderBy("name")
      .orderBy("id"),
  );
  const agent = team.find((a) => a.id === pick.agent);
  const agents = team.filter((a) => a !== agent);
  const ids = agents.map((a) => a.id);
  const named = new Set(ids);
  const some = ids.length ? ids : [""];
  const tasks = q.all(
    qb
      .selectFrom("tasks")
      .select(["id", "assignee", "hat", "reviewer", "state", "mode"])
      .where((eb) => eb.or([eb("assignee", "in", some), eb("reviewer", "in", some)]))
      .orderBy("id"),
  );
  const chats = q
    .all(qb.selectFrom("threads").select(["id", "agent_ids", "kind", "engine", "context", "person_id"]).orderBy("id"))
    .map((t) => ({ ...t, members: JSON.parse(t.agent_ids) as string[] }))
    .filter((t) => t.members.some((id) => named.has(id)));
  const threads = chats
    .filter((t) => !isRecord(t))
    .map(({ id, agent_ids, members, engine }) => ({
      id,
      agent_ids,
      was: members.find((m) => named.has(m)) ?? "",
      // An outside engine's session never read its agent's instructions: it goes on without a hat.
      ...(members[0] && named.has(members[0]) && !engine ? { hat: members[0] } : {}),
    }));
  const notes = q.all(
    qb
      .selectFrom("memories")
      .select(["id", "scope", "project_id", "agent_id", "hat", "forgotten_at"])
      .where("scope", "=", "agent")
      .orderBy("id"),
  );
  const mine = (m: (typeof notes)[number]) => !!m.agent_id && named.has(m.agent_id);
  const here = (m: (typeof notes)[number]) => !m.project_id || family.includes(m.project_id);
  const routines = q.all(
    qb
      .selectFrom("routines")
      .select(["id", "name", "agent_id as hat", "autonomy"])
      .where("agent_id", "in", some)
      .orderBy("name")
      .orderBy("id"),
  );

  const blockers: Blocker[] = [];
  const block = (code: HatsBlocker, names: string[] = []) => blockers.push({ code, names });
  if (!agent || !ids.length) block("no_agents");
  if (!project.path || !project.present) block("folder_missing");
  const chatIds = new Set(chats.map((t) => t.id));
  const nameOf = (id: string | null) => agents.find((a) => a.id === id)?.name;
  const runs = q
    .all(qb.selectFrom("runs").select(["id", "agent_id", "thread_id"]).where("ended_at", "is", null))
    .filter((r) => named.has(r.agent_id) || chatIds.has(r.thread_id));
  // Kept by a stopped or waiting task: it would go on as nobody, and only its owner lets it.
  const held = keptWork(q);
  const jobs = q
    .all(qb.selectFrom("jobs").select(["agent_id", "thread_id"]).where("ended_at", "is", null))
    .filter((j) => (j.agent_id && named.has(j.agent_id)) || chatIds.has(j.thread_id));
  const learning = q
    .all(qb.selectFrom("memory_work").select(["agent_id", "thread_id"]).where("state", "=", "working"))
    .filter((w) => named.has(w.agent_id));
  const working = [...runs.filter((r) => !held.has(r.id)), ...jobs, ...learning];
  if (working.length) block("active_work", [...new Set(working.flatMap((w) => nameOf(w.agent_id) ?? []))]);
  const keeping = [...new Set(runs.flatMap((r) => held.get(r.id) ?? []))];
  if (keeping.length) block("kept_work", keeping);
  if (
    pendingMigrationsRepo(q)
      .list()
      .some((p) => family.includes(p.source) || family.includes(p.destination))
  )
    block("agent_move");
  // One that was archived, or lost its file, still answers those it was given: as a hat it would answer nobody.
  const answerers = [...some, ...formerAgents(q, projectId)];
  const people = q.all(qb.selectFrom("persons").select(["name", "agent_id"]).where("agent_id", "in", answerers));
  if (people.length)
    block(
      "answers_channel",
      people.map((p) => p.name),
    );
  const flows = family.flatMap((p) => ids.flatMap((id) => flowBindings(q, p, id)));
  if (flows.length)
    block(
      "flow_binding",
      q
        .all(
          qb
            .selectFrom("flows")
            .select("name")
            .where("id", "in", [...new Set(flows)]),
        )
        .map((f) => f.name),
    );

  const plan = {
    project: { id: project.id, name: project.name },
    agent: agent && { id: agent.id, name: agent.name },
    hats: agents.map((a) => ({ id: a.id, name: a.name })),
    keeps: Object.fromEntries(
      ids.flatMap((id) => {
        const mode = agent && kept(pick.mode(id), pick.mode(agent.id));
        return mode ? [[id, mode]] : [];
      }),
    ),
    tasks,
    threads,
    records: chats.filter(isRecord).map((t) => t.id),
    memories: notes.filter((m) => mine(m) && here(m)).map(({ forgotten_at: _f, ...m }) => m),
    apart: notes.filter(
      (m) =>
        !m.forgotten_at &&
        m.agent_id !== SUPER_AGENT_ID &&
        m.agent_id !== agent?.id &&
        (mine(m) ? !here(m) : !!m.project_id && family.includes(m.project_id)),
    ).length,
    routines,
    blockers,
  };
  // The definitions too: an agent edited since the preview is not the one the owner read about.
  const definitions = team.map(({ created_at: _c, ...a }) => a);
  const revision = createHash("sha256").update(JSON.stringify({ plan, definitions })).digest("hex");
  return { ...plan, revision };
}
