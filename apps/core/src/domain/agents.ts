// Agents are always addressed by id. Names are for people and models; turning a name into an id is an explicit,
// scoped lookup (`resolve`) that refuses ambiguity instead of picking one.
import { type Agent, type AgentRules, Autonomy, type ModelChoice, RulePolicy, ToolRisk } from "@apx/protocol";
import type { ExpressionBuilder, Selectable } from "kysely";
import type { AgentsTable, Database } from "../db/schema.ts";
import { revokeContactProjectReading } from "./contact-project-permission.ts";
import { hatLooks } from "./hat-looks.ts";
import { hatNames } from "./hat-names.ts";
import { harnessOf } from "./refs.ts";
import type { settingsRepo } from "./settings.ts";
import { now, opt, qb, type Sql } from "./sql.ts";

export type AgentRecord = Agent & { prompt: string };

/** `agents.archived`: working, archived by the owner, deleted for good, or a hat of its project (DECISIONS.md#d-322). */
export const AGENT_HAT = 3;

const toAgent = (r: Selectable<AgentsTable>): AgentRecord => ({
  id: r.id,
  name: r.name,
  role: r.role,
  kind: r.kind as Agent["kind"],
  ...opt("blob", r.blob),
  ...opt("project_id", r.project_id),
  browser_profile: r.browser_profile as Agent["browser_profile"],
  ...withChoice(r.model_choice ? (JSON.parse(r.model_choice) as ModelChoice) : undefined),
  ...opt("slug", r.slug),
  ...opt("parent", r.parent),
  ...opt("description", r.description),
  source: r.source === "apc" ? "apc" : "local",
  ...policyOf(r.extra),
  ...(r.source !== "apc" && servingIn(r.extra) ? { serving: true } : {}),
  prompt: r.prompt,
});

type Policy = Pick<
  Agent,
  "tools" | "autonomy" | "skills" | "prefer_skills" | "area" | "personality" | "orchestrator" | "rules" | "serving"
>;

/** `rules:` as `risk=policy` pairs ("write=ask"); unknown risks or policies are left out. */
function rulesOf(v: unknown): AgentRules | undefined {
  const pairs = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  const out: AgentRules = {};
  for (const pair of pairs) {
    const [k, p] = String(pair)
      .split(/[=:]/)
      .map((x) => x.trim().toLowerCase());
    const risk = ToolRisk.safeParse(k);
    const policy = RulePolicy.safeParse(p);
    if (risk.success && policy.success) out[risk.data] = policy.data;
  }
  return Object.keys(out).length ? out : undefined;
}

/** `orchestrator:` true or false as written; anything else says nothing, and the team's head is guessed by role. */
function orchestratorOf(v: unknown): Pick<Agent, "orchestrator"> {
  const text = String(v ?? "").toLowerCase();
  return v === true || text === "true"
    ? { orchestrator: true }
    : v === false || text === "false"
      ? { orchestrator: false }
      : {};
}

/** The pairs an agent's file writes for its rules. */
export const rulesText = (r: AgentRules | null | undefined): string[] =>
  Object.entries(r ?? {}).flatMap(([k, v]) => (v ? [`${k}=${v}`] : []));

/** Whether it was made to answer other people: APX's own mark, which an agent's file cannot write or take off. */
function servingIn(extra: string | null): boolean {
  try {
    return (JSON.parse(extra ?? "{}") as { serving?: unknown }).serving === true;
  } catch {
    return false;
  }
}

/** `tools:`, `autonomy:`, `skills:` and `area:` as the agent's file wrote them; unknown autonomy values mean the default. */
function policyOf(extra: string | null): Policy {
  let e: {
    tools?: unknown;
    autonomy?: unknown;
    skills?: unknown;
    prefer_skills?: unknown;
    area?: unknown;
    personality?: unknown;
    orchestrator?: unknown;
    rules?: unknown;
  } = {};
  try {
    e = extra ? JSON.parse(extra) : {};
  } catch {}
  const tools = Array.isArray(e.tools) ? e.tools.map(String).filter(Boolean) : [];
  const autonomy = Autonomy.safeParse(String(e.autonomy ?? "").toLowerCase());
  const skills = Array.isArray(e.skills) ? e.skills.map(String).filter(Boolean) : [];
  return {
    ...(tools.length ? { tools } : {}),
    ...(autonomy.success ? { autonomy: autonomy.data } : {}),
    ...(skills.length ? { skills } : {}),
    ...(e.prefer_skills === true ? { prefer_skills: true } : {}),
    ...(typeof e.area === "string" && e.area.trim() ? { area: e.area.trim().slice(0, 40) } : {}),
    ...(typeof e.personality === "string" && e.personality.trim()
      ? { personality: e.personality.trim().slice(0, 1000) }
      : {}),
    ...orchestratorOf(e.orchestrator),
    ...(rulesOf(e.rules) ? { rules: rulesOf(e.rules) } : {}),
  };
}

const withChoice = (c: ModelChoice | undefined): Pick<Agent, "model_choice" | "harness"> =>
  c ? { model_choice: c, ...(c.model ? { harness: harnessOf(c.model) } : {}) } : {};

export type Resolved = { agent: AgentRecord } | { error: string };

/** `changed` is called after a write that changed a row (the store turns it into one `team.updated`). */
export function agentsRepo(
  { one, all, run }: Sql,
  settings: Pick<ReturnType<typeof settingsRepo>, "read">,
  changed: () => void,
) {
  /** One of the owner's own hats: of no project (my-hats.ts). */
  const ownHat = (eb: ExpressionBuilder<Database, "agents">) =>
    eb.and([eb("archived", "=", AGENT_HAT), eb("project_id", "is", null)]);
  const write = (q: Parameters<Sql["run"]>[0]) => {
    if (run(q)) changed();
  };
  const revokeProjectReadingOnMove = (id: string, projectId: string | undefined) => {
    const previous = one(qb.selectFrom("agents").select("project_id").where("id", "=", id));
    if (previous && previous.project_id !== (projectId ?? null)) revokeContactProjectReading({ run }, id);
  };
  /** What an agent whose file is there is: a hat where its project works with another one, else a working agent. */
  const standingOf = (id: string, projectId: string | null | undefined): number => {
    const only = projectId && one(qb.selectFrom("projects").select("hats").where("id", "=", projectId))?.hats;
    return only && only !== id ? AGENT_HAT : 0;
  };
  const isHatOf = (hat: AgentRecord): string => {
    const wearer = repo.get(repo.wearerOf(hat.id) ?? "");
    const how = `hat:${hat.slug ?? hat.id}`;
    return `${hat.name} is a hat, not another agent: ${wearer ? `ask ${wearer.name} (${wearer.id}) to work with ${how}; if that is you, load_skill ${how}` : `load_skill ${how}`}`;
  };
  /** What each agent of these projects looks like as a hat: worked out from all of them, so none that goes redraws the rest. */
  const looksIn = (projects: readonly string[]) =>
    hatLooks(
      all(
        qb
          .selectFrom("agents")
          .select(["id", "name", "role", "project_id", "created_at"])
          .where((eb) => eb.or([ownHat(eb), ...(projects.length ? [eb("project_id", "in", [...projects])] : [])])),
      ),
      settings.read("hat_looks"),
    );
  const namesIn = (projects: readonly string[]) =>
    hatNames(
      projects.length
        ? all(
            qb
              .selectFrom("agents")
              .select(["id", "name", "role", "project_id"])
              .where("archived", "=", AGENT_HAT)
              .where("project_id", "in", [...projects]),
          )
        : [],
    );
  /** Agents that left their teams, with the look of each whose project works with one agent: a chat may still wear it. */
  const withLooks = (rows: Selectable<AgentsTable>[]): AgentRecord[] => {
    const projects = all(qb.selectFrom("projects").select("id").where("hats", "is not", null)).map((p) => p.id);
    const looks = looksIn(projects);
    const names = namesIn(projects);
    return rows.map((r) => {
      const look = looks.get(r.id);
      const hat = r.archived === AGENT_HAT ? { is_hat: true, hat_name: names.get(r.id) ?? r.name } : {};
      return { ...toAgent(r), ...(look ? { look } : {}), ...hat };
    });
  };
  const repo = {
    /** Active agents (an agent whose file was removed from its project is archived and not listed). */
    list(): AgentRecord[] {
      return all(
        qb.selectFrom("agents").selectAll().where("archived", "=", 0).orderBy("kind", "desc").orderBy("name"),
      ).map(toAgent);
    },
    get(id: string): AgentRecord | undefined {
      const r = one(qb.selectFrom("agents").selectAll().where("id", "=", id));
      return r ? toAgent(r) : undefined;
    },
    /** Whether `id` is one of the active agents `list()` returns, without reading them all. */
    active(id: string): boolean {
      return !!one(qb.selectFrom("agents").select("id").where("id", "=", id).where("archived", "=", 0));
    },
    /**
     * Id first; otherwise a case-insensitive name match among global agents, the given project's team and, in a
     * subproject, its parent's (the subproject's own or a global one goes before a parent's of the same name).
     * More than one match is an error that lists the ids, never a guess.
     */
    resolve(ref: string, projectId: string | undefined): Resolved {
      const byId = repo.get(ref);
      if (byId && repo.isHat(byId.id)) return { error: isHatOf(byId) };
      if (byId) return { agent: byId };
      const parent = projectId
        ? (one(qb.selectFrom("projects").select("parent_id").where("id", "=", projectId))?.parent_id ?? undefined)
        : undefined;
      const found = all(
        qb
          .selectFrom("agents")
          .selectAll()
          .where("archived", "=", 0)
          .where((eb) => {
            const lowerRef = eb.fn<string>("lower", [eb.val(ref)]);
            return eb.or([eb(eb.fn<string>("lower", ["name"]), "=", lowerRef), eb("slug", "=", lowerRef)]);
          })
          .where((eb) =>
            eb.or([
              eb("project_id", "is", null),
              eb("project_id", "=", projectId ?? ""),
              ...(parent ? [eb("project_id", "=", parent)] : []),
            ]),
          ),
      ).map(toAgent);
      const nearer = found.filter((a) => !parent || a.project_id !== parent);
      const matches = nearer.length ? nearer : found;
      if (matches.length === 1 && matches[0]) return { agent: matches[0] };
      if (matches.length > 1) return { error: `"${ref}" matches ${matches.map((a) => a.id).join(", ")}; use the id` };
      const hat = repo
        .hats([...(projectId ? [projectId] : []), ...(parent ? [parent] : [])])
        .find((h) => [h.slug, h.hat_name?.toLowerCase(), h.name.toLowerCase()].includes(ref.toLowerCase()));
      if (hat) return { error: isHatOf(hat) };
      return { error: `unknown agent "${ref}"; use list_agents to find its id` };
    },
    /** The hats of these projects: what their other agents became when each went to one (project-hats-move.ts). */
    hats(projects: readonly string[]): AgentRecord[] {
      if (!projects.length) return [];
      return withLooks(
        all(
          qb
            .selectFrom("agents")
            .selectAll()
            .where("archived", "=", AGENT_HAT)
            .where("project_id", "in", [...projects])
            .orderBy("name"),
        ),
      );
    },
    /** The owner's own hats, of no project. */
    mine(): AgentRecord[] {
      return withLooks(all(qb.selectFrom("agents").selectAll().where(ownHat).orderBy("name")));
    },
    isMine(id: string): boolean {
      return !!one(qb.selectFrom("agents").select("id").where("id", "=", id).where(ownHat));
    },
    /** What each agent of a project looks like as a hat. */
    looks: (project: string) => looksIn([project]),
    isHat(id: string): boolean {
      return !!one(qb.selectFrom("agents").select("id").where("id", "=", id).where("archived", "=", AGENT_HAT));
    },
    /** Whether it answers people: one at work, or a hat now, which goes on as itself with those it already answered. */
    serves: (id: string): boolean => repo.active(id) || (repo.isHat(id) && !repo.isMine(id)),
    /** Whether it was deleted for good: only its name and face are left (`purge`). */
    purged(id: string): boolean {
      return !!one(qb.selectFrom("agents").select("id").where("id", "=", id).where("archived", "=", 2));
    },
    /** Its project's one agent, which does the work of this other one with it on as a hat: also once its file is gone. */
    wearerOf(id: string): string | undefined {
      const row = one(
        qb
          .selectFrom("agents")
          .innerJoin("projects", "projects.id", "agents.project_id")
          .select("projects.hats")
          .where("agents.id", "=", id)
          .where("agents.archived", "!=", 0),
      );
      return row?.hats && row.hats !== id ? row.hats : undefined;
    },
    /**
     * Mirrors an agent defined in a project file. The file owns name, role, prompt and hierarchy; what the owner set in
     * APX (model choice, browser profile) is kept.
     */
    upsertApc(a: {
      id: string;
      project_id: string;
      slug: string;
      name: string;
      role: string;
      prompt: string;
      description?: string | undefined;
      parent?: string | undefined;
      blob?: string | undefined;
      model_choice?: ModelChoice | undefined;
      extra: unknown;
    }): void {
      revokeProjectReadingOnMove(a.id, a.project_id);
      const archived = standingOf(a.id, a.project_id);
      write(
        qb
          .insertInto("agents")
          .values({
            id: a.id,
            name: a.name,
            role: a.role,
            kind: "agent",
            blob: a.blob ?? null,
            project_id: a.project_id,
            browser_profile: "isolated",
            prompt: a.prompt,
            created_at: now(),
            model_choice: a.model_choice ? JSON.stringify(a.model_choice) : null,
            slug: a.slug,
            source: "apc",
            parent: a.parent ?? null,
            description: a.description ?? null,
            extra: JSON.stringify(a.extra ?? {}),
            archived,
          })
          .onConflict((c) =>
            c
              .column("id")
              .doUpdateSet((eb) => ({
                name: eb.ref("excluded.name"),
                role: eb.ref("excluded.role"),
                blob: eb.fn.coalesce(eb.ref("excluded.blob"), eb.ref("agents.blob")),
                project_id: eb.ref("excluded.project_id"),
                prompt: eb.ref("excluded.prompt"),
                slug: eb.ref("excluded.slug"),
                source: "apc",
                parent: eb.ref("excluded.parent"),
                description: eb.ref("excluded.description"),
                extra: eb.ref("excluded.extra"),
                archived,
              }))
              // A reindex of unchanged files writes nothing, so it tells no client to reload.
              .where((eb) =>
                eb.or([
                  ...(["name", "role", "project_id", "prompt", "slug", "parent", "description", "extra"] as const).map(
                    (c) => eb(eb.ref(`agents.${c}`), "is not", eb.ref(`excluded.${c}`)),
                  ),
                  eb(eb.fn.coalesce(eb.ref("excluded.blob"), eb.ref("agents.blob")), "is not", eb.ref("agents.blob")),
                  eb("agents.source", "!=", "apc"),
                  eb("agents.archived", "!=", archived),
                ]),
              ),
          ),
      );
    },
    /**
     * The agent a project file stands for: same slug, or the file's slug was this agent's before a rename (its
     * aliases list it), or the file lists this agent's current slug among its own aliases.
     */
    forFile(
      projectId: string,
      slug: string,
      aliases: string[],
      /** Slugs whose files exist now: an agent whose own file is still there was not renamed. */
      present: ReadonlySet<string> = new Set([slug]),
    ): AgentRecord | undefined {
      const rows = all(
        qb.selectFrom("agents").selectAll().where("project_id", "=", projectId).where("source", "=", "apc"),
      );
      const moved = rows.filter((r) => !present.has(String(r.slug)));
      const hit =
        rows.find((r) => r.slug === slug) ??
        moved.find((r) => aliases.includes(String(r.slug))) ??
        moved.find((r) => ((JSON.parse(r.extra ?? "{}") as { aliases?: string[] }).aliases ?? []).includes(slug));
      return hit ? toAgent(hit) : undefined;
    },
    archive(id: string): void {
      write(qb.updateTable("agents").set({ archived: 1 }).where("id", "=", id));
    },
    /** Archived agents (all, or one project's): the owner can bring each back or delete it for good. */
    /** Agents archived or deleted for good: kept only for the name and face their chats show. */
    former(): AgentRecord[] {
      return withLooks(all(qb.selectFrom("agents").selectAll().where("archived", "!=", 0).orderBy("name")));
    },
    archived(projectId?: string): AgentRecord[] {
      let q = qb.selectFrom("agents").selectAll().where("archived", "=", 1);
      if (projectId) q = q.where("project_id", "=", projectId);
      return all(q.orderBy("name")).map(toAgent);
    },
    /** Back to work: as an agent, or as a hat in a project that works with one agent. */
    unarchive(id: string): void {
      const project = one(qb.selectFrom("agents").select("project_id").where("id", "=", id))?.project_id;
      write(
        qb
          .updateTable("agents")
          .set({ archived: standingOf(id, project) })
          .where("id", "=", id),
      );
    },
    /**
     * Deleted for good: its instructions go, and only its name, face and project stay (archived = 2, listed nowhere)
     * so the chats and runs it took part in still say who it was.
     */
    purge(id: string): void {
      write(
        qb
          .updateTable("agents")
          .set({ archived: 2, prompt: "", description: null, extra: "{}", model_choice: null })
          .where("id", "=", id),
      );
    },
    /** Takes out one made a moment ago that nothing uses yet: no name of it stays, unlike `purge`. */
    discard(id: string): void {
      write(qb.deleteFrom("agents").where("id", "=", id));
    },
    /** Archives the project's file-defined agents that are not in `keep` (their files are gone). */
    archiveMissing(projectId: string, keep: string[]): number {
      const ids = all(
        qb
          .selectFrom("agents")
          .select("id")
          .where("project_id", "=", projectId)
          .where("source", "=", "apc")
          .where("archived", "in", [0, AGENT_HAT]),
      )
        .map((r) => r.id)
        .filter((id) => !keep.includes(id));
      for (const id of ids) repo.archive(id);
      return ids.length;
    },
    upsert(a: Omit<Agent, "source"> & { source?: Agent["source"]; prompt?: string }): void {
      revokeProjectReadingOnMove(a.id, a.project_id);
      // Once made to answer other people it stays so, whatever the edit says or leaves out (DECISIONS.md#d-338).
      const serving = a.serving || repo.get(a.id)?.serving;
      write(
        qb
          .insertInto("agents")
          .values({
            id: a.id,
            name: a.name,
            role: a.role,
            kind: a.kind,
            blob: a.blob ?? null,
            project_id: a.project_id ?? null,
            browser_profile: a.browser_profile,
            prompt: a.prompt ?? "",
            created_at: now(),
            model_choice: a.model_choice ? JSON.stringify(a.model_choice) : null,
            description: a.description ?? null,
            parent: a.parent ?? null,
            extra: extraOf({ ...a, ...(serving ? { serving } : {}) }),
          })
          .onConflict((c) =>
            c.column("id").doUpdateSet((eb) => ({
              name: eb.ref("excluded.name"),
              role: eb.ref("excluded.role"),
              kind: eb.ref("excluded.kind"),
              blob: eb.ref("excluded.blob"),
              project_id: eb.ref("excluded.project_id"),
              browser_profile: eb.ref("excluded.browser_profile"),
              prompt: eb.ref("excluded.prompt"),
              model_choice: eb.ref("excluded.model_choice"),
              description: eb.ref("excluded.description"),
              parent: eb.ref("excluded.parent"),
              extra: eb.ref("excluded.extra"),
            })),
          ),
      );
    },
  };
  return repo;
}

/** The fields kept in `extra`: what an agent's file writes as tools, autonomy, skills and area, and its personality. */
function extraOf(a: Policy): string | null {
  const e = {
    ...(a.tools?.length ? { tools: a.tools } : {}),
    ...(a.autonomy ? { autonomy: a.autonomy } : {}),
    ...(a.skills?.length ? { skills: a.skills } : {}),
    ...(a.prefer_skills ? { prefer_skills: true } : {}),
    ...(a.area ? { area: a.area } : {}),
    ...(a.personality ? { personality: a.personality } : {}),
    ...(a.orchestrator !== undefined ? { orchestrator: a.orchestrator } : {}),
    ...(a.rules && rulesText(a.rules).length ? { rules: rulesText(a.rules) } : {}),
    ...(a.serving ? { serving: true } : {}),
  };
  return Object.keys(e).length ? JSON.stringify(e) : null;
}

/** What clients see: the prompt stays in the core. */
export const publicAgent = ({ prompt: _p, ...a }: AgentRecord): Agent => a;
